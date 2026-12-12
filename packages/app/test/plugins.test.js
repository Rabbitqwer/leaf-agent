import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createLeafCore, loadPlugin } from '@leaf-agent/core'
import { makeZip } from './zip-helper.js'

const vite = await createServer({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true },
  ssr: { external: ['@leaf-agent/core', 'cordis', '@leaf-agent/plugin-native'] },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})

const {
  builtinPlugins, createPluginManager, pluginHostPlugin, resolvePluginTarget, PLUGIN_CATEGORIES,
} = await vite.ssrLoadModule('/src/plugin-manager.ts')
const {
  SafDirectoryHandle, isSafFolderRef, isSafCancellation, pickSafFolder, restoreSafFolder,
} = await vite.ssrLoadModule('/src/workspace-saf.ts')

after(async () => { await vite.close() })

const helloManifest = {
  id: 'com.test.hello',
  name: '测试插件',
  version: '1.2.0',
  category: '工具',
  description: '用于测试的第三方插件',
  main: 'index.js',
  settings: [
    { key: 'greeting', label: '提示文字', type: 'text', default: '你好' },
    { key: 'count', label: '数量', type: 'number', default: 2, min: 1, max: 5 },
    { key: 'enabled', label: '开关', type: 'boolean', default: true },
  ],
}

function helloZip(options = {}) {
  const manifest = { ...helloManifest, ...options.manifest }
  const files = {
    'plugin.json': JSON.stringify(manifest),
    'index.js': 'export default function () {}',
    'style.css': 'body { color: red }',
    ...options.files,
  }
  return makeZip(files)
}

function memoryStorage() {
  const values = new Map()
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: key => { values.delete(key) },
  }
}

function fakeImporter(active, configs) {
  return async () => ({
    component(ctx, config) {
      configs.push(config)
      ctx.effect(() => {
        active.add('third')
        return () => active.delete('third')
      })
    },
  })
}

function setup(overrides = {}) {
  const core = createLeafCore()
  const active = new Set()
  const configs = []
  const storage = overrides.storage ?? memoryStorage()
  const manager = createPluginManager(core.ctx, {
    storage,
    importModule: overrides.importModule ?? fakeImporter(active, configs),
    now: () => '2026-01-01T00:00:00.000Z',
    runtimeComponents: overrides.runtimeComponents,
    ...overrides.options,
  })
  return { core, manager, active, configs, storage }
}

function builtin(service, id) {
  return service.snapshot().builtins.find(plugin => plugin.id === id)
}

test('built-in plugins are categorized and expose runtime and settings capabilities', async () => {
  const { core, manager } = setup()
  try {
    assert.ok(builtinPlugins.length >= 10)
    assert.ok(builtinPlugins.every(plugin => PLUGIN_CATEGORIES.includes(plugin.category)))
    assert.ok(builtinPlugins.some(plugin => plugin.id === 'leaf.native.screen' && plugin.runtime && !plugin.locked))
    assert.ok(builtinPlugins.some(plugin => plugin.id === 'leaf.native.shizuku' && plugin.runtime === 'shizuku' && !plugin.locked))
    assert.ok(builtinPlugins.some(plugin => plugin.id === 'leaf.ai.gateway' && plugin.runtime === 'gateway' && !plugin.locked))
    assert.ok(builtinPlugins.some(plugin => plugin.id === 'leaf.theme.default' && plugin.settings?.length))
    const snapshot = manager.service.snapshot()
    assert.equal(snapshot.builtins.length, builtinPlugins.length)
    assert.equal(builtin(manager.service, 'leaf.native.screen').active, false)
    assert.equal(builtin(manager.service, 'leaf.theme.default').values.iconTone, 0.38)
    assert.equal(builtin(manager.service, 'leaf.theme.default').values.accent, 'blue')
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('closable built-ins start, stop and restart with their settings', async () => {
  const active = new Set()
  const configs = []
  const { core, manager } = setup({
    runtimeComponents: {
      shizuku: () => ctx => {
        ctx.effect(() => {
          active.add('shizuku')
          return () => active.delete('shizuku')
        })
      },
      screen: () => ctx => {
        ctx.effect(() => {
          active.add('screen')
          return () => active.delete('screen')
        })
      },
      secrets: values => ctx => {
        configs.push(values)
        ctx.effect(() => {
          active.add('secrets')
          return () => active.delete('secrets')
        })
      },
    },
  })
  try {
    const service = manager.service
    await service.enableBuiltin('leaf.native.shizuku')
    assert.ok(active.has('shizuku'))
    assert.equal(builtin(service, 'leaf.native.shizuku').enabled, true)
    await service.disableBuiltin('leaf.native.shizuku')
    assert.equal(active.has('shizuku'), false)

    await service.enableBuiltin('leaf.native.screen')
    assert.ok(active.has('screen'))
    assert.equal(builtin(service, 'leaf.native.screen').enabled, true)
    assert.equal(builtin(service, 'leaf.native.screen').active, true)

    await service.disableBuiltin('leaf.native.screen')
    assert.equal(active.has('screen'), false)
    assert.equal(builtin(service, 'leaf.native.screen').enabled, false)
    assert.equal(builtin(service, 'leaf.native.screen').active, false)

    await service.enableBuiltin('leaf.native.secrets')
    assert.equal(configs[0].owner, 'leaf-agent')
    assert.ok(active.has('secrets'))
    await service.updateBuiltinSettings('leaf.native.secrets', { owner: 'acme' })
    assert.equal(configs.at(-1).owner, 'acme')
    assert.ok(active.has('secrets'))
    await assert.rejects(service.updateBuiltinSettings('leaf.native.secrets', { owner: 'bad owner' }), /所有者/)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('theme settings are persisted and restored', async () => {
  const storage = memoryStorage()
  const first = setup({ storage })
  await first.manager.service.updateBuiltinSettings('leaf.theme.default', { iconTone: 0.55, accent: 'purple' })
  assert.equal(builtin(first.manager.service, 'leaf.theme.default').values.iconTone, 0.55)
  assert.equal(builtin(first.manager.service, 'leaf.theme.default').values.accent, 'purple')
  await first.manager.dispose()
  await first.core.stop()

  const second = setup({ storage })
  try {
    assert.equal(builtin(second.manager.service, 'leaf.theme.default').values.iconTone, 0.55)
    assert.equal(builtin(second.manager.service, 'leaf.theme.default').values.accent, 'purple')
  } finally {
    await second.manager.dispose()
    await second.core.stop()
  }
})

test('zip plugins install disabled, receive settings, and can be disabled or uninstalled', async () => {
  const { core, manager, active, configs, storage } = setup()
  try {
    const service = manager.service
    const installed = await service.installFromFile(new File([helloZip()], 'hello.zip', { type: 'application/zip' }))
    assert.equal(installed.manifest.id, helloManifest.id)
    assert.equal(installed.source, 'file')
    assert.equal(installed.enabled, false)
    assert.equal(installed.active, false)
    assert.equal(active.size, 0, 'installation must not start the plugin')
    assert.deepEqual({ ...installed.settings }, { greeting: '你好', count: 2, enabled: true })
    assert.ok([...storage.values.keys()].some(key => key.includes(helloManifest.id)), 'the package should be stored')

    await service.enable(helloManifest.id)
    assert.ok(active.has('third'))
    assert.deepEqual({ ...configs[0] }, { greeting: '你好', count: 2, enabled: true })

    await service.disable(helloManifest.id)
    assert.equal(active.size, 0, 'disabling must dispose the plugin effects')
    assert.equal(manager.service.snapshot().installed[0].enabled, false)

    await service.enable(helloManifest.id)
    await service.uninstall(helloManifest.id)
    assert.equal(manager.service.snapshot().installed.length, 0)
    assert.equal(active.size, 0, 'uninstalling must dispose the plugin')
    assert.ok(![...storage.values.keys()].some(key => key.includes(helloManifest.id)), 'the package should be removed')
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('updating settings restarts an active plugin with normalized values', async () => {
  const { core, manager, active, configs } = setup()
  try {
    const service = manager.service
    await service.installFromFile(new File([helloZip()], 'hello.zip'))
    await service.enable(helloManifest.id)
    await service.updateSettings(helloManifest.id, { greeting: 'Hi', count: 9, enabled: false })
    const item = manager.service.snapshot().installed[0]
    assert.equal(item.enabled, true)
    assert.equal(item.active, true)
    assert.equal(item.settings.greeting, 'Hi')
    assert.equal(item.settings.count, 5, 'numbers are clamped to their declared range')
    assert.equal(item.settings.enabled, false)
    assert.equal(configs.at(-1).greeting, 'Hi')
    assert.equal(configs.at(-1).count, 5)
    assert.ok(active.has('third'))
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('installed zips, settings and enabled state survive a restart', async () => {
  const storage = memoryStorage()
  const first = setup({ storage })
  await first.manager.service.installFromFile(new File([helloZip()], 'hello.zip'))
  await first.manager.service.updateSettings(helloManifest.id, { greeting: '持久化' })
  await first.manager.service.enable(helloManifest.id)
  await first.manager.dispose()
  await first.core.stop()

  const secondActive = new Set()
  const secondConfigs = []
  const second = setup({ storage, importModule: fakeImporter(secondActive, secondConfigs) })
  try {
    const item = second.manager.service.snapshot().installed[0]
    assert.equal(item.enabled, true)
    assert.equal(item.settings.greeting, '持久化')
    await second.manager.restore()
    assert.ok(secondActive.has('third'))
    assert.equal(second.manager.service.snapshot().installed[0].active, true)
    assert.equal(secondConfigs.at(-1).greeting, '持久化')
  } finally {
    await second.manager.dispose()
    await second.core.stop()
  }
})

test('only zip files are accepted and installing the same id replaces the package', async () => {
  const { core, manager } = setup()
  try {
    const service = manager.service
    await assert.rejects(service.installFromFile(new File(['export default () => {}'], 'hello.js')), /\.zip/)
    await service.installFromFile(new File([helloZip()], 'hello.zip'))
    const replaced = await service.installFromFile(new File([helloZip({ manifest: { version: '1.2.1' } })], 'again.zip'))
    assert.equal(replaced.manifest.version, '1.2.1')
    assert.equal(service.snapshot().installed.filter(item => item.manifest.id === helloManifest.id).length, 1)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('a package inside one top-level folder resolves its entry and assets', async () => {
  const { core, manager } = setup()
  try {
    const service = manager.service
    await service.installFromFile(new File([makeZip({
      'leaf-plugin/plugin.json': JSON.stringify(helloManifest),
      'leaf-plugin/index.js': 'export default function () {}',
      'leaf-plugin/style.css': 'body { color: blue }',
      'leaf-plugin/README.md': '# hello',
    })], 'nested.zip'))
    const item = service.snapshot().installed[0]
    assert.equal(item.manifest.id, helloManifest.id)
    assert.equal(item.enabled, false)
    const url = await service.assetUrl(helloManifest.id, 'style.css')
    assert.equal(await (await fetch(url)).text(), 'body { color: blue }')
    await service.enable(helloManifest.id)
    assert.equal(service.snapshot().installed[0].active, true)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('invalid packages and unsafe paths are rejected', async () => {
  const { core, manager } = setup()
  try {
    const service = manager.service
    const install = bytes => service.installFromFile(new File([bytes], 'bad.zip'))
    await assert.rejects(install(makeZip({ 'index.js': 'x' })), /plugin\.json/)
    await assert.rejects(install(makeZip({
      'plugin.json': JSON.stringify(helloManifest),
      'sub/plugin.json': JSON.stringify({ ...helloManifest, id: 'com.test.other' }),
    })), /只能有一个/)
    await assert.rejects(install(helloZip({ manifest: { main: 'missing.js' } })), /入口文件/)
    await assert.rejects(install(helloZip({ manifest: { main: '../index.js' } })), /跳出/)
    await assert.rejects(install(makeZip({
      '../evil.js': 'x',
      'plugin.json': JSON.stringify(helloManifest),
      'index.js': 'x',
    })), /不安全/)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('installing an existing plugin id overwrites it and keeps enablement and settings', async () => {
  const { core, manager, active } = setup()
  try {
    const service = manager.service
    const first = await service.installFromFile(new File([helloZip()], 'hello.zip'))
    assert.equal(first.manifest.version, '1.2.0')
    await service.enable(helloManifest.id)
    assert.ok(active.has('third'))
    await service.updateSettings(helloManifest.id, { greeting: '嗨' })
    const updated = await service.installFromFile(new File([
      helloZip({ manifest: { version: '1.3.0' } }),
    ], 'hello-1.3.zip'))
    assert.equal(updated.manifest.version, '1.3.0')
    assert.equal(updated.enabled, true)
    assert.equal(updated.active, true, 'overwrite keeps the plugin running')
    assert.equal(updated.settings.greeting, '嗨')
    const snapshot = service.snapshot()
    assert.equal(snapshot.installed.filter(item => item.manifest.id === helloManifest.id).length, 1)
    await service.disable(helloManifest.id)
    assert.equal(active.has('third'), false)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('GitHub repositories install directly from source files', async () => {
  const manifest = { ...helloManifest, assets: ['data.json'] }
  const files = {
    'plugin.json': JSON.stringify(manifest),
    'index.js': 'export default function () {}',
    'style.css': 'body { color: red }',
    'data.json': '{"hello":true}',
  }
  const requested = []
  const { core, manager, active } = setup({
    options: {
      fetch: async url => {
        requested.push(url)
        const key = url.replace('https://raw.githubusercontent.com/acme/leaf-plugin/main/', '')
        return files[key]
          ? new Response(files[key], { status: 200 })
          : new Response('not found', { status: 404 })
      },
    },
  })
  try {
    const service = manager.service
    const installed = await service.installFromUrl('https://github.com/acme/leaf-plugin')
    assert.equal(installed.manifest.id, helloManifest.id)
    assert.equal(installed.source, 'github')
    assert.equal(installed.sourceUrl, 'https://github.com/acme/leaf-plugin')
    assert.equal(installed.enabled, false)
    assert.equal(active.size, 0, 'installation must not start the plugin')
    assert.ok(requested.includes('https://raw.githubusercontent.com/acme/leaf-plugin/main/style.css'))
    assert.ok(requested.includes('https://raw.githubusercontent.com/acme/leaf-plugin/main/data.json'))

    const asset = await service.assetUrl(helloManifest.id, 'data.json')
    assert.equal(await (await fetch(asset)).text(), '{"hello":true}')
    assert.match(await service.assetUrl(helloManifest.id, 'style.css'), /^blob:/)

    await service.enable(helloManifest.id)
    assert.ok(active.has('third'))
    await service.disable(helloManifest.id)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('GitHub folders use their ref and path, and missing manifests are reported', async () => {
  const requested = []
  const { core, manager } = setup({
    options: {
      fetch: async url => {
        requested.push(url)
        if (url === 'https://raw.githubusercontent.com/acme/leaf-plugin/dev/plugins/hello/plugin.json') {
          return new Response(JSON.stringify(helloManifest), { status: 200 })
        }
        if (url === 'https://raw.githubusercontent.com/acme/leaf-plugin/dev/plugins/hello/index.js') {
          return new Response('export default function () {}', { status: 200 })
        }
        return new Response('not found', { status: 404 })
      },
    },
  })
  try {
    const installed = await manager.service.installFromUrl('https://github.com/acme/leaf-plugin/tree/dev/plugins/hello')
    assert.equal(installed.manifest.id, helloManifest.id)
    assert.equal(requested[0], 'https://raw.githubusercontent.com/acme/leaf-plugin/dev/plugins/hello/plugin.json')

    await assert.rejects(
      manager.service.installFromUrl('https://github.com/acme/empty-plugin'),
      /找不到 plugin\.json/,
    )
    assert.deepEqual(requested.slice(-2), [
      'https://raw.githubusercontent.com/acme/empty-plugin/main/plugin.json',
      'https://raw.githubusercontent.com/acme/empty-plugin/master/plugin.json',
    ])
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('raw entry links install from their containing folder', async () => {
  const requested = []
  const { core, manager } = setup({
    options: {
      fetch: async url => {
        requested.push(url)
        const key = url.replace('https://raw.githubusercontent.com/acme/leaf-plugin/main/plugins/hello/', '')
        const files = {
          'plugin.json': JSON.stringify(helloManifest),
          'index.js': 'export default function () {}',
          'style.css': 'body { color: red }',
        }
        return files[key] ? new Response(files[key], { status: 200 }) : new Response('not found', { status: 404 })
      },
    },
  })
  try {
    const installed = await manager.service.installFromUrl('https://raw.githubusercontent.com/acme/leaf-plugin/main/plugins/hello/index.js')
    assert.equal(installed.manifest.id, helloManifest.id)
    assert.equal(requested[0], 'https://raw.githubusercontent.com/acme/leaf-plugin/main/plugins/hello/plugin.json')
    assert.ok(requested.includes('https://raw.githubusercontent.com/acme/leaf-plugin/main/plugins/hello/style.css'))
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('GitHub zip links still download as packages', async () => {
  const bytes = helloZip()
  const requested = []
  const { core, manager } = setup({
    options: {
      fetch: async (url, init) => {
        assert.equal(init.signal instanceof AbortSignal, true)
        requested.push(url)
        return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } })
      },
    },
  })
  try {
    const installed = await manager.service.installFromUrl('https://github.com/acme/leaf-plugin/blob/main/dist/hello.zip')
    assert.deepEqual(requested, ['https://raw.githubusercontent.com/acme/leaf-plugin/main/dist/hello.zip'])
    assert.equal(installed.source, 'github')
    assert.equal(installed.sourceUrl, 'https://github.com/acme/leaf-plugin/blob/main/dist/hello.zip')
    assert.equal(installed.enabled, false)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('plugin targets resolve GitHub repositories, folders and zip links', () => {
  assert.deepEqual(
    resolvePluginTarget('https://github.com/acme/leaf-plugin'),
    { kind: 'github', owner: 'acme', repo: 'leaf-plugin', path: '', sourceUrl: 'https://github.com/acme/leaf-plugin' },
  )
  assert.deepEqual(
    resolvePluginTarget('https://github.com/acme/leaf-plugin/tree/dev/plugins/hello'),
    {
      kind: 'github', owner: 'acme', repo: 'leaf-plugin', ref: 'dev', path: 'plugins/hello',
      sourceUrl: 'https://github.com/acme/leaf-plugin/tree/dev/plugins/hello',
    },
  )
  assert.deepEqual(
    resolvePluginTarget('https://github.com/acme/leaf-plugin/blob/main/plugins/hello/plugin.json'),
    {
      kind: 'github', owner: 'acme', repo: 'leaf-plugin', ref: 'main', path: 'plugins/hello',
      sourceUrl: 'https://github.com/acme/leaf-plugin/blob/main/plugins/hello/plugin.json',
    },
  )
  assert.deepEqual(
    resolvePluginTarget('https://github.com/acme/leaf-plugin/raw/main/plugin.json'),
    {
      kind: 'github', owner: 'acme', repo: 'leaf-plugin', ref: 'main', path: '',
      sourceUrl: 'https://github.com/acme/leaf-plugin/raw/main/plugin.json',
    },
  )
  assert.deepEqual(
    resolvePluginTarget('https://raw.githubusercontent.com/acme/leaf-plugin/main/plugins/hello/plugin.json'),
    {
      kind: 'github', owner: 'acme', repo: 'leaf-plugin', ref: 'main', path: 'plugins/hello',
      sourceUrl: 'https://raw.githubusercontent.com/acme/leaf-plugin/main/plugins/hello/plugin.json',
    },
  )
  assert.deepEqual(
    resolvePluginTarget('https://raw.githubusercontent.com/acme/leaf-plugin/main/plugins/hello/index.js'),
    {
      kind: 'github', owner: 'acme', repo: 'leaf-plugin', ref: 'main', path: 'plugins/hello',
      sourceUrl: 'https://raw.githubusercontent.com/acme/leaf-plugin/main/plugins/hello/index.js',
    },
  )
  assert.equal(
    resolvePluginTarget('https://github.com/acme/leaf-plugin/blob/main/dist/index.zip').url,
    'https://raw.githubusercontent.com/acme/leaf-plugin/main/dist/index.zip',
  )
  assert.equal(
    resolvePluginTarget('https://github.com/acme/leaf-plugin/releases/download/v1.0.0/leaf-plugin.zip').url,
    'https://github.com/acme/leaf-plugin/releases/download/v1.0.0/leaf-plugin.zip',
  )
  assert.equal(
    resolvePluginTarget('https://github.com/acme/leaf-plugin/archive/refs/heads/main.zip').url,
    'https://github.com/acme/leaf-plugin/archive/refs/heads/main.zip',
  )
  assert.equal(
    resolvePluginTarget('https://github.com/acme/leaf-plugin/releases/tag/v1.2.0').ref,
    'v1.2.0',
  )
  assert.deepEqual(
    resolvePluginTarget('https://github.com/acme/leaf-plugin/blob/main/plugin.js'),
    {
      kind: 'github', owner: 'acme', repo: 'leaf-plugin', ref: 'main', path: '',
      sourceUrl: 'https://github.com/acme/leaf-plugin/blob/main/plugin.js',
    },
  )
  assert.throws(() => resolvePluginTarget('https://github.com/acme'), /仓库|目录/)
  assert.throws(() => resolvePluginTarget('https://example.com/plugin.js'), /\.zip/)
  assert.throws(() => resolvePluginTarget('http://example.com/plugin.zip'), /https/)
})

test('package assets are exposed as blob URLs', async () => {
  const { core, manager } = setup()
  try {
    const service = manager.service
    await service.installFromFile(new File([helloZip()], 'hello.zip'))
    const url = await service.assetUrl(helloManifest.id, 'style.css')
    assert.match(url, /^blob:/)
    const response = await fetch(url)
    assert.equal(await response.text(), 'body { color: red }')
    assert.equal(await service.assetUrl(helloManifest.id, 'missing.css'), undefined)
    assert.equal(await service.assetUrl(helloManifest.id, '../plugin.json'), undefined)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('concurrent enable calls share one activation', async () => {
  let setups = 0
  const { core, manager } = setup({
    importModule: async () => ({
      component(ctx) {
        ctx.effect(() => {
          setups += 1
          return () => { setups -= 1 }
        })
      },
    }),
  })
  try {
    await manager.service.installFromFile(new File([helloZip()], 'hello.zip'))
    await Promise.all([manager.service.enable(helloManifest.id), manager.service.enable(helloManifest.id)])
    assert.equal(setups, 1)
    assert.equal(manager.service.snapshot().installed[0].active, true)
  } finally {
    await manager.dispose()
    await core.stop()
  }
  assert.equal(setups, 0)
})

test('a plugin that never finishes loading times out without hanging the host', async () => {
  const { core, manager } = setup({
    options: { activationTimeout: 40 },
    importModule: async () => ({ component() { return new Promise(() => {}) } }),
  })
  try {
    await manager.service.installFromFile(new File([helloZip()], 'hello.zip'))
    const started = Date.now()
    await assert.rejects(manager.service.enable(helloManifest.id), /插件启动超时/)
    assert.ok(Date.now() - started < 3000)
    assert.equal(manager.service.snapshot().installed[0].enabled, false)
  } finally {
    await manager.dispose()
    await core.stop()
  }
})

test('the host plugin provides the manager on ctx and restores enabled built-ins', async () => {
  const storage = memoryStorage()
  const active = new Set()
  const runtimeComponents = {
    screen: () => ctx => {
      ctx.effect(() => {
        active.add('screen')
        return () => active.delete('screen')
      })
    },
    secrets: values => ctx => {
      ctx.effect(() => {
        active.add('secrets')
        return () => active.delete('secrets')
      })
    },
  }
  const core = createLeafCore()
  try {
    await loadPlugin(core.ctx, pluginHostPlugin, {
      storage,
      runtimeComponents,
      importModule: fakeImporter(new Set(), []),
      now: () => '2026-01-01T00:00:00.000Z',
    })
    assert.ok(core.ctx.plugins)
    await core.ctx.plugins.enableBuiltin('leaf.native.screen')
    assert.ok(active.has('screen'))
  } finally {
    await core.stop()
  }
  assert.equal(active.size, 0, 'stopping the core must dispose built-in plugins')
})


function fakeSaf() {
  const calls = []
  return {
    calls,
    async pick() { return { uri: 'content://test/tree/root', name: 'Documents' } },
    async check({ uri }) { calls.push(['check', uri]); return { status: 'granted' } },
    async list({ uri }) {
      calls.push(['list', uri])
      return uri === 'content://test/tree/root'
        ? { entries: [
          { uri: 'content://test/tree/root/document/notes', name: '笔记', kind: 'directory' },
          { uri: 'content://test/tree/root/document/a.md', name: 'a.md', kind: 'file' },
        ] }
        : { entries: [] }
    },
    async child({ parentUri, name, kind, create }) {
      calls.push(['child', parentUri, name, kind, create])
      return { entry: { uri: `${parentUri}/document/${name}`, name, kind } }
    },
    async read({ uri }) { calls.push(['read', uri]); return { text: '# 标题', lastModified: 123 } },
    async write({ uri, text }) { calls.push(['write', uri, text]) },
    async remove({ parentUri, name, recursive }) { calls.push(['remove', parentUri, name, recursive]) },
  }
}

test('SAF directory handles map folder operations and survive a metadata round-trip', async () => {
  const api = fakeSaf()
  const root = await pickSafFolder(api)
  assert.equal(root.name, 'Documents')
  assert.equal(root.kind, 'directory')
  assert.equal(await root.queryPermission(), 'granted')

  const folder = await root.getDirectoryHandle('工作区', { create: true })
  assert.equal(folder.name, '工作区')
  assert.deepEqual(api.calls.at(-1), ['child', 'content://test/tree/root', '工作区', 'directory', true])

  const file = await folder.getFileHandle('a.md', { create: true })
  const writable = await file.createWritable()
  await writable.write('# 标题')
  await writable.write('\n正文')
  await writable.close()
  assert.deepEqual(api.calls.at(-1), ['write', 'content://test/tree/root/document/工作区/document/a.md', '# 标题\n正文'])
  assert.equal(await (await file.getFile()).text(), '# 标题')

  const entries = []
  for await (const entry of root.values()) entries.push([entry.name, entry.kind])
  assert.deepEqual(entries, [['笔记', 'directory'], ['a.md', 'file']])

  await root.removeEntry('笔记', { recursive: true })
  assert.deepEqual(api.calls.at(-1), ['remove', 'content://test/tree/root', '笔记', true])

  assert.equal(isSafFolderRef(root), true)
  const stored = structuredClone(root)
  assert.equal(isSafFolderRef(stored), true, 'SAF handle must survive IndexedDB structured cloning')
  assert.equal(Object.keys(stored).includes('api'), false, 'Capacitor bridge must not be enumerable')
  const restored = restoreSafFolder(stored)
  assert.equal(restored.uri, root.uri)
  assert.equal(isSafCancellation({ code: 'CANCELLED' }), true)
  assert.equal(isSafCancellation(new Error('boom')), false)
})

test('AI gateway built-in provides ctx.aiGateway and ctx.ai from the local provider store', async () => {
  const { aiGateway } = await vite.ssrLoadModule('/src/ai-gateway.ts')
  const { core, manager } = setup()
  let providerId = ''
  try {
    providerId = aiGateway.saveProvider({
      name: '本地测试服务',
      protocol: 'openai-chat',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
    })
    await manager.service.enableBuiltin('leaf.ai.gateway')
    assert.ok(core.ctx.aiGateway, '启用后应提供 ctx.aiGateway')
    assert.ok(core.ctx.ai, '启用后应继续提供 ctx.ai')
    assert.equal(core.ctx.aiGateway.provider(providerId).name, '本地测试服务')
    assert.equal(core.ctx.aiGateway.providers()[0].apiKey, undefined, '服务信息不得暴露密钥')
    await assert.rejects(
      (async () => {
        for await (const chunk of core.ctx.ai.stream({
          route: providerId, model: 'missing-model',
          messages: [{ role: 'user', content: 'hi' }],
        })) void chunk
      })(),
      /请求失败/,
      '不可达服务应给出可读错误',
    )
    await manager.service.disableBuiltin('leaf.ai.gateway')
    let after
    try { after = core.ctx.aiGateway } catch { after = undefined }
    assert.equal(after, undefined, '停用后应注销 ctx.aiGateway')
  } finally {
    if (providerId) aiGateway.removeProvider(providerId)
    await manager.dispose()
    await core.stop()
  }
})

test('AI gateway store validates providers, hides secrets and persists model caches', async () => {
  const { createAIGatewayStore, AI_GATEWAY_STORAGE_KEY } = await vite.ssrLoadModule('/src/ai-gateway.ts')
  const storage = memoryStorage()
  const requests = []
  const fetch = async (url, init) => {
    requests.push({ url: String(url), init })
    return Response.json({ data: [{ id: 'model-a' }, { id: 'models/model-b' }] })
  }
  const store = createAIGatewayStore(storage, fetch)

  assert.throws(() => store.saveProvider({ name: '', protocol: 'openai-chat', baseUrl: 'https://x.test' }), /服务名称/)
  assert.throws(() => store.saveProvider({ name: 'x', protocol: 'nope', baseUrl: 'https://x.test' }), /协议/)
  assert.throws(() => store.saveProvider({ name: 'x', protocol: 'openai-chat', baseUrl: 'http://x.test' }), /HTTP/)

  const id = store.saveProvider({
    name: '测试服务', protocol: 'openai-chat', baseUrl: 'https://api.example.test/v1/', apiKey: 'sk-secret',
  })
  const snapshot = store.snapshot()
  assert.equal(snapshot.defaultProviderId, id)
  assert.equal(snapshot.providers[0].baseUrl, 'https://api.example.test/v1')
  assert.equal(snapshot.providers[0].hasApiKey, true)
  assert.equal('apiKey' in snapshot.providers[0], false, 'snapshot must not expose keys')
  assert.equal(store.secret(id), 'sk-secret')
  assert.equal(store.providerOptions()[0].label, '测试服务')

  const models = await store.refreshModels(id)
  assert.deepEqual([...models], ['model-a', 'model-b'])
  assert.equal(requests[0].url, 'https://api.example.test/v1/models')
  assert.equal(requests[0].init.headers.Authorization, 'Bearer sk-secret')
  assert.deepEqual(store.snapshot().providers[0].models, ['model-a', 'model-b'])
  assert.deepEqual(store.modelOptions(id).map(option => option.value), ['model-a', 'model-b'])

  const raw = JSON.parse(storage.values.get(AI_GATEWAY_STORAGE_KEY))
  assert.equal(raw.providers[0].apiKey, 'sk-secret', 'keys stay in local app storage only')
  const restored = createAIGatewayStore(storage, fetch)
  assert.equal(restored.snapshot().providers[0].name, '测试服务')
  assert.equal(restored.secret(id), 'sk-secret')
  assert.deepEqual(restored.configs()[0].models, ['model-a', 'model-b'])

  store.saveProvider({ id, name: '改名服务', protocol: 'openai-chat', baseUrl: 'https://api.example.test/v1' })
  assert.equal(store.secret(id), 'sk-secret', 'leaving the key field untouched keeps the stored key')
  store.saveProvider({ id, name: '改名服务', protocol: 'openai-chat', baseUrl: 'https://api.example.test/v1', apiKey: null })
  assert.equal(store.secret(id), undefined)
  assert.equal(store.snapshot().providers[0].hasApiKey, false)

  const second = store.saveProvider({ name: '第二个', protocol: 'ollama', baseUrl: 'http://192.168.1.5:11434' })
  assert.equal(store.snapshot().defaultProviderId, id)
  store.removeProvider(id)
  assert.equal(store.snapshot().defaultProviderId, second)
  store.removeProvider(second)
  assert.equal(store.snapshot().providers.length, 0)
})

test('AI gateway store migrates legacy router URLs and returns cached models on demand', async () => {
  const { createAIGatewayStore } = await vite.ssrLoadModule('/src/ai-gateway.ts')
  const storage = memoryStorage()
  storage.values.set('leaf-agent:plugins:builtins:v1', JSON.stringify({
    enabled: ['leaf.ai.router'],
    values: { 'leaf.ai.router': { localBaseUrl: 'http://127.0.0.1:11434/v1', cloudBaseUrl: '' } },
  }))
  const store = createAIGatewayStore(storage, async () => new Response('offline', { status: 503 }))
  assert.deepEqual(store.snapshot().providers.map(provider => provider.name), ['本地服务'])
  assert.equal(store.snapshot().providers[0].baseUrl, 'http://127.0.0.1:11434/v1')
  const id = store.snapshot().defaultProviderId
  await assert.rejects(store.refreshModels(id), /获取模型列表失败/)
  assert.deepEqual(store.snapshot().providers[0].models, [], 'failed refresh must not invent models')
})

test('dynamic AI settings fields resolve providers and models without static options', async () => {
  const { normalizeSettingFields, normalizeSettingValues } = await vite.ssrLoadModule('/src/plugin-package.ts')
  const fields = normalizeSettingFields([
    { key: 'providerId', label: 'AI 服务', type: 'select', source: 'ai-providers', default: '' },
    { key: 'model', label: '模型', type: 'select', source: 'ai-models', dependsOn: 'providerId', default: '' },
    { key: 'mode', label: '方式', type: 'select', options: [{ label: '快', value: 'fast' }], default: 'fast' },
  ])
  assert.equal(fields[0].source, 'ai-providers')
  assert.deepEqual(fields[0].options, [])
  assert.equal(fields[1].source, 'ai-models')
  assert.equal(fields[1].dependsOn, 'providerId')
  assert.equal(fields[2].options[0].value, 'fast')
  assert.deepEqual(normalizeSettingValues(fields, { providerId: 'p1', model: 'm1', mode: 'bad' }), {
    providerId: 'p1', model: 'm1', mode: 'fast',
  })
  assert.throws(() => normalizeSettingFields([
    { key: 'model', label: '模型', type: 'select', source: 'ai-models', default: '' },
  ]), /dependsOn/)
  assert.throws(() => normalizeSettingFields([
    { key: 'providerId', label: '服务', type: 'text', default: '' },
    { key: 'model', label: '模型', type: 'select', source: 'ai-models', dependsOn: 'providerId', default: '' },
  ]), /dependsOn/)
  assert.throws(() => normalizeSettingFields([
    { key: 'x', label: 'x', type: 'select', source: 'other', default: '' },
  ]), /source/)
})
