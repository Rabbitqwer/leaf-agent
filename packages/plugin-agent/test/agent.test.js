import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgent, parseAgentDecision } from '../dist/index.js'

function note(id, title, content, extra = {}) {
  return { id, title, content, folder: extra.folder, createdAt: extra.createdAt ?? '2026-12-01T00:00:00Z', updatedAt: extra.updatedAt ?? '2026-12-10T00:00:00Z', favorite: false }
}

function fakeStorage(initial = []) {
  let sequence = 0
  const notes = initial.map(value => ({ ...value }))
  return {
    notes,
    async getNotes() { return notes.map(value => ({ ...value })) },
    async getNote(id) { return notes.find(value => value.id === id) ? { ...notes.find(value => value.id === id) } : undefined },
    async createNote(input, folder) {
      const created = note(`n${++sequence}`, input.title || '无标题', input.content, { folder, updatedAt: new Date().toISOString() })
      notes.push(created)
      return { ...created }
    },
    async updateNote(id, patch) {
      const index = notes.findIndex(value => value.id === id)
      if (index < 0) return undefined
      const previous = notes[index]
      const nextTitle = patch.title ?? previous.title
      const nextId = nextTitle.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || previous.id
      const updated = { ...previous, ...patch, title: nextTitle, id: nextId, updatedAt: new Date().toISOString() }
      notes.splice(index, 1)
      notes.push(updated)
      return { ...updated }
    },
    async deleteNote(id) {
      const index = notes.findIndex(value => value.id === id)
      if (index < 0) return false
      notes.splice(index, 1)
      return true
    },
    folders() { return ['工作', '生活'] },
    async createFolder(name) { return name },
  }
}

function fakeGateway(responses) {
  const calls = []
  return {
    calls,
    providers: () => [{ id: 'mock', name: 'Mock 服务', models: ['mock-model'] }],
    stream(request) {
      calls.push({ ...request, messages: request.messages.map(message => ({ ...message })) })
      const index = Math.min(calls.length - 1, responses.length - 1)
      const response = responses[index]
      return (async function* () {
        const text = typeof response === 'function' ? response(request) : response
        yield text
      })()
    },
  }
}

function agentFor(storage, gateway, options = {}) {
  return createAgent({
    storage: () => storage,
    gateway: () => gateway,
    ai: () => undefined,
    screen: () => undefined,
  }, { providerId: 'mock', model: 'mock-model', maxSteps: 6, confirmWrites: true, ...options })
}

async function collect(iterable) {
  const events = []
  for await (const event of iterable) events.push(event)
  return events
}

const planSearch = JSON.stringify({
  plan: ['搜索相关笔记', '阅读正文', '给出总结'],
  action: { tool: 'notes.search', args: { query: '周报' } },
})
const readFirst = JSON.stringify({ action: { tool: 'notes.read', args: { id: 'n1' } } })
const finalText = JSON.stringify({ final: '本周完成了网关与真机修复，共两条进展。' })

test('runs a multi-step note search and returns a final answer', async () => {
  const storage = fakeStorage([note('n1', '第 49 周周报', '本周完成 AI 网关和真机测试。', { folder: '工作' })])
  const gateway = fakeGateway([planSearch, readFirst, finalText])
  const agent = agentFor(storage, gateway)

  const events = await collect(agent.run('总结一下我的周报'))
  const types = events.map(event => event.type)
  assert.ok(types.includes('plan'))
  assert.equal(events.filter(event => event.type === 'tool').length, 2)
  assert.deepEqual(events.at(-1), { type: 'final', text: '本周完成了网关与真机修复，共两条进展。' })
  assert.equal(gateway.calls.length, 3)
  assert.equal(gateway.calls[0].messages[0].role, 'system')
  assert.match(gateway.calls[0].messages[0].content, /notes\.search/)
  assert.match(gateway.calls[1].messages.at(-1).content, /工具结果（notes\.search）/)
  assert.match(gateway.calls[1].messages.at(-1).content, /n1/)
})

test('runs an actions batch inside one round with no per-round tool cap', async () => {
  const storage = fakeStorage([note('n1', '计划', '内容')])
  const batch = Array.from({ length: 6 }, () => ({ tool: 'notes.list', args: { limit: 1 } }))
  batch.push({ tool: 'notes.read', args: { id: 'n1' } })
  const gateway = fakeGateway([
    JSON.stringify({ plan: ['批量读取'], actions: batch }),
    JSON.stringify({ final: '已批量读取 7 次。' }),
  ])
  const agent = agentFor(storage, gateway, { rounds: 1 })
  const events = await collect(agent.run('批量读取'))
  assert.equal(events.filter(event => event.type === 'tool').length, 7)
  assert.equal(events.filter(event => event.type === 'thinking').length, 2)
  assert.deepEqual(events.at(-1), { type: 'final', text: '已批量读取 7 次。' })
})

test('rounds count model calls and the last round only summarizes', async () => {
  const storage = fakeStorage([note('n1', '计划', '内容')])
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'notes.list', args: {} } }),
    JSON.stringify({ action: { tool: 'notes.read', args: { id: 'n1' } } }),
    JSON.stringify({ final: '轮次用尽，已总结。' }),
  ])
  const agent = agentFor(storage, gateway, { rounds: 2 })
  const events = await collect(agent.run('读一下'))
  assert.equal(events.filter(event => event.type === 'tool').length, 2)
  assert.deepEqual(events.at(-1), { type: 'final', text: '轮次用尽，已总结。' })
  assert.equal(gateway.calls.length, 3)
})

test('a refused delete is not executed and the model can report cancellation', async () => {
  const storage = fakeStorage([note('n1', '临时笔记', '不要删我')])
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'notes.delete', args: { id: 'n1' } } }),
    JSON.stringify({ final: '已取消删除。' }),
  ])
  const agent = agentFor(storage, gateway)
  const confirmations = []
  const events = await collect(agent.run('删掉临时笔记', {
    confirm: async request => { confirmations.push(request); return false },
  }))

  assert.equal(confirmations.length, 1)
  assert.equal(confirmations[0].kind, 'delete')
  const tool = events.find(event => event.type === 'tool')
  assert.equal(tool.ok, false)
  assert.match(tool.detail, /取消/)
  assert.equal(storage.notes.length, 1)
  assert.equal(events.at(-1).type, 'final')
})

test('a confirmed delete is executed', async () => {
  const storage = fakeStorage([note('n1', '临时笔记', '可以删')])
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'notes.delete', args: { id: 'n1' } } }),
    JSON.stringify({ final: '已删除。' }),
  ])
  const agent = agentFor(storage, gateway)
  const events = await collect(agent.run('删掉临时笔记', { confirm: async () => true }))

  const tool = events.find(event => event.type === 'tool')
  assert.equal(tool.ok, true)
  assert.equal(storage.notes.length, 0)
})

test('an update needs confirmation and preserves the note when refused', async () => {
  const storage = fakeStorage([note('n1', '计划', '旧内容')])
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'notes.update', args: { id: 'n1', content: '新内容' } } }),
    JSON.stringify({ final: '已取消修改。' }),
  ])
  const agent = agentFor(storage, gateway)
  await collect(agent.run('把计划改成新内容', { confirm: async () => false }))
  assert.equal(storage.notes[0].content, '旧内容')
})

test('creates a note and derives a title from the first line', async () => {
  const storage = fakeStorage()
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'notes.create', args: { content: '# 明天交周报\n记得带上数据。' } } }),
    JSON.stringify({ final: '已记下。' }),
  ])
  const agent = agentFor(storage, gateway)
  await collect(agent.run('记一下明天交周报'))
  assert.equal(storage.notes.length, 1)
  assert.equal(storage.notes[0].title, '明天交周报')
  assert.match(storage.notes[0].content, /记得带上数据/)
})

test('falls back to raw text when the model ignores the JSON protocol', async () => {
  const storage = fakeStorage()
  const gateway = fakeGateway(['好的，我直接回答：今天适合整理笔记。'])
  const agent = agentFor(storage, gateway)
  const events = await collect(agent.run('随便聊聊'))
  assert.deepEqual(events.at(-1), { type: 'final', text: '好的，我直接回答：今天适合整理笔记。' })
})

test('reports missing provider or model instead of calling the network', async () => {
  const storage = fakeStorage()
  const gateway = fakeGateway([finalText])
  const noProvider = createAgent({ storage: () => storage, gateway: () => gateway, ai: () => undefined }, { model: 'mock-model' })
  assert.equal(noProvider.status().ready, false)
  assert.equal(noProvider.status().label, '需要服务')

  const noModel = agentFor(storage, gateway, { model: '' })
  assert.equal(noModel.status().ready, false)
  assert.equal(noModel.status().label, '需要模型')
})

test('parses fenced JSON, top-level tool shorthand, and rejects prose', () => {
  assert.deepEqual(parseAgentDecision('```json\n{"final":"ok"}\n```'), { final: 'ok' })
  assert.deepEqual(parseAgentDecision('{"tool":"notes.list","args":{"limit":3}}'), {
    action: { tool: 'notes.list', args: { limit: 3 } },
  })
  assert.equal(parseAgentDecision('没有 JSON'), undefined)
})

test('recovers the protocol object when the model wraps it in prose', () => {
  const raw = '注意：我只能输出最后一个 JSON 对象。让我修正一下。 {"plan":["启动虚拟屏并打开微信","读取微信首页"],"action":{"tool":"screen.virtualStart","args":{}}}'
  assert.deepEqual(parseAgentDecision(raw), {
    plan: ['启动虚拟屏并打开微信', '读取微信首页'],
    action: { tool: 'screen.virtualStart', args: {} },
  })
})

test('picks the last usable object and keeps an earlier plan', () => {
  const raw = '先给计划 {"plan":["找笔记","阅读"]} 再看这里 {"action":{"tool":"notes.search","args":{"query":"周报"}}}'
  assert.deepEqual(parseAgentDecision(raw), {
    plan: ['找笔记', '阅读'],
    action: { tool: 'notes.search', args: { query: '周报' } },
  })
})

test('braces inside strings do not break object scanning', () => {
  const raw = '{"final":"模板是 {value}，不要混淆"}'
  assert.deepEqual(parseAgentDecision(raw), { final: '模板是 {value}，不要混淆' })
})

test('malformed protocol json is reported instead of echoed as an answer', async () => {
  const storage = fakeStorage()
  const gateway = fakeGateway(['{"plan":["a"],"action":{"tool": }}'])
  const agent = agentFor(storage, gateway)
  const events = await collect(agent.run('随便做点什么'))
  assert.equal(events.at(-1).type, 'error')
  assert.match(events.at(-1).message, /不是合法 JSON/)
})



function fakeVirtual() {
  const state = { running: false, displayId: 7, width: 720, height: 1280, packageName: '', taps: [], launches: [], keys: [], swipes: [] }
  const xml = '<screen><node id="v0" package="com.android.settings" label="设置" bounds="[315,68][405,128]" clickable="true"/><node id="v1" package="com.android.settings" label="我的设备" bounds="[202,898][366,953]" clickable="true"/><node id="v2" package="com.android.settings" label="存储空间" bounds="[424,669][628,736]" clickable="false"/></screen>'
  return {
    state,
    service: {
      async start() { state.running = true; return { displayId: state.displayId, width: state.width, height: state.height, densityDpi: 420 } },
      async stop() { state.running = false },
      async status() { return { running: state.running, displayId: state.displayId, width: state.width, height: state.height, packageName: state.packageName } },
      async frame() { return { image: 'data:image/jpeg;base64,AA==', bytes: 2 } },
      async hierarchy() { return { id: 'virtual-hierarchy', xml } },
      async ocr() { return { width: 720, height: 1280, lines: [{ text: '我的设备', x: 202, y: 898, width: 164, height: 55 }] } },
      async tap(options) { state.taps.push(options) },
      async swipe(options) { state.swipes.push(options) },
      async key(key) { state.keys.push(key) },
      async launch(packageName) { state.launches.push(packageName); state.packageName = packageName },
      async apps() { return [{ packageName: 'com.android.settings', label: '设置' }, { packageName: 'com.android.chrome', label: 'Chrome' }] },
    },
  }
}

test('screen tap resolves a cached target to coordinates and confirms', async () => {
  const storage = fakeStorage()
  const taps = []
  const screen = {
    async permission() { return 'granted' },
    async snapshot() {
      return {
        id: 'snap-1',
        xml: '<screen><node id="n0" package="com.example.app" label="发送" bounds="[10,20][110,80]" clickable="true"/></screen>',
      }
    },
    async tap(options) { taps.push(options) },
  }
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'screen.snapshot', args: {} } }),
    JSON.stringify({ action: { tool: 'screen.tap', args: { snapshotId: 'snap-1', targetId: 'n0' } } }),
    JSON.stringify({ final: '已点击发送。' }),
  ])
  const confirmations = []
  const agent = createAgent({
    storage: () => storage,
    gateway: () => gateway,
    ai: () => undefined,
    screen: () => screen,
  }, { providerId: 'mock', model: 'mock-model', maxSteps: 6, confirmWrites: true })
  const events = await collect(agent.run('帮我点发送', {
    confirm: async request => { confirmations.push(request); return true },
  }))
  assert.equal(confirmations[0].kind, 'tap')
  assert.deepEqual(taps, [{ snapshotId: 'snap-1', targetId: 'n0', x: 60, y: 50 }])
  assert.equal(events.filter(event => event.type === 'tool').length, 2)
})

test('refuses ids that the storage does not list, including internal metadata paths', async () => {
  const storage = fakeStorage([note('n1', '正常笔记', 'ok')])
  storage.notes.push(note('.leaf/index.json', 'metadata', '{"version":1}'))
  const list = storage.getNotes
  storage.getNotes = async () => (await list()).filter(value => !value.id.startsWith('.leaf/'))
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'notes.delete', args: { id: '.leaf/index.json' } } }),
    JSON.stringify({ final: '没有执行。' }),
  ])
  const agent = agentFor(storage, gateway)
  const events = await collect(agent.run('删掉内部索引', { confirm: async () => true }))
  const tool = events.find(event => event.type === 'tool')
  assert.equal(tool.ok, false)
  assert.match(tool.detail, /找不到/)
  assert.equal(storage.notes.length, 2)
})


test('drives an independent virtual display through launch, hierarchy, tap and key', async () => {
  const storage = fakeStorage()
  const gateway = fakeGateway([
    JSON.stringify({ plan: ['启动虚拟屏', '打开设置', '读取界面', '进入我的设备'], action: { tool: 'screen.virtualStart', args: {} } }),
    JSON.stringify({ action: { tool: 'screen.virtualApps', args: {} } }),
    JSON.stringify({ action: { tool: 'screen.virtualLaunch', args: { app: '设置' } } }),
    JSON.stringify({ action: { tool: 'screen.virtualHierarchy', args: {} } }),
    JSON.stringify({ action: { tool: 'screen.virtualTap', args: { targetId: 'v1' } } }),
    JSON.stringify({ action: { tool: 'screen.virtualKey', args: { key: 'back' } } }),
    JSON.stringify({ final: '已在虚拟屏打开设置并进入我的设备。' }),
  ])
  const virtual = fakeVirtual()
  const agent = createAgent({
    storage: () => storage,
    gateway: () => gateway,
    ai: () => undefined,
    screen: () => ({ async permission() { return 'granted' }, async snapshot() { throw new Error('not used') }, virtual: virtual.service }),
  }, { providerId: 'mock', model: 'mock-model', maxSteps: 6, confirmWrites: true })
  const events = await collect(agent.run('在虚拟屏打开设置，进入我的设备再返回', {
    confirm: async () => true,
  }))
  const toolTitles = events.filter(event => event.type === 'tool').map(event => event.title)
  assert.match(toolTitles[0], /启动虚拟屏/)
  assert.match(toolTitles[1], /可打开的应用/)
  assert.match(toolTitles[2], /打开「设置」/)
  assert.match(toolTitles[3], /读取虚拟屏/)
  assert.match(toolTitles[4], /点击虚拟屏「我的设备」/)
  assert.match(toolTitles[5], /虚拟屏按键/)
  assert.deepEqual(virtual.state.launches, ['com.android.settings'])
  assert.deepEqual(virtual.state.taps, [{ x: 284, y: 926 }])
  assert.deepEqual(virtual.state.keys, ['back'])
  assert.deepEqual(events.at(-1), { type: 'final', text: '已在虚拟屏打开设置并进入我的设备。' })
})

test('falls back to OCR lines when the accessibility tree is empty', async () => {
  const storage = fakeStorage()
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'screen.virtualStart', args: {} } }),
    JSON.stringify({ action: { tool: 'screen.virtualHierarchy', args: {} } }),
    JSON.stringify({ action: { tool: 'screen.virtualTap', args: { targetId: 'ocr-0' } } }),
    JSON.stringify({ final: '已点击画面上的「我的设备」。' }),
  ])
  const virtual = fakeVirtual()
  virtual.state.packageName = 'com.tencent.mm'
  virtual.service.hierarchy = async () => ({ id: 'empty', xml: '<screen></screen>' })
  const agent = createAgent({
    storage: () => storage,
    gateway: () => gateway,
    ai: () => undefined,
    screen: () => ({ async permission() { return 'granted' }, async snapshot() { throw new Error('not used') }, virtual: virtual.service }),
  }, { providerId: 'mock', model: 'mock-model', maxSteps: 5, confirmWrites: true })
  const events = await collect(agent.run('打开微信，点我的设备', { confirm: async () => true }))
  const read = events.filter(event => event.type === 'tool').find(event => /读取虚拟屏/.test(event.title))
  assert.match(read.detail, /画面文字 1 行/)
  assert.deepEqual(virtual.state.taps, [{ x: 284, y: 926 }])
  assert.deepEqual(events.at(-1), { type: 'final', text: '已点击画面上的「我的设备」。' })
})

test('virtual tap is refused when the user cancels confirmation', async () => {
  const storage = fakeStorage()
  const gateway = fakeGateway([
    JSON.stringify({ action: { tool: 'screen.virtualStart', args: {} } }),
    JSON.stringify({ action: { tool: 'screen.virtualHierarchy', args: {} } }),
    JSON.stringify({ action: { tool: 'screen.virtualTap', args: { targetId: 'v1' } } }),
    JSON.stringify({ final: '已取消点击。' }),
  ])
  const virtual = fakeVirtual()
  const agent = createAgent({
    storage: () => storage,
    gateway: () => gateway,
    ai: () => undefined,
    screen: () => ({ async permission() { return 'granted' }, async snapshot() { throw new Error('not used') }, virtual: virtual.service }),
  }, { providerId: 'mock', model: 'mock-model', maxSteps: 4, confirmWrites: true })
  const events = await collect(agent.run('打开设置并点我的设备', { confirm: async () => false }))
  const tap = events.filter(event => event.type === 'tool').find(event => /点击虚拟屏/.test(event.title))
  assert.equal(tap.ok, false)
  assert.match(tap.detail, /取消/)
  assert.equal(virtual.state.taps.length, 0)
})

test('aborts before a second model call when the signal is cancelled', async () => {
  const storage = fakeStorage()
  const gateway = fakeGateway([JSON.stringify({ action: { tool: 'notes.list', args: {} } }), finalText])
  const agent = agentFor(storage, gateway)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(async () => {
    for await (const _event of agent.run('列一下笔记', { signal: controller.signal })) { /* consume */ }
  }, error => error?.name === 'AbortError')
})
