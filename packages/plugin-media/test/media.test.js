import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { Context } from 'cordis'
import { createBrowserOcrBackend, createHttpMediaBackend, MediaError, mediaPlugin } from '../dist/index.js'

const audioRef = { id: 'selected-audio' }
const imageRef = { id: 'selected-image' }
const audio = new Blob(['example audio'], { type: 'audio/wav' })
const image = new Blob(['example image'], { type: 'image/png' })
const hasCode = code => error => error instanceof MediaError && error.code === code

async function setup(t, options = {}) {
  const ctx = new Context()
  const handle = ctx.use(mediaPlugin, {
    resolve: async ref => {
      if (ref.id === audioRef.id) return audio
      if (ref.id === imageRef.id) return image
      throw new MediaError('invalid-ref', 'Selection is unknown')
    },
    ...options,
  })
  await handle
  t.after(() => ctx.fiber.dispose())
  return { ctx, handle }
}

test('Cordis consumers receive text from the configured backends', async t => {
  const { ctx } = await setup(t, {
    transcription: { mimeTypes: ['audio/wav'], async recognize(blob) { assert.equal(blob, audio); return 'transcript' } },
    ocr: { mimeTypes: ['image/png'], async recognize(blob) { assert.equal(blob, image); return 'recognized text' } },
  })
  let results
  async function consumer(child) {
    results = await Promise.all([child.media.transcribe(audioRef), child.media.ocr(imageRef)])
  }
  consumer.inject = ['media']
  await ctx.use(consumer)
  assert.deepEqual(results, ['transcript', 'recognized text'])
})

test('missing backends, unselected references and unsupported formats reject before recognition', async t => {
  const { ctx } = await setup(t, {
    transcription: {
      mimeTypes: ['audio/wav'],
      async recognize() { assert.fail('Recognition should never start') },
    },
  })
  await assert.rejects(ctx.media.ocr(imageRef), hasCode('unavailable'))
  await assert.rejects(ctx.media.transcribe('C:/recording.wav'), hasCode('invalid-ref'))
  await assert.rejects(ctx.media.transcribe({ id: 'forged' }), hasCode('invalid-ref'))
  await assert.rejects(ctx.media.transcribe(imageRef), hasCode('unsupported-format'))
})

test('pre-cancellation prevents resolution and mid-resolution cancellation rejects promptly', async t => {
  let resolverSignal
  let started
  const resolving = new Promise(resolve => { started = resolve })
  const { ctx } = await setup(t, {
    resolve(_ref, { signal }) {
      resolverSignal = signal
      started()
      return new Promise(() => {})
    },
    transcription: { mimeTypes: ['audio/wav'], async recognize() { assert.fail('Recognition should never start') } },
  })
  const controller = new AbortController()
  await assert.rejects(ctx.media.transcribe(audioRef, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(resolverSignal, undefined)
  const result = ctx.media.transcribe(audioRef, { signal: controller.signal })
  await resolving
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
  assert.equal(resolverSignal.aborted, true)
})

test('caller cancellation and disposal interrupt active backends and ignore late results', async t => {
  let started
  const calls = []
  const { ctx, handle } = await setup(t, {
    transcription: {
      mimeTypes: ['audio/wav'],
      recognize(_blob, { signal }) {
        return new Promise(resolve => {
          calls.push({ signal, resolve })
          started()
        })
      },
    },
  })
  const service = ctx.media
  const controller = new AbortController()
  let recognizing = new Promise(resolve => { started = resolve })
  const result = service.transcribe(audioRef, { signal: controller.signal })
  await recognizing
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
  assert.equal(calls[0].signal.aborted, true)

  recognizing = new Promise(resolve => { started = resolve })
  const pending = service.transcribe(audioRef)
  const rejection = assert.rejects(pending, hasCode('disposed'))
  await recognizing
  await handle.dispose()
  await rejection
  assert.equal(calls[1].signal.aborted, true)
  assert.equal(ctx.media, undefined)
  for (const call of calls) call.resolve('late result')
  await assert.rejects(service.transcribe(audioRef), hasCode('disposed'))
})

test('browser OCR reports missing capabilities, decodes images and closes bitmaps', async t => {
  const { ctx } = await setup(t, { ocr: createBrowserOcrBackend() })
  const detector = Object.getOwnPropertyDescriptor(globalThis, 'TextDetector')
  const decoder = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  t.after(() => {
    if (detector) Object.defineProperty(globalThis, 'TextDetector', detector)
    else delete globalThis.TextDetector
    if (decoder) Object.defineProperty(globalThis, 'createImageBitmap', decoder)
    else delete globalThis.createImageBitmap
  })
  delete globalThis.TextDetector
  await assert.rejects(ctx.media.ocr(imageRef), hasCode('unavailable'))
  let closes = 0
  const bitmap = { close() { closes++ } }
  globalThis.createImageBitmap = async blob => { assert.equal(blob, image); return bitmap }
  globalThis.TextDetector = class {
    async detect(input) { assert.equal(input, bitmap); return [{ rawValue: 'line one' }, { rawValue: 'line two' }] }
  }
  assert.equal(await ctx.media.ocr(imageRef), 'line one\nline two')
  assert.equal(closes, 1)
  globalThis.TextDetector = class {
    async detect() { throw new Error('OCR failed') }
  }
  await assert.rejects(ctx.media.ocr(imageRef), /OCR failed/)
  assert.equal(closes, 2)
})

test('cancelling during consent prevents upload even if host approval arrives late', async t => {
  let approve
  let started
  let uploads = 0
  const waiting = new Promise(resolve => { started = resolve })
  const { ctx } = await setup(t, {
    transcription: createHttpMediaBackend({
      endpoint: 'https://recognition.example/transcribe',
      mimeTypes: ['audio/wav'],
      filename: () => 'selected.wav',
      authorizeUpload: () => new Promise(resolve => { approve = resolve; started() }),
      fetch: async () => {
        uploads++
        return Response.json({ text: 'unexpected upload' })
      },
    }),
  })
  const controller = new AbortController()
  const result = ctx.media.transcribe(audioRef, { signal: controller.signal })
  await waiting
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
  approve(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(uploads, 0)
})

test('HTTP backend makes a real multipart request only after consent and refuses redirects', async t => {
  const requests = []
  let next = 'success'
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    requests.push({ path: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() })
    if (next === 'redirect') {
      response.writeHead(307, { location: '/other' }).end()
    } else if (next === 'error') {
      response.writeHead(415).end('unsupported format')
    } else {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: next === 'success' ? 'server text' : null }))
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  const endpoint = `http://127.0.0.1:${server.address().port}/transcriptions`
  let allowed = false
  const { ctx } = await setup(t, {
    transcription: createHttpMediaBackend({
      endpoint,
      mimeTypes: ['audio/wav'],
      filename: () => 'selected.wav',
      authorizeUpload: async (blob, options) => {
        assert.equal(blob, audio)
        assert.equal(options.endpoint, endpoint)
        return allowed
      },
      fields: { model: 'transcription-model' },
      headers: { Authorization: 'Bearer test-token' },
    }),
  })
  await assert.rejects(ctx.media.transcribe(audioRef), hasCode('permission-denied'))
  assert.equal(requests.length, 0)

  allowed = true
  assert.equal(await ctx.media.transcribe(audioRef), 'server text')
  assert.equal(requests[0].path, '/transcriptions')
  assert.equal(requests[0].headers.authorization, 'Bearer test-token')
  assert.match(requests[0].headers['content-type'], /^multipart\/form-data; boundary=/)
  assert.match(requests[0].body, /name="file"; filename="selected\.wav"/)
  assert.match(requests[0].body, /example audio/)
  assert.match(requests[0].body, /name="model"\r\n\r\ntranscription-model/)

  next = 'error'
  await assert.rejects(ctx.media.transcribe(audioRef), /HTTP 415/)
  next = 'invalid'
  await assert.rejects(ctx.media.transcribe(audioRef), hasCode('invalid-response'))
  next = 'redirect'
  await assert.rejects(ctx.media.transcribe(audioRef), TypeError)
  assert.equal(requests.length, 4)
  assert.ok(requests.every(request => request.path === '/transcriptions'))
})
