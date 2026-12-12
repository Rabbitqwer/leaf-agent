import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'
import { act, createElement as h, StrictMode } from 'react'
import { createMemoryDirectory } from './fake-directory.js'

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
const globals = {
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  localStorage: dom.window.localStorage,
  HTMLElement: dom.window.HTMLElement,
  Event: dom.window.Event,
  FormData: dom.window.FormData,
  IS_REACT_ACT_ENVIRONMENT: true,
}
const previousGlobals = Object.entries(globals).map(([key, value]) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  return [key, descriptor]
})

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const vite = await createServer({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  root: appRoot,
  server: { middlewareMode: true },
  ssr: { external: ['@leaf-agent/core'] },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})

after(async () => {
  await vite.close()
  for (const [key, descriptor] of previousGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
  dom.window.close()
})

async function tick(ms = 20) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}

async function waitFor(check, message, timeout = 5000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (check()) return
    await tick()
  }
  throw new Error(message)
}

function heading(root = document) {
  const node = root.querySelector('.settings-page .category-name') ?? root.querySelector('.category-name')
  return node?.getAttribute('aria-label') ?? node?.textContent ?? ''
}

function button(text, root = document) {
  return [...root.querySelectorAll('button')].find(element => element.textContent.includes(text))
}

async function click(target) {
  await act(async () => { target.click() })
}

async function type(field, value) {
  const prototype = field instanceof dom.window.HTMLTextAreaElement
    ? dom.window.HTMLTextAreaElement.prototype
    : dom.window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value)
  field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}

/** The note body is a contenteditable surface; replace its text and notify React. */
async function typeBody(field, value) {
  field.textContent = value
  field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}

test('the default palette is removed with its Cordis context', async () => {
  const { createLeafCore, loadPlugin } = await import('@leaf-agent/core')
  const { defaultTheme } = await vite.ssrLoadModule('/src/theme-default.ts')
  const core = createLeafCore()
  try {
    await loadPlugin(core.ctx, defaultTheme)
    assert.match(document.querySelector('style[data-theme="default"]').textContent, /--primary:/)
  } finally {
    await core.stop()
  }
  assert.equal(document.querySelector('style[data-theme="default"]'), null)
})

test('default base styles follow the active shell and sidebar extensions survive replacement', async () => {
  const { DefaultBase } = await vite.ssrLoadModule('/src/ui-base-default.tsx')
  const coreModule = await import('@leaf-agent/core')
  const { createLeafCore, loadPlugin, mountLeaf, BaseUI, SIDEBAR_BOTTOM, Slot } = coreModule
  const core = createLeafCore()
  const root = document.querySelector('#root')
  const styles = () => document.querySelectorAll('style[data-base-ui="default"]')
  try {
    let replacement
    await act(async () => {
      await loadPlugin(core.ctx, ctx => {
        ctx.ui.registerBase(h(DefaultBase, null, 'Notes'), { fallback: true })
      })
      await loadPlugin(core.ctx, ctx => { ctx.ui.registerSlot(SIDEBAR_BOTTOM, 'Extension') })
      mountLeaf(core.ctx, root, h(StrictMode, null, h(BaseUI)))
    })
    assert.equal(root.querySelector('.notebook').textContent, 'NotesExtension')
    assert.equal(styles().length, 1)
    assert.match(styles()[0].textContent, /\.notebook\s*\{/)
    assert.doesNotMatch(styles()[0].textContent, /@tailwind|@apply/)
    assert.match(styles()[0].textContent, /overscroll-behavior: contain/)

    await act(async () => {
      replacement = loadPlugin(core.ctx, ctx => {
        ctx.ui.registerBase(h('aside', null, h(Slot, { name: SIDEBAR_BOTTOM })))
      })
      await replacement
    })
    assert.equal(root.querySelector('aside').textContent, 'Extension')
    assert.equal(root.querySelector('.notebook'), null)
    assert.equal(styles().length, 0)

    await act(async () => { await replacement.dispose() })
    assert.equal(root.querySelector('.notebook').textContent, 'NotesExtension')
    assert.equal(styles().length, 1)
  } finally {
    await act(async () => { await core.stop() })
  }
  assert.equal(styles().length, 0)
})

test('first launch creates a trusted workspace, then notes, categories and the editor drawer work', async () => {
  const picked = createMemoryDirectory('picked')
  dom.window.showDirectoryPicker = async () => picked

  await vite.ssrLoadModule('/src/main.tsx')
  await tick(40)

  const root = document.querySelector('#root')
  await waitFor(() => root.querySelector('[aria-label="工作区名称"]'), 'workspace onboarding should render')

  await act(async () => {
    await type(root.querySelector('[aria-label="工作区名称"]'), '我的笔记')
  })
  assert.equal(button('创建工作区').disabled, true, 'a workspace needs an explicit storage mode')
  await click(button('设备存储'))
  assert.match(root.querySelector('.launcher-mode.active').textContent, /设备存储/)
  await click(button('创建工作区'))

  await waitFor(() => root.querySelector('#note-search'), 'workspace should open the notes home')
  assert.ok(await picked.getDirectoryHandle('我的笔记', { create: true }))
  assert.equal(heading(root), '全部')
  assert.equal(root.querySelector('.filter-row'), null)

  // Sidebar: workspace card, defaults, categories and blank-area creation.
  await click(root.querySelector('[aria-label="打开侧边栏"]'))
  await waitFor(() => root.querySelector('.sidebar.open'), 'sidebar should open')
  assert.match(root.querySelector('.workspace-copy').textContent, /我的笔记/)
  assert.match(root.querySelector('.workspace-copy').textContent, /0 个文件 · 0 个分类/)
  assert.ok(button('全部', root.querySelector('.sidebar-nav')))
  assert.ok(button('喜欢', root.querySelector('.sidebar-nav')))

  await act(async () => {
    root.querySelector('.sidebar-blank').dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  })
  await waitFor(() => button('新建分类'), 'long-press menu should offer folder creation')
  assert.ok(button('新建笔记', document.querySelector('.bottom-sheet')))
  await click(button('新建分类'))
  await waitFor(() => root.querySelector('.dialog-card input'), 'folder name dialog should open')
  await act(async () => { await type(root.querySelector('.dialog-card input'), '项目') })
  await click(root.querySelector('.dialog-card .solid-button'))
  await waitFor(() => [...root.querySelectorAll('.category-row')].some(row => row.textContent.includes('项目')), 'new category should appear')
  await click([...root.querySelectorAll('.category-row')].find(row => row.textContent.includes('项目')))
  assert.equal(heading(root), '项目')

  // Create a markdown note in the selected category.
  await click(root.querySelector('[aria-label="添加笔记"]'))
  await waitFor(() => root.querySelector('[role="dialog"][aria-label="编辑笔记"]'), 'editor should open')
  const editor = root.querySelector('[role="dialog"][aria-label="编辑笔记"]')
  await act(async () => { await type(editor.querySelector('[name="title"]'), '第一篇') })
  await act(async () => { await typeBody(editor.querySelector('.rich-editor'), '你好世界') })
  await tick(80)
  assert.equal(root.querySelector('.editor-status')?.textContent ?? '', '', 'typing must not show a save indicator')
  const workspaceFolder = await picked.getDirectoryHandle('我的笔记')
  const folder = await workspaceFolder.getDirectoryHandle('项目')
  const file = await folder.getFileHandle('第一篇.md')
  assert.equal(await (await file.getFile()).text(), '你好世界')
  await click(root.querySelector('[aria-label="更多操作"]'))
  await waitFor(() => root.querySelector('.bottom-sheet'), 'editor drawer should open')
  for (const label of ['预览', '收藏', '移动', '复制', '合并', '历史版本', '分享', '导出', '删除文件']) {
    assert.ok(button(label, root.querySelector('.bottom-sheet')), `drawer should offer ${label}`)
  }
  await click(button('收藏', root.querySelector('.bottom-sheet')))
  await waitFor(() => root.querySelector('.toast')?.textContent.includes('已加入喜欢'), 'favorite should confirm')
  await waitFor(() => !root.querySelector('.bottom-sheet'), 'editor drawer should animate closed')

  await click(root.querySelector('[aria-label="返回笔记列表"]'))
  await waitFor(() => !root.querySelector('[role="dialog"][aria-label="编辑笔记"]'), 'editor should close')
  assert.equal(root.querySelectorAll('.note-item').length, 1)
  assert.ok(root.querySelector('.note-favorite'))

  // Two-page bottom navigation with horizontal swipes and a drag-follow sidebar.
  const tabs = [...root.querySelectorAll('.bottom-nav button')].map(node => node.getAttribute('aria-label'))
  assert.deepEqual(tabs, ['笔记', '图片'], 'the bottom bar keeps only the notes and photos tabs')
  assert.equal(root.querySelector('.bottom-nav button[aria-current="page"]').getAttribute('aria-label'), '笔记')
  await click(root.querySelector('.bottom-nav [aria-label="图片"]'))
  await waitFor(() => root.querySelector('.pager.show-photos'), 'the photos tab should slide the pager')
  assert.equal(root.querySelector('.pager-pane[aria-hidden="true"]')?.querySelector('#note-search') !== null, true)
  await tick(400)
  await click(root.querySelector('.bottom-nav [aria-label="笔记"]'))
  await waitFor(() => !root.querySelector('.pager.show-photos'), 'the notes tab should slide back')
  await tick(400)

  const swipe = async (target, fromX, toX) => {
    await act(async () => {
      target.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: fromX, clientY: 400, button: 0 }))
      dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: toX, clientY: 404 }))
      dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, clientX: toX, clientY: 404 }))
    })
  }
  await act(async () => {
    const home = root.querySelector('.notes-home')
    home.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: 800, clientY: 400, button: 0 }))
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: 400, clientY: 404 }))
  })
  assert.equal(root.querySelector('.pager .home-heading'), null, 'the header must stay outside the sliding track')
  assert.ok(Math.abs(Number(root.querySelector('.title-notes').style.opacity) - 0.61) < 0.02, 'notes title should fade with the drag')
  assert.ok(Number(root.querySelector('.title-photos').style.opacity) > 0.38, 'photos title should fade in with the drag')
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, clientX: 400, clientY: 404 }))
  })
  await waitFor(() => root.querySelector('.pager.show-photos'), 'swiping left on home should show the photos page')
  await tick(400)
  await swipe(root.querySelector('.notes-home'), 120, 720)
  await waitFor(() => !root.querySelector('.pager.show-photos'), 'swiping right on photos should return home')
  await tick(400)
  await swipe(root.querySelector('.notes-home'), 100, 700)
  await waitFor(() => root.querySelector('.sidebar.open'), 'swiping right on home should pull the sidebar out')
  await tick(400)
  await swipe(root.querySelector('.sidebar'), 300, 40)
  await waitFor(() => !root.querySelector('.sidebar.open'), 'swiping left on the sidebar should close it')
  await tick(400)

  // Favorites category and settings entry point.
  await click(root.querySelector('[aria-label="打开侧边栏"]'))
  const favoriteRow = [...root.querySelectorAll('.category-row')].find(row => row.textContent.includes('喜欢'))
  assert.match(favoriteRow.textContent, /1/)
  await click(favoriteRow)
  assert.equal(heading(root), '喜欢')
  assert.equal(root.querySelectorAll('.note-item').length, 1)

  await click(root.querySelector('[aria-label="打开侧边栏"]'))
  await click(root.querySelector('.sidebar-bottom [aria-label="设置"]'))
  assert.equal(heading(root), '设置')
  assert.ok(root.querySelector('.settings-menu'))
  assert.ok(button('AI 网关'))
  assert.ok(button('外观'))
  assert.ok(button('内置插件'))
  assert.ok(button('第三方插件'))
  assert.ok(button('界面插槽'))
  assert.ok(button('Shizuku 授权'))
  assert.ok(root.querySelector('[aria-label="返回"]'))
  assert.ok(root.querySelector('[aria-label="搜索设置"]'))

  await click(root.querySelector('[aria-label="搜索设置"]'))
  await waitFor(() => root.querySelector('.settings-search-morph.open'), 'settings search should expand')
  await act(async () => { await type(root.querySelector('#settings-search'), '第三') })
  assert.deepEqual([...root.querySelectorAll('.settings-entry strong')].map(node => node.textContent), ['第三方插件'])
  await click(root.querySelector('[aria-label="关闭搜索"]'))
  assert.equal(root.querySelector('.settings-search-morph.open'), null)
  assert.equal(root.querySelector('#settings-search').disabled, true)
  assert.equal(root.querySelectorAll('.settings-entry').length, 6)

  await click(button('AI 网关'))
  assert.equal(heading(root), 'AI 网关')
  assert.match(root.querySelector('.gateway-page').textContent, /AI 网关/)
  assert.match(root.querySelector('.gateway-page').textContent, /添加服务/)
  await click(root.querySelector('[aria-label="返回设置"]'))
  assert.equal(heading(root), '设置')

  await click(button('外观'))
  assert.equal(heading(root), '外观')
  assert.match(root.querySelector('.appearance-page').textContent, /主题色/)
  await click(root.querySelector('[aria-label="返回设置"]'))
  assert.equal(heading(root), '设置')

  await click(button('内置插件'))
  assert.equal(heading(root), '内置插件')
  assert.match(root.querySelector('.plugins-page').textContent, /默认主题/)
  assert.ok(root.querySelector('[aria-label="默认主题设置"]'))
  await click(root.querySelector('[aria-label="返回设置"]'))
  assert.equal(heading(root), '设置')

  await click(button('第三方插件'))
  assert.equal(heading(root), '第三方插件')
  assert.match(root.querySelector('.plugins-page').textContent, /还没有安装第三方插件/)
  assert.match(root.querySelector('input[type="file"]').accept, /\.zip/)
  await click(root.querySelector('[aria-label="返回设置"]'))
  assert.equal(heading(root), '设置')

  await click(button('界面插槽'))
  assert.equal(heading(root), '界面插槽')
  assert.deepEqual(
    [...root.querySelectorAll('.slot-card header code')].map(node => node.textContent),
    ['plugin-cards', 'home-top', 'sidebar-extra', 'settings-top'],
  )
  assert.match(root.querySelector('.slots-page').textContent, /registerMount/)
  assert.match(root.querySelector('.slots-page').textContent, /publicStyles/)
  assert.match(root.querySelector('.slots-page').textContent, /只读/)
  await click(root.querySelector('[aria-label="返回设置"]'))
  assert.equal(heading(root), '设置')

  await click(root.querySelector('[aria-label="返回"]'))
  assert.equal(heading(root), '喜欢')
  await click(root.querySelector('[aria-label="打开侧边栏"]'))
  await click(button('喜欢', root.querySelector('.sidebar-nav')))
  assert.equal(heading(root), '喜欢')

  // Search and markdown preview still work inside the workspace.
  await act(async () => { await type(root.querySelector('#note-search'), '不存在') })
  assert.equal(root.querySelectorAll('.note-item').length, 0)
  await act(async () => { await type(root.querySelector('#note-search'), '') })
  await click(root.querySelector('.note-item'))
  await waitFor(() => root.querySelector('[role="dialog"][aria-label="编辑笔记"]'), 'note should reopen')
  await click(root.querySelector('[aria-label="预览"]'))
  await waitFor(() => root.querySelector('.markdown-preview'), 'markdown preview should open')
  assert.match(root.querySelector('.markdown-preview').textContent, /你好世界/)
  assert.equal(root.querySelector('.rich-editor'), null)
  await click(root.querySelector('[aria-label="退出预览"]'))
  assert.ok(root.querySelector('.rich-editor'))
  await click(root.querySelector('[aria-label="返回笔记列表"]'))
  await waitFor(() => !root.querySelector('[role="dialog"][aria-label="编辑笔记"]'), 'editor should close again')

  // The editor drawer closes with an exit animation and can be dragged down by its grip.
  await click(root.querySelector('.note-item'))
  await waitFor(() => root.querySelector('[role="dialog"][aria-label="编辑笔记"]'), 'note should reopen for the drawer drag')
  await click(root.querySelector('[aria-label="更多操作"]'))
  await waitFor(() => root.querySelector('.sheet-grip'), 'editor drawer should reopen')
  await act(async () => {
    const grip = root.querySelector('.sheet-grip')
    grip.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 700, button: 0 }))
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: 200, clientY: 900 }))
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, clientX: 200, clientY: 900 }))
  })
  await waitFor(() => !root.querySelector('.bottom-sheet'), 'dragging the grip down should close the drawer')
  await click(root.querySelector('[aria-label="返回笔记列表"]'))
  await waitFor(() => !root.querySelector('[role="dialog"][aria-label="编辑笔记"]'), 'editor should close after the drawer drag')

  // System back inside the app walks pages instead of closing the app.
  assert.equal(typeof window.__leafBack, 'function')
  await click(root.querySelector('.bottom-nav [aria-label="图片"]'))
  await waitFor(() => root.querySelector('.pager.show-photos'), 'photos page should open before back')
  assert.equal(window.__leafBack(), true)
  await waitFor(() => !root.querySelector('.pager.show-photos'), 'system back should return from photos to notes')
  await tick(400)

  await click(root.querySelector('[aria-label="打开侧边栏"]'))
  await click(root.querySelector('.sidebar-bottom [aria-label="设置"]'))
  assert.equal(heading(root), '设置')
  await click(button('AI 网关'))
  assert.equal(heading(root), 'AI 网关')
  await act(async () => { assert.equal(window.__leafBack(), true) })
  await waitFor(() => heading(root) === '设置', 'system back should return to the settings menu')
  await act(async () => { assert.equal(window.__leafBack(), true) })
  await waitFor(() => heading(root) === '喜欢', 'system back should leave settings for the previous page')
  await tick(300)
})
