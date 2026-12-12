import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import { observeNotes } from '../dist/index.js'

for (const mode of ['update', 'dispose', 'failure']) {
  test(`pending initial snapshot: ${mode}`, async t => {
    const ctx = new Context()
    t.after(() => ctx.fiber.dispose())
    let resolve, reject
    const initial = new Promise((yes, no) => { resolve = yes; reject = no })
    ctx.provide('storage', { getNotes: () => initial })
    const received = []
    const observation = observeNotes(ctx, notes => received.push(notes))
    if (mode === 'failure') {
      reject(new Error('read failed'))
      await assert.rejects(observation.ready, /read failed/)
    } else {
      if (mode === 'dispose') observation.dispose()
      else ctx.emit('notes:updated', [])
      resolve([{ id: 'old' }])
      await observation.ready
      observation.dispose()
    }
    ctx.emit('notes:updated', [])
    assert.deepEqual(received, mode === 'update' ? [[]] : [])
  })
}
