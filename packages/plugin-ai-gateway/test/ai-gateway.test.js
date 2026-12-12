import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import defaultPlugin, {
  AI_PROTOCOLS, AI_PROVIDER_PRESETS, aiGatewayPlugin, createAiGateway,
  fetchProviderModels, normalizeBaseUrl,
} from '@leaf-agent/plugin-ai-gateway'

const encoder = new TextEncoder()
const collect = async stream => {
  const result = []
  for await (const text of stream) result.push(text)
  return result
}
const sse = { 'content-type': 'text/event-stream; charset=utf-8' }
const messages = [
  { role: 'system', content: 'be terse' },
  { role: 'user', content: 'hello' },
]
const provider = (overrides = {}) => ({
  id: 'p1', name: '测试服务', protocol: 'openai-chat',
  baseUrl: 'https://api.example.test/v1', apiKey: 'sk-test', ...overrides,
})
const response = text => new Response(text, { headers: sse })
const openaiFrame = value => `data: ${JSON.stringify({ choices: [{ delta: { content: value } }] })}\n\n`
const gatewayFor = (providers, fetch) => createAiGateway({ getProviders: () => providers, fetch })
const request = (overrides = {}) => ({ providerId: 'p1', model: 'm1', messages, ...overrides })

async function setup(t, options) {
  const ctx = new Context()
  const plugin = ctx.use(aiGatewayPlugin, options)
  t.after(() => ctx.fiber.dispose())
  await plugin
  return { ctx, plugin }
}

test('exports protocols/presets and validates base URLs', () => {
  assert.equal(defaultPlugin, aiGatewayPlugin)
  assert.deepEqual(AI_PROTOCOLS.map(item => item.value), [
    'openai-chat', 'openai-responses', 'anthropic', 'gemini', 'ollama', 'azure-openai',
  ])
  assert.ok(AI_PROVIDER_PRESETS.length >= 20)
  assert.ok(AI_PROVIDER_PRESETS.every(item => item.id && item.name && item.baseUrl))
  assert.equal(normalizeBaseUrl('https://api.example.test/v1/'), 'https://api.example.test/v1')
  assert.equal(normalizeBaseUrl('http://localhost:11434/'), 'http://localhost:11434')
  assert.equal(normalizeBaseUrl('http://192.168.1.8:8000/v1'), 'http://192.168.1.8:8000/v1')
  assert.throws(() => normalizeBaseUrl('http://api.example.test/v1'), /HTTP/)
  assert.throws(() => normalizeBaseUrl('ftp://example.test'), /HTTP/)
  assert.throws(() => normalizeBaseUrl('https://user:pass@example.test'), /账号/)
  assert.throws(() => normalizeBaseUrl('not a url'), /无效/)
})

test('OpenAI Chat streams deltas, skips malformed noise, and forwards options', async t => {
  const seen = []
  const { gateway } = gatewayFor([provider()], async (url, init) => {
    seen.push({ url, init })
    return response(
      ': keepalive\n\n' +
      `data: ${JSON.stringify({ choices: [{ delta: { content: [{ type: 'text', text: '你' }] } }] })}\n\n` +
      'data: {"choices":[]}\n\n' +
      openaiFrame('好') +
      'data: [DONE]\n\n' +
      openaiFrame('ignored'),
    )
  })
  const values = await collect(gateway.stream(request({ temperature: 0.2, maxTokens: 32 })))
  assert.deepEqual(values, ['你', '好'])
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, 'https://api.example.test/v1/chat/completions')
  assert.equal(seen[0].init.method, 'POST')
  assert.equal(seen[0].init.redirect, 'error')
  assert.equal(seen[0].init.credentials, 'omit')
  assert.equal(seen[0].init.headers.Authorization, 'Bearer sk-test')
  assert.equal(seen[0].init.headers.Accept, 'text/event-stream')
  assert.deepEqual(JSON.parse(seen[0].init.body), {
    model: 'm1', stream: true, messages, temperature: 0.2, max_tokens: 32,
  })
})

test('OpenAI Responses maps instructions and text delta events', async t => {
  let seen
  const { gateway } = gatewayFor([provider({ protocol: 'openai-responses' })], async (url, init) => {
    seen = { url, init }
    return response(
      'event: response.created\ndata: {"type":"response.created"}\n\n' +
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"甲"}\n\n' +
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"乙"}\n\n' +
      'event: response.completed\ndata: {"type":"response.completed"}\n\n' +
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"ignored"}\n\n',
    )
  })
  assert.deepEqual(await collect(gateway.stream(request({ maxTokens: 16 }))), ['甲', '乙'])
  assert.equal(seen.url, 'https://api.example.test/v1/responses')
  const body = JSON.parse(seen.init.body)
  assert.equal(body.instructions, 'be terse')
  assert.deepEqual(body.input, [{ role: 'user', content: 'hello' }])
  assert.equal(body.max_output_tokens, 16)
})

test('Anthropic uses x-api-key, hoists system and streams text deltas', async t => {
  let seen
  const { gateway } = gatewayFor([provider({ protocol: 'anthropic' })], async (url, init) => {
    seen = { url, init }
    return response(
      'event: ping\ndata: {}\n\n' +
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude"}}\n\n' +
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n' +
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    )
  })
  assert.deepEqual(await collect(gateway.stream(request())), ['Claude'])
  assert.equal(seen.url, 'https://api.example.test/v1/messages')
  assert.equal(seen.init.headers['x-api-key'], 'sk-test')
  assert.equal(seen.init.headers.Authorization, undefined)
  assert.equal(seen.init.headers['anthropic-version'], '2023-06-01')
  const body = JSON.parse(seen.init.body)
  assert.equal(body.system, 'be terse')
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hello' }])
  assert.equal(body.max_tokens, 4096)
})

test('Gemini hits generateContent with encoded model and skips thoughts', async t => {
  let seen
  const { gateway } = gatewayFor([provider({ protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' })], async (url, init) => {
    seen = { url, init }
    return response(
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '想', thought: true }, { text: '答案' }] } }] })}\n\n` +
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '。' }] }, finishReason: 'STOP' }] })}\n\n`,
    )
  })
  assert.deepEqual(await collect(gateway.stream(request({ model: 'models/gemini-2.5-pro' }))), ['答案', '。'])
  assert.equal(
    seen.url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
  )
  assert.equal(seen.init.headers['x-goog-api-key'], 'sk-test')
  const body = JSON.parse(seen.init.body)
  assert.deepEqual(body.systemInstruction, { parts: [{ text: 'be terse' }] })
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: 'hello' }] }])
})

test('Ollama reads NDJSON and sends options', async t => {
  let seen
  const { gateway } = gatewayFor([provider({ protocol: 'ollama', baseUrl: 'http://127.0.0.1:11434', apiKey: undefined })], async (url, init) => {
    seen = { url, init }
    return response(
      '{"message":{"content":"本地"},"done":false}\n' +
      '{"message":{"content":"模型"},"done":false}\n' +
      '{"done":true}\n' +
      '{"message":{"content":"ignored"}}\n',
    )
  })
  assert.deepEqual(await collect(gateway.stream(request({ temperature: 0.1, maxTokens: 9 }))), ['本地', '模型'])
  assert.equal(seen.url, 'http://127.0.0.1:11434/api/chat')
  assert.equal(seen.init.headers.Authorization, undefined)
  const body = JSON.parse(seen.init.body)
  assert.deepEqual(body.options, { temperature: 0.1, num_predict: 9 })
})

test('Azure uses deployment URL, api-key and api-version', async t => {
  let seen
  const { gateway } = gatewayFor([provider({
    protocol: 'azure-openai',
    baseUrl: 'https://res.openai.azure.com',
    apiVersion: '2025-01-01-preview',
  })], async (url, init) => {
    seen = { url, init }
    return response(openaiFrame('Azure') + 'data: [DONE]\n\n')
  })
  assert.deepEqual(await collect(gateway.stream(request({ model: 'my-deploy' }))), ['Azure'])
  assert.equal(
    seen.url,
    'https://res.openai.azure.com/openai/deployments/my-deploy/chat/completions?api-version=2025-01-01-preview',
  )
  assert.equal(seen.init.headers['api-key'], 'sk-test')
  assert.equal(seen.init.headers.Authorization, undefined)
})

test('model discovery supports every protocol and manual fallback', async t => {
  const urls = []
  const fetch = async url => {
    urls.push(String(url))
    if (String(url).includes('/api/tags')) return Response.json({ models: [{ name: 'llama3:8b' }, { name: 'llama3:8b' }] })
    if (String(url).includes('/openai/models')) return new Response('no', { status: 404 })
    if (String(url).includes('api.anthropic.com')) {
      return Response.json({ data: [{ id: 'claude-a' }], has_more: true, last_id: 'claude-a' })
    }
    return Response.json({ data: [{ id: 'gpt-a' }, { id: 'models/gpt-b' }] })
  }
  assert.deepEqual(await fetchProviderModels(provider({ models: ['manual'] }), fetch, new AbortController().signal), ['gpt-a', 'gpt-b', 'manual'])
  assert.deepEqual(await fetchProviderModels(provider({ protocol: 'openai-responses' }), fetch, new AbortController().signal), ['gpt-a', 'gpt-b'])
  assert.deepEqual(await fetchProviderModels(provider({ protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }), fetch, new AbortController().signal), ['claude-a'])
  assert.deepEqual(await fetchProviderModels(provider({ protocol: 'ollama' }), fetch, new AbortController().signal), ['llama3:8b'])
  assert.deepEqual(await fetchProviderModels(provider({ protocol: 'azure-openai', baseUrl: 'https://res.openai.azure.com', models: ['deploy'] }), fetch, new AbortController().signal), ['deploy'])
  assert.ok(urls.some(url => url.endsWith('/models')))
  assert.ok(urls.some(url => url.includes('/api/tags')))
})

test('Gemini model discovery filters unsupported methods and follows pages', async () => {
  const urls = []
  const fetch = async url => {
    urls.push(String(url))
    if (urls.length === 1) {
      return Response.json({
        models: [
          { name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
        ],
        nextPageToken: 'next',
      })
    }
    return Response.json({ models: [{ name: 'models/gemini-b' }] })
  }
  assert.deepEqual(
    await fetchProviderModels(provider({ protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' }), fetch, new AbortController().signal),
    ['gemini-a', 'gemini-b'],
  )
  assert.ok(urls[1].includes('pageToken=next'))
})

test('HTTP failures omit upstream details; invalid frames reject', async t => {
  const { gateway } = gatewayFor([provider()], async () => new Response('secret upstream body', { status: 401 }))
  await assert.rejects(collect(gateway.stream(request())), { message: '测试服务 请求失败 (HTTP 401)' })

  const bad = gatewayFor([provider()], async () => response('data: nope\n\n'))
  await assert.rejects(collect(bad.gateway.stream(request())), /无效 JSON/)
})

test('abort before and during a stream rejects with AbortError and cancels the body', async t => {
  const pre = gatewayFor([provider()], async () => assert.fail('pre-aborted stream must not fetch'))
  await assert.rejects(
    collect(pre.gateway.stream(request({ signal: AbortSignal.abort() }))),
    { name: 'AbortError' },
  )

  let cancelled = 0
  const body = new ReadableStream({
    start(controller) { controller.enqueue(encoder.encode(openaiFrame('first'))) },
    cancel() { cancelled += 1 },
  })
  const live = gatewayFor([provider()], async () => new Response(body, { headers: sse }))
  const controller = new AbortController()
  const iterator = live.gateway.stream(request({ signal: controller.signal }))[Symbol.asyncIterator]()
  assert.deepEqual(await iterator.next(), { value: 'first', done: false })
  controller.abort()
  await assert.rejects(iterator.next(), { name: 'AbortError' })
  assert.equal(cancelled, 1)
  assert.equal(body.locked, false)
})

test('service exposes provider info without keys and supports subscriptions', () => {
  let listener
  let unsubscribed = 0
  const gateway = createAiGateway({
    getProviders: () => [provider()],
    subscribe: fn => { listener = fn; return () => { unsubscribed += 1 } },
    fetch: async () => Response.json({}),
  }).gateway
  assert.deepEqual(gateway.providers(), [{
    id: 'p1', name: '测试服务', protocol: 'openai-chat',
    baseUrl: 'https://api.example.test/v1', models: [],
  }])
  assert.equal(JSON.stringify(gateway.providers()).includes('sk-test'), false)
  assert.equal(gateway.provider('missing'), undefined)
  const off = gateway.subscribe(() => {})
  assert.equal(typeof listener, 'function')
  off()
  assert.equal(unsubscribed, 1)
})

test('ctx plugin provides ctx.aiGateway and ctx.ai, and disposal cancels streams', async t => {
  const { ctx, plugin } = await setup(t, {
    getProviders: () => [provider()],
    fetch: async () => response(openaiFrame('ok') + 'data: [DONE]\n\n'),
  })
  assert.equal(typeof ctx.aiGateway.listModels, 'function')
  assert.deepEqual(await collect(ctx.ai.stream({ route: 'p1', model: 'm1', messages: [{ role: 'user', content: 'hi' }] })), ['ok'])
  await assert.rejects(ctx.aiGateway.listModels('missing'), /未找到 AI 服务/)
  assert.throws(() => ctx.aiGateway.stream(request({ model: '' })), /请先选择或填写模型/)
  await plugin.dispose()
  assert.equal(ctx.ai, undefined)
  assert.equal(ctx.aiGateway, undefined)
})

test('single provider is selected automatically for ctx.ai; ambiguity fails', async t => {
  const { ctx } = await setup(t, {
    getProviders: () => [provider()],
    fetch: async () => response(openaiFrame('auto') + 'data: [DONE]\n\n'),
  })
  assert.deepEqual(await collect(ctx.ai.stream({ route: '', model: 'm1', messages })), ['auto'])

  const many = await setup(t, {
    getProviders: () => [provider(), provider({ id: 'p2', name: '另一个' })],
    fetch: async () => response(openaiFrame('no') + 'data: [DONE]\n\n'),
  })
  await assert.rejects(collect(many.ctx.ai.stream({ route: '', model: 'm1', messages })), /请先选择 AI 服务/)
})

test('stream cannot be consumed twice; invalid messages fail before fetch', async t => {
  let calls = 0
  const { gateway } = gatewayFor([provider()], async () => {
    calls += 1
    return response(openaiFrame('x') + 'data: [DONE]\n\n')
  })
  const stream = gateway.stream(request())
  assert.deepEqual(await collect(stream), ['x'])
  await assert.rejects(collect(stream), /只能被消费一次/)
  assert.equal(calls, 1)
  assert.throws(() => gateway.stream(request({ messages: [] })), /对话不能为空/)
  assert.throws(() => gateway.stream(request({ messages: [{ role: 'tool', content: 'x' }] })), /角色无效/)
  assert.doesNotThrow(() => gateway.stream(request()))
  assert.equal(calls, 1)
})

test('SSE reader survives one-byte chunks, CRLF boundaries and multiline data', async t => {
  const payload = ': keepalive\r\n\r\n' +
    'data: {"choices":[{"delta":\r\ndata: {"content":"你好"}}]}\r\n\r\n' +
    'data: {"choices":[{"delta":{"content":"!"}}]}\r\n\r\n' +
    'data: [DONE]\r\n\r\n'
  const bytes = encoder.encode(payload)
  const { gateway } = gatewayFor([provider()], async () => new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })))
  assert.deepEqual(await collect(gateway.stream(request())), ['你好', '!'])
})

test('Ollama NDJSON reader survives CRLF split across chunks', async t => {
  const payload = '{"message":{"content":"A"},"done":false}\r\n' +
    '{"message":{"content":"B"},"done":false}\r\n' +
    '{"done":true}\r\n'
  const bytes = encoder.encode(payload)
  const { gateway } = gatewayFor([provider({ protocol: 'ollama', baseUrl: 'http://127.0.0.1:11434', apiKey: undefined })], async () =>
    new Response(new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    })))
  assert.deepEqual(await collect(gateway.stream(request())), ['A', 'B'])
})
