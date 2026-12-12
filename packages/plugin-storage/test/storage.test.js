import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from 'cordis'
import { storagePlugin } from '../dist/index.js'

async function setup(t, options = {}) {
  const ctx = new Context()
  await ctx.use(storagePlugin, options)
  t.after(async () => { await ctx.fiber.dispose() })
  return ctx
}

test('mock storage supports note CRUD and emits snapshots', async t => {
  let id = 0
  let timestamp = 0
  const ctx = await setup(t, {
    createId: () => `note-${++id}`,
    now: () => `time-${++timestamp}`,
  })
  const snapshots = []
  ctx.on('notes:updated', notes => snapshots.push(notes))

  assert.deepEqual(await ctx.storage.getNotes(), [])
  const created = await ctx.storage.createNote({ title: 'First', content: 'Draft' })
  assert.deepEqual(created, {
    id: 'note-1', title: 'First', content: 'Draft',
    createdAt: 'time-1', updatedAt: 'time-1',
  })
  assert.deepEqual(await ctx.storage.getNote(created.id), created)
  assert.deepEqual(snapshots.at(-1), [created])

  const updated = await ctx.storage.updateNote(created.id, { content: 'Published' })
  assert.deepEqual(updated, { ...created, content: 'Published', updatedAt: 'time-2' })
  assert.deepEqual(snapshots.at(-1), [updated])
  assert.equal(await ctx.storage.updateNote('missing', { title: 'ignored' }), undefined)

  assert.equal(await ctx.storage.deleteNote(created.id), true)
  assert.deepEqual(await ctx.storage.getNotes(), [])
  assert.deepEqual(snapshots.at(-1), [])
  assert.equal(await ctx.storage.deleteNote(created.id), false)
})

test('storage plugin can be unloaded and loaded with isolated state', async t => {
  const ctx = new Context()
  const plugin = ctx.use(storagePlugin, {
    createId: () => 'only-note',
    now: () => 'fixed-time',
  })
  await plugin
  await ctx.storage.createNote({ title: 'Temporary', content: 'State' })
  await plugin.dispose()
  assert.equal(ctx.storage, undefined)

  await ctx.use(storagePlugin, {
    createId: () => 'new-note',
    now: () => 'new-time',
  })
  assert.deepEqual(await ctx.storage.getNotes(), [])
  t.after(async () => { await ctx.fiber.dispose() })
})

test('initial notes are copied and duplicate ids are rejected', async t => {
  const initial = {
    id: 'seed', title: 'Seed', content: 'Original',
    createdAt: 'created', updatedAt: 'updated',
  }
  const ctx = await setup(t, { initialNotes: [initial] })
  initial.title = 'Mutated outside'
  const result = await ctx.storage.getNote('seed')
  assert.equal(result.title, 'Seed')
  assert.equal(Object.isFrozen(result), true)
  await assert.rejects(async () => {
    const duplicate = new Context()
    try {
      storagePlugin(duplicate, { initialNotes: [result, result] })
    } finally {
      await duplicate.fiber.dispose()
    }
  }, /Duplicate note id/)
})
