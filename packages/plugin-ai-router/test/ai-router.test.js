import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import defaultPlugin, { aiRouterPlugin } from '@leaf-agent/plugin-ai-router'

const encoder = new TextEncoder()
const local = { baseUrl: 'http://127.0.0.1:11434/v1/' }
const cloud = { baseUrl: 'https://api.example.test/v1', credentialAlias: 'model-key' }
const request = (route = 'local', signal) => ({ route, model: 'test-model', messages: [{ role: 'user', content: 'hello' }], signal })
const collect = async stream => { const result = []; for await (const text of stream) result.push(text); return result }
const sseHeaders = { 'content-type': 'text/event-stream; charset=utf-8' }
const chunk = value => `data: ${JSON.stringify({ choices: [{ delta: { content: value } }] })}\n\n`
const done = 'data: [DONE]\n\n'
const fixed = text => new Response(text, { headers: sseHeaders })
const deferred = () => Promise.withResolvers()

async function setup(t, options) {
  const ctx = new Context()
  const plugin = ctx.use(aiRouterPlugin, options)
  t.after(() => ctx.fiber.dispose())
  await plugin
  return { ctx, plugin }
}

test('package entry serves local and cloud deltas, split UTF-8/CRLF, multiline data and terminal markers', async t => {
  assert.equal(defaultPlugin, aiRouterPlugin)
  const seen = []
  const { ctx } = await setup(t, {
    local, cloud, resolveCredential: async () => 'synthetic-key',
    fetch: async (url, init) => {
      seen.push({ url, init })
      const bytes = encoder.encode(': comment\r\n\r\ndata: {\r\ndata: "choices":[{"delta":{"content":"你好"}}]}\r\n\r\n' + chunk('!') + done + chunk('ignored'))
      return new Response(new ReadableStream({ start(c) {
        for (const byte of bytes) c.enqueue(Uint8Array.of(byte))
        c.close()
      } }), { headers: sseHeaders })
    },
  })
  const stream = ctx.ai.stream(request())
  assert.equal(seen.length, 0)
  assert.deepEqual(await collect(stream), ['你好', '!'])
  await assert.rejects(collect(stream), /only be consumed once/)
  assert.deepEqual(await collect(ctx.ai.stream(request('cloud'))), ['你好', '!'])
  assert.equal(seen[0].url, 'http://127.0.0.1:11434/v1/chat/completions')
  assert.equal(seen[1].url, 'https://api.example.test/v1/chat/completions')
  assert.equal(seen[0].init.headers.Authorization, undefined)
  assert.equal(seen[1].init.headers.Authorization, 'Bearer synthetic-key')
  assert.equal(seen[1].init.redirect, 'error')
  assert.equal(seen[1].init.credentials, 'omit')
  assert.equal(seen[1].init.method, 'POST')
  assert.deepEqual(JSON.parse(seen[1].init.body), { model: 'test-model', stream: true, messages: request().messages })
})

test('BYOK resolves on every request and fails closed before fetch', async t => {
  const sent = []
  let calls = 0
  const { ctx } = await setup(t, {
    cloud,
    resolveCredential: async ({ alias, route, model, signal }) => {
      assert.deepEqual({ alias, route, model }, { alias: 'model-key', route: 'cloud', model: 'test-model' })
      assert.equal(signal.aborted, false)
      return ['first-key', 'second-key', undefined][calls++]
    },
    fetch: async (url, init) => { sent.push(init.headers.Authorization); return fixed(done) },
  })
  await collect(ctx.ai.stream(request('cloud')))
  await collect(ctx.ai.stream(request('cloud')))
  await assert.rejects(collect(ctx.ai.stream(request('cloud'))), /credential unavailable/)
  assert.deepEqual(sent, ['Bearer first-key', 'Bearer second-key'])
})

test('local HTTP failure does not retry or fall back and omits upstream details', async t => {
  const calls = []
  const { ctx } = await setup(t, {
    local, cloud,
    resolveCredential: async () => assert.fail('cloud key should not be read'),
    fetch: async url => { calls.push(url); return new Response('sensitive', { status: 503, statusText: 'sensitive' }) },
  })
  await assert.rejects(collect(ctx.ai.stream(request())), { message: 'AI request failed (HTTP 503)' })
  assert.deepEqual(calls, ['http://127.0.0.1:11434/v1/chat/completions'])
})

test('truncated, invalid and error frames reject after any deltas already delivered', async t => {
  const inputs = ['', 'data: {\n\n', 'data: {"error":{"message":"sensitive"}}\n\n', 'data: partial', null]
  const { ctx } = await setup(t, { local, fetch: async () => {
    const next = inputs.shift()
    return next === null ? new Response('not SSE') : fixed(chunk('partial') + next)
  } })
  for (let i = 0; i < 4; i++) {
    const iterator = ctx.ai.stream(request())[Symbol.asyncIterator]()
    assert.deepEqual(await iterator.next(), { value: 'partial', done: false })
    await assert.rejects(iterator.next(), { message: 'AI SSE stream failed or was interrupted' })
  }
  await assert.rejects(collect(ctx.ai.stream(request())), /not an SSE stream/)
})

test('pre-aborted requests have no side effects; abort while resolving stops without a fetch', async t => {
  const started = deferred()
  const result = deferred()
  let calls = 0
  const { ctx } = await setup(t, {
    cloud,
    resolveCredential: ({ signal }) => { calls++; started.resolve(signal); return result.promise },
    fetch: async () => assert.fail('cancelled request must not reach network'),
  })
  await assert.rejects(collect(ctx.ai.stream(request('cloud', AbortSignal.abort()))), { name: 'AbortError' })
  assert.equal(calls, 0)
  const controller = new AbortController()
  const run = assert.rejects(collect(ctx.ai.stream(request('cloud', controller.signal))), { name: 'AbortError' })
  const signal = await started.promise
  controller.abort()
  await run
  assert.equal(signal.aborted, true)
  result.resolve('late-key')
})

test('early iteration return cancels the HTTP signal and releases the reader', async t => {
  let signal
  let cancelled = 0
  const body = new ReadableStream({
    start: controller => controller.enqueue(encoder.encode(chunk('first'))),
    cancel: () => { cancelled++ },
  })
  const { ctx } = await setup(t, { local, fetch: async (_, init) => { signal = init.signal; return new Response(body, { headers: sseHeaders }) } })
  for await (const value of ctx.ai.stream(request())) { assert.equal(value, 'first'); break }
  assert.equal(signal.aborted, true)
  assert.equal(cancelled, 1)
  assert.equal(body.locked, false)
})

test('unloading removes the service and cancels pending body reads and stale calls', async t => {
  const cancelled = deferred()
  const body = new ReadableStream({
    start: controller => controller.enqueue(encoder.encode(chunk('first'))),
    cancel: () => { cancelled.resolve() },
  })
  const { ctx, plugin } = await setup(t, { local, fetch: async () => new Response(body, { headers: sseHeaders }) })
  const service = ctx.ai
  const stream = service.stream(request())
  const iterator = service.stream(request())[Symbol.asyncIterator]()
  assert.equal((await iterator.next()).value, 'first')
  const pending = assert.rejects(iterator.next(), { name: 'AbortError' })
  await plugin.dispose()
  assert.equal(ctx.ai, undefined)
  await pending
  await cancelled.promise
  assert.equal(body.locked, false)
  await assert.rejects(collect(stream), { name: 'AbortError' })
  await assert.rejects(collect(service.stream(request())), { name: 'AbortError' })
})

test('disposing the root releases a paused iterator even before its next read', async t => {
  let cancelled = false
  const body = new ReadableStream({
    start: controller => controller.enqueue(encoder.encode(chunk('first') + chunk('second'))),
    cancel: () => { cancelled = true },
  })
  const { ctx } = await setup(t, { local, fetch: async () => new Response(body, { headers: sseHeaders }) })
  const iterator = ctx.ai.stream(request())[Symbol.asyncIterator]()
  assert.equal((await iterator.next()).value, 'first')
  await ctx.fiber.dispose()
  assert.equal(cancelled, true)
  assert.equal(body.locked, false)
  await assert.rejects(iterator.next(), { name: 'AbortError' })
})

test('aborting a pending fetch closes a late response body', async t => {
  const started = deferred()
  const response = deferred()
  const cancelled = deferred()
  const { ctx } = await setup(t, { local, fetch: (_, init) => {
    started.resolve(init.signal)
    return response.promise
  } })
  const caller = new AbortController()
  const run = assert.rejects(collect(ctx.ai.stream(request('local', caller.signal))), { name: 'AbortError' })
  const signal = await started.promise
  caller.abort()
  await run
  assert.equal(signal.aborted, true)
  const body = new ReadableStream({ cancel: () => { cancelled.resolve() } })
  response.resolve(new Response(body, { headers: sseHeaders }))
  await cancelled.promise
  assert.equal(body.locked, false)
})

test('accepts clean EOF following a complete finish_reason frame', async t => {
  const finish = 'data: {"choices":[{"finish_reason":"stop","delta":{}}]}\n\n'
  const { ctx } = await setup(t, { local, fetch: async () => fixed(chunk('text') + finish) })
  assert.deepEqual(await collect(ctx.ai.stream(request())), ['text'])
})

test('missing resolver or unconfigured route fails before fetch', async t => {
  const { ctx } = await setup(t, { cloud, fetch: async () => assert.fail('request must not reach network') })
  await assert.rejects(collect(ctx.ai.stream(request('cloud'))), /resolver is not configured/)
  await assert.rejects(collect(ctx.ai.stream(request())), /route is not configured/)
})
