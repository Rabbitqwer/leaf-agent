import { test } from 'node:test'
import assert from 'node:assert/strict'
import { screenPlugin, secretsPlugin, shizukuPlugin } from '../dist/index.js'

function context() {
  return { provide(name, value) { return { name, value } } }
}

test('screen operations fail closed outside Android', async () => {
  const { name, value } = screenPlugin(context())
  assert.equal(name, 'screen')
  assert.equal(await value.permission(), 'unavailable')
  assert.equal(await value.requestPermission(), 'unavailable')
  await assert.rejects(value.snapshot(), { code: 'UNAVAILABLE' })
  await assert.rejects(value.tap({ snapshotId: 'id', x: 1, y: 1 }), { code: 'UNAVAILABLE' })
})

test('shared Shizuku authorization fails closed outside Android', async () => {
  const { name, value } = shizukuPlugin(context())
  assert.equal(name, 'shizuku')
  assert.deepEqual(Object.keys(value).sort(), ['permission', 'requestPermission'])
  assert.equal(await value.permission(), 'unavailable')
  assert.equal(await value.requestPermission(), 'unavailable')
})

test('secrets are owner-scoped and have no public plaintext reader or web fallback', async () => {
  assert.throws(() => secretsPlugin(context(), { owner: '../another' }), TypeError)
  const { name, value } = secretsPlugin(context(), { owner: 'first-party' })
  assert.equal(name, 'secrets')
  assert.deepEqual(Object.keys(value).sort(), ['has', 'remove', 'set'])
  await assert.rejects(value.has('api-key'), { code: 'UNAVAILABLE' })
  await assert.rejects(value.set('api-key', 'dummy'), { code: 'UNAVAILABLE' })
  await assert.rejects(value.remove('api-key'), { code: 'UNAVAILABLE' })
})
