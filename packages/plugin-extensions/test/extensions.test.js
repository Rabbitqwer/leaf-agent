import assert from 'node:assert/strict'
import test from 'node:test'
import { webcrypto } from 'node:crypto'
import { Context } from 'cordis'
import { extensionsPlugin } from '../dist/index.js'

const encoder = new TextEncoder()
const algorithm = { name: 'ECDSA', hash: 'SHA-256' }

async function fixture(t) {
  if (!globalThis.crypto?.subtle) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto })
    t.after(() => descriptor ? Object.defineProperty(globalThis, 'crypto', descriptor) : delete globalThis.crypto)
  }
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const pinnedPublicKey = new Uint8Array(await webcrypto.subtle.exportKey('spki', keys.publicKey))
  const bundles = new Map()
  const catalog = []
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())

  async function bundle(ref, component, fields = {}, privateServices) {
    const module = encoder.encode(ref)
    const sha256 = Buffer.from(await webcrypto.subtle.digest('SHA-256', module)).toString('hex')
    const data = { id: 'example.notes', version: '1.0.0', hostApi: '1.0.0', module: 'example.notes', sha256, ...fields }
    const manifest = encoder.encode(JSON.stringify(data))
    const signature = new Uint8Array(await webcrypto.subtle.sign(algorithm, keys.privateKey, manifest))
    const selected = { manifest, signature, module }
    bundles.set(ref, selected)
    if (component) catalog.push({ ...data, component, privateServices })
    return selected
  }

  async function start(overrides = {}) {
    const handle = ctx.use(extensionsPlugin, {
      pinnedPublicKey, hostApiVersion: '1.0.0', catalog,
      readBundle: async ref => {
        if (!bundles.has(ref)) throw new Error('Bundle was not selected by host')
        return bundles.get(ref)
      },
      ...overrides,
    })
    await handle
    return { handle, service: ctx.extensions }
  }
  return { ctx, bundle, bundles, start }
}

const id = 'example.notes'

test('updates in a separate Cordis service realm and waits for old and uninstalled effects', async t => {
  const { bundle, start } = await fixture(t)
  const effects = new Set()
  function plugin(label) {
    return ctx => {
      ctx.provide('privateNotes', { label })
      ctx.effect(() => {
        effects.add(label)
        return async () => {
          await new Promise(resolve => setImmediate(resolve))
          effects.delete(label)
        }
      })
    }
  }
  await bundle('first', plugin('first'), {}, ['privateNotes'])
  await bundle('second', plugin('second'), { version: '1.1.0' }, ['privateNotes'])
  const { service } = await start()
  assert.equal(await service.install('first'), undefined)
  assert.deepEqual([...effects], ['first'])
  await assert.rejects(service.install('first'), /already installed/)
  assert.equal(await service.update(id, 'second'), undefined)
  assert.deepEqual([...effects], ['second'])
  assert.equal(await service.uninstall(id), undefined)
  assert.equal(effects.size, 0)
  await service.uninstall(id)
})

test('rejects unauthorized, tampered, incompatible, and uncatalogued bundles before activation', async t => {
  const { bundle, bundles, start } = await fixture(t)
  let applied = 0
  const component = () => { applied++ }
  const valid = await bundle('valid', component)
  bundles.set('tampered-manifest', { ...valid, manifest: Uint8Array.from(valid.manifest, (byte, i) => i === 0 ? byte ^ 1 : byte) })
  bundles.set('tampered-module', { ...valid, module: encoder.encode('different bytes') })
  await bundle('incompatible', component, { hostApi: '2.0.0' })
  await bundle('uncatalogued', undefined)
  await bundle('bad-version', component, { version: '01.0.0' })
  const other = await fixture(t)
  bundles.set('foreign-signer', await other.bundle('valid', undefined))
  const { service } = await start()
  await assert.rejects(service.install('unselected'), /not selected/)
  await assert.rejects(service.install('tampered-manifest'), /signature verification failed/)
  await assert.rejects(service.install('foreign-signer'), /signature verification failed/)
  await assert.rejects(service.install('tampered-module'), /integrity verification failed/)
  await assert.rejects(service.install('incompatible'), /Incompatible/)
  await assert.rejects(service.install('uncatalogued'), /trusted host catalog/)
  await assert.rejects(service.install('bad-version'), /Invalid extension manifest/)
  assert.equal(applied, 0)
})

test('disposes a failed update candidate and leaves the old effects active', async t => {
  const { bundle, start } = await fixture(t)
  const effects = new Set()
  const old = ctx => { ctx.effect(() => { effects.add('old'); return () => { effects.delete('old') } }) }
  const failing = async ctx => {
    ctx.effect(() => { effects.add('candidate'); return () => { effects.delete('candidate') } })
    await Promise.resolve()
    throw new Error('candidate setup failed')
  }
  await bundle('old', old)
  await bundle('failing', failing, { version: '1.1.0' })
  await bundle('wrong-id', () => assert.fail('wrong ID component ran'), { id: 'example.other' })
  const { service } = await start()
  await assert.rejects(service.update(id, 'old'), /not installed/)
  await service.install('old')
  await assert.rejects(service.update(id, 'wrong-id'), /ID does not match/)
  await assert.rejects(service.update(id, 'failing'), /candidate setup failed/)
  assert.deepEqual([...effects], ['old'])
  await service.uninstall(id)
  assert.equal(effects.size, 0)
})

test('disposes pending fibers so a later service cannot start the rejected candidate', async t => {
  const { ctx, bundle, start } = await fixture(t)
  let applied = 0
  let oldActive = false
  const pending = Object.assign(() => { applied++ }, { inject: ['lateService'] })
  await bundle('pending', pending, { version: '1.1.0' })
  await bundle('old', ctx => { ctx.effect(() => { oldActive = true; return () => { oldActive = false } }) })
  const { service } = await start()
  await assert.rejects(service.install('pending'), /did not become active/)
  await service.install('old')
  await assert.rejects(service.update(id, 'pending'), /did not become active/)
  ctx.provide('lateService', true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(applied, 0)
  assert.equal(oldActive, true)
})

test('manager disposal cleans up active extensions and aborts an in-flight host read', async t => {
  const { bundle, start } = await fixture(t)
  let cleanups = 0
  const selected = await bundle('selected', ctx => { ctx.effect(() => () => { cleanups++ }) })
  const started = Promise.withResolvers()
  const { service, handle } = await start({
    async readBundle(ref, signal) {
      if (ref === 'selected') return selected
      started.resolve()
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    },
  })
  await service.install('selected')
  const updating = assert.rejects(service.update(id, 'pending-read'), /disposed/)
  await started.promise
  await handle.dispose()
  await updating
  assert.equal(cleanups, 1)
  await handle.dispose()
  assert.equal(cleanups, 1)
  await assert.rejects(service.install('selected'), /disposed/)
})
