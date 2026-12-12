import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { Context } from 'cordis'
import { observeNotes, sqliteStoragePlugin } from '../dist/index.js'

function adapt(connection) {
  return {
    async execute(sql) { connection.exec(sql) },
    async query(sql, values = []) { return { values: connection.prepare(sql).all(...values) } },
    async run(sql, values = []) { connection.prepare(sql).run(...values) },
  }
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'leaf-storage-'))
  const path = join(directory, 'notes.sqlite')
  const connections = []
  const contexts = []
  t.after(async () => {
    for (const ctx of contexts) await ctx.fiber.dispose()
    for (const connection of connections) {
      if (connection.isOpen) connection.close()
    }
    await rm(directory, { recursive: true, force: true })
  })
  return {
    open() {
      const connection = new DatabaseSync(path)
      connections.push(connection)
      return connection
    },
    async load(database, options = {}) {
      const ctx = new Context()
      contexts.push(ctx)
      const plugin = ctx.use(sqliteStoragePlugin, { database, ...options })
      await plugin
      return { ctx, plugin }
    },
  }
}

test('SQLite CRUD persists across closing and reopening a real database file', async t => {
  const { open, load } = await fixture(t)
  const connection = open()
  connection.exec('CREATE TABLE host_data (value TEXT)')
  connection.exec("INSERT INTO host_data (value) VALUES ('keep')")
  const { ctx, plugin } = await load(adapt(connection), {
    createId: () => "note-'持久化",
    now: () => 'fixed-time',
  })
  const snapshots = []
  const observation = observeNotes(ctx, notes => snapshots.push(notes))
  await observation.ready
  assert.deepEqual(snapshots, [[]])

  const created = await ctx.storage.createNote({ title: "It's a note", content: '初稿\n正文' })
  assert.deepEqual(created, {
    id: "note-'持久化", title: "It's a note", content: '初稿\n正文', createdAt: 'fixed-time', updatedAt: 'fixed-time',
  })
  assert.equal(Object.isFrozen(created), true)
  assert.equal(await ctx.storage.getNote('missing'), undefined)
  assert.equal(await ctx.storage.updateNote('missing', { title: 'ignored' }), undefined)
  assert.equal(await ctx.storage.deleteNote('missing'), false)
  assert.deepEqual(snapshots, [[], [created]])
  assert.equal(Object.isFrozen(snapshots.at(-1)), true)
  assert.equal(Object.isFrozen(snapshots.at(-1)[0]), true)

  observation.dispose()
  await plugin.dispose()
  assert.equal(ctx.storage, undefined)
  assert.equal(connection.prepare('SELECT value FROM host_data').get().value, 'keep')
  connection.close()

  const { ctx: reopened } = await load(adapt(open()), { now: () => 'later-time' })
  assert.deepEqual(await reopened.storage.getNotes(), [created])
  assert.deepEqual(await reopened.storage.getNote(created.id), created)
  const updated = await reopened.storage.updateNote(created.id, { content: '' })
  assert.deepEqual(updated, { ...created, content: '', updatedAt: 'later-time' })
  assert.equal(await reopened.storage.deleteNote(created.id), true)
  assert.equal(await reopened.storage.deleteNote(created.id), false)
  assert.deepEqual(await reopened.storage.getNotes(), [])
})

test('concurrent SQLite writes preserve insertion order and publish each committed snapshot', async t => {
  const { open, load } = await fixture(t)
  const connection = open()
  const reader = open()
  const database = adapt(connection)
  const query = database.query
  database.query = async (...args) => (await query(...args)).values
  const ids = ['z', 'a', 'm']
  let timestamp = 0
  const { ctx } = await load(database, {
    createId: () => ids.shift(),
    now: () => `time-${++timestamp}`,
  })
  const snapshots = []
  const committedAtEvent = []
  const committedNotes = reader.prepare('SELECT id, title, content FROM leaf_notes ORDER BY insertion_order')
  ctx.on('notes:updated', notes => {
    snapshots.push(notes)
    committedAtEvent.push(committedNotes.all().map(row => ({ ...row })))
  })
  const created = await Promise.all(['First', 'Second', 'Third'].map(title =>
    ctx.storage.createNote({ title, content: 'Draft' })))
  assert.deepEqual((await ctx.storage.getNotes()).map(note => note.id), ['z', 'a', 'm'])
  assert.deepEqual(snapshots, [[created[0]], created.slice(0, 2), created])

  const [edited, published, read, deleted] = await Promise.all([
    ctx.storage.updateNote('z', { title: 'Edited' }),
    ctx.storage.updateNote('z', { content: 'Published' }),
    ctx.storage.getNote('z'),
    ctx.storage.deleteNote('a'),
  ])
  assert.deepEqual(edited, { ...created[0], title: 'Edited', updatedAt: 'time-4' })
  assert.deepEqual(published, { ...edited, content: 'Published', updatedAt: 'time-5' })
  assert.deepEqual(read, published)
  assert.equal(deleted, true)
  assert.deepEqual(snapshots.slice(3), [[edited, ...created.slice(1)], [published, ...created.slice(1)], [published, created[2]]])
  assert.deepEqual(committedAtEvent, snapshots.map(notes => notes.map(({ id, title, content }) => ({ id, title, content }))))
})

test('SQLite write failures reject without publishing and a queued write can recover', async t => {
  const { open, load } = await fixture(t)
  const connection = open()
  let id = 0
  const { ctx } = await load(adapt(connection), { createId: () => `note-${++id}` })
  connection.exec(`CREATE TRIGGER reject_note BEFORE INSERT ON leaf_notes
    WHEN NEW.title = 'Rejected' BEGIN SELECT RAISE(ABORT, 'write rejected'); END`)
  const events = []
  ctx.on('notes:updated', notes => events.push(notes))

  const rejected = ctx.storage.createNote({ title: 'Rejected', content: 'Write' })
  const accepted = ctx.storage.createNote({ title: 'Accepted', content: 'Write' })
  await assert.rejects(rejected, /write rejected/)
  const note = await accepted
  assert.deepEqual(await ctx.storage.getNotes(), [note])
  assert.deepEqual(events, [[note]])

  connection.exec('PRAGMA query_only = ON')
  await assert.rejects(ctx.storage.updateNote(note.id, { content: 'Lost' }), /readonly/)
  assert.deepEqual(await ctx.storage.getNote(note.id), note)
  assert.deepEqual(events, [[note]])
})

test('SQLite storage initialization rejects for a closed connection', async t => {
  const { open, load } = await fixture(t)
  const connection = open()
  connection.close()
  await assert.rejects(load(adapt(connection)), /database is not open/i)
})
