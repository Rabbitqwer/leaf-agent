import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, useEffect } from 'react'
import { createLeafCore, DomSlot, loadPlugin, mountLeaf, Slot } from '../dist/index.js'

function setup(t) {
  const dom = new JSDOM('<!doctype html><div id="app"></div>')
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const previous = Object.entries(globals).map(([key, value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    return [key, descriptor]
  })
  const core = createLeafCore()
  t.after(async () => {
    try {
      await act(async () => { await core.stop() })
    } finally {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete globalThis[key]
      }
      dom.window.close()
    }
  })
  return { ...core, container: dom.window.document.querySelector('#app') }
}

test('base UI replacement restores fallback without affecting registered slots', async t => {
  const { ctx, container } = setup(t)
  const { BaseUI } = await import('../dist/index.js')
  const fallback = () => ({ apply(ctx) { ctx.ui.registerBase(h('section', null, h(Slot, { name: 'sidebar' })), { fallback: true }) } })
  const replacement = () => ({ apply(ctx) { ctx.ui.registerBase(h('article', null, h(Slot, { name: 'sidebar' }))) } })
  let fallbackPlugin, replacementPlugin
  await act(async () => {
    mountLeaf(ctx, container, h(BaseUI))
    fallbackPlugin = loadPlugin(ctx, fallback()); await fallbackPlugin
    ctx.ui.registerSlot('sidebar', h('span', null, 'extension'))
  })
  assert.equal(container.querySelector('section')?.textContent, 'extension')
  await act(async () => { replacementPlugin = loadPlugin(ctx, replacement()); await replacementPlugin })
  assert.equal(container.querySelector('article')?.textContent, 'extension')
  assert.equal(container.querySelector('section'), null)
  await act(async () => { await replacementPlugin.dispose() })
  assert.equal(container.querySelector('section')?.textContent, 'extension')
  await act(async () => { await fallbackPlugin.dispose() })
  assert.equal(container.childElementCount, 0)
  assert.equal(ctx.ui.getSlot('sidebar').length, 1)
})

test('plugins registering the same React element go online and offline independently', async t => {
  const { ctx, container } = setup(t)
  const content = h('span', null, 'same')
  const plugin = () => ({ apply(ctx) { ctx.ui.registerSlot('main', content) } })
  let first, second
  await act(async () => { mountLeaf(ctx, container, h(Slot, { name: 'main' })) })
  assert.equal(container.childElementCount, 0)

  await act(async () => { first = loadPlugin(ctx, plugin()); await first })
  const firstNode = container.firstElementChild
  assert.equal(firstNode?.textContent, 'same')
  assert.equal(container.childElementCount, 1)

  await act(async () => { second = loadPlugin(ctx, plugin()); await second })
  assert.deepEqual(Array.from(container.children, node => node.textContent), ['same', 'same'])
  const secondNode = container.lastElementChild
  const [firstEntry, secondEntry] = ctx.ui.getSlot('main')
  assert.notEqual(firstEntry.id, secondEntry.id)
  assert.strictEqual(container.firstElementChild, firstNode)

  await act(async () => { await first.dispose() })
  assert.deepEqual(ctx.ui.getSlot('main'), [secondEntry])
  assert.deepEqual(Array.from(container.children), [secondNode])
  assert.equal(firstNode.isConnected, false)

  await act(async () => { await second.dispose() })
  assert.equal(container.childElementCount, 0)
  assert.deepEqual(ctx.ui.getSlot('main'), [])
})

test('disposing the mount unmounts React and removes the Slot subscription', async t => {
  const { ctx, container } = setup(t)
  const ui = ctx.ui
  const subscribe = ui.subscribe
  let subscriptions = 0
  let notifications = 0
  let cleanups = 0
  let disposeMount
  ui.subscribe = listener => {
    subscriptions++
    return subscribe(() => { notifications++; listener() })
  }
  function Probe() {
    useEffect(() => () => { cleanups++ }, [])
    return h(Slot, { name: 'main' })
  }

  await act(async () => { disposeMount = mountLeaf(ctx, container, h(Probe)) })
  assert.equal(subscriptions, 1)
  await act(async () => { ui.registerSlot('main', 'before') })
  assert.equal(container.textContent, 'before')
  assert.equal(notifications, 1)

  await act(async () => { await disposeMount() })
  assert.equal(container.textContent, '')
  assert.equal(cleanups, 1)
  await act(async () => { ui.registerSlot('main', 'after') })
  assert.equal(notifications, 1)
  assert.equal(container.textContent, '')

  await act(async () => { mountLeaf(ctx, container, h(Probe)) })
  assert.equal(container.textContent, 'beforeafter')
  assert.equal(subscriptions, 2)
})

test('awaiting stop drains plugin and React effects and repeated stop does not clean up twice', async t => {
  const { ctx, container, stop } = setup(t)
  const ui = ctx.ui
  let pluginCleanups = 0
  let reactCleanups = 0
  function Probe() {
    useEffect(() => () => { reactCleanups++ }, [])
    return h(Slot, { name: 'main' })
  }

  await act(async () => {
    await loadPlugin(ctx, pluginCtx => {
      pluginCtx.ui.registerSlot('main', 'active')
      pluginCtx.effect(() => async () => {
        await new Promise(resolve => setImmediate(resolve))
        pluginCleanups++
      })
    })
    mountLeaf(ctx, container, h(Probe))
  })
  assert.equal(container.textContent, 'active')

  await act(async () => { await stop() })
  assert.equal(container.childElementCount, 0)
  assert.equal(container.textContent, '')
  assert.deepEqual(ui.getSlot('main'), [])
  assert.equal(pluginCleanups, 1)
  assert.equal(reactCleanups, 1)

  await act(async () => { await stop() })
  assert.equal(pluginCleanups, 1)
  assert.equal(reactCleanups, 1)
})

test('host placements are advertised with a stable snapshot and removed on dispose', async t => {
  const { ctx } = setup(t)
  let handle
  await act(async () => {
    handle = loadPlugin(ctx, pluginCtx => {
      pluginCtx.ui.registerPlacement({ name: 'home-top', label: '首页顶部', description: '测试位置' })
    })
    await handle
  })
  assert.deepEqual(ctx.ui.placements.map(item => item.name), ['home-top'])
  const snapshot = ctx.ui.placements
  assert.strictEqual(ctx.ui.placements, snapshot, 'placements should be a stable snapshot')
  await act(async () => { await handle.dispose() })
  assert.deepEqual(ctx.ui.placements, [])
})

test('DOM mounts render into DomSlot with optional public styles and clean up on dispose', async t => {
  const { ctx, container } = setup(t)
  const events = []
  let handle
  await act(async () => {
    mountLeaf(ctx, container, h(DomSlot, { name: 'home-top', className: 'test-slot' }))
  })
  await act(async () => {
    handle = loadPlugin(ctx, pluginCtx => {
      pluginCtx.ui.registerMount('home-top', mount => {
        events.push('render')
        const button = document.createElement('button')
        button.textContent = '插件内容'
        mount.append(button)
        return () => { events.push('cleanup') }
      }, { publicStyles: true, className: 'extra' })
    })
    await handle
  })
  const slot = container.querySelector('[data-ui-slot="home-top"]')
  assert.ok(slot, 'DomSlot should render its host element')
  assert.ok(slot.classList.contains('test-slot'))
  assert.equal(slot.textContent, '插件内容')
  const mount = slot.querySelector('.leaf-ui-mount')
  assert.ok(mount.classList.contains('leaf-ui-public'), 'publicStyles should add the shared style class')
  assert.ok(mount.classList.contains('extra'), 'custom class should be applied')
  assert.deepEqual(events, ['render'])
  await act(async () => { await handle.dispose() })
  assert.deepEqual(events, ['render', 'cleanup'])
  assert.equal(slot.childElementCount, 0)
  assert.strictEqual(ctx.ui.getMounts('missing'), ctx.ui.getMounts('other'))
})

test('registerMount accepts an arbitrary element target outside the advertised placements', async t => {
  const { ctx, container } = setup(t)
  const target = document.createElement('section')
  container.append(target)
  let cleanup = 0
  let handle
  await act(async () => {
    handle = loadPlugin(ctx, pluginCtx => {
      pluginCtx.ui.registerMount(target, mount => {
        mount.textContent = '任意位置'
        return () => { cleanup++ }
      }, { publicStyles: true })
    })
    await handle
  })
  assert.equal(target.textContent, '任意位置')
  assert.ok(target.querySelector('.leaf-ui-public'))
  assert.equal(ctx.ui.placements.length, 0, 'arbitrary targets do not require a declared placement')
  await act(async () => { await handle.dispose() })
  assert.equal(cleanup, 1)
  assert.equal(target.childElementCount, 0)
})

test('registerMount does not require a declared placement name', async t => {
  const { ctx } = setup(t)
  let handle
  await act(async () => {
    handle = loadPlugin(ctx, pluginCtx => {
      pluginCtx.ui.registerMount('custom-position', () => {})
    })
    await handle
  })
  assert.equal(ctx.ui.placements.length, 0)
  assert.equal(ctx.ui.getMounts('custom-position').length, 1)
  await act(async () => { await handle.dispose() })
  assert.equal(ctx.ui.getMounts('custom-position').length, 0)
})
