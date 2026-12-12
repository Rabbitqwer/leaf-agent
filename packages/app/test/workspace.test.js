import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createLeafCore, loadPlugin } from '@leaf-agent/core'
import { createMemoryDirectory } from './fake-directory.js'

const vite = await createServer({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true },
  ssr: { external: ['@leaf-agent/core'] },
  appType: 'custom',
})

after(async () => { await vite.close() })

async function openWorkspace(extra = {}) {
  const { workspaceStoragePlugin } = await vite.ssrLoadModule('/src/workspace-storage.ts')
  const directory = extra.directory ?? createMemoryDirectory('workspace')
  const core = createLeafCore()
  const events = []
  core.ctx.on('notes:updated', notes => events.push(notes))
  await loadPlugin(core.ctx, workspaceStoragePlugin, { directory, name: '测试工作区', historyIntervalMs: 0, ...extra })
  return { core, storage: core.ctx.storage, directory, events }
}

test('workspace storage persists notes as markdown files in category folders', async () => {
  const { core, storage, directory, events } = await openWorkspace()
  try {
    assert.equal(storage.workspaceName, '测试工作区')
    assert.deepEqual([...storage.folders()], [])

    const folder = await storage.createFolder('灵感')
    assert.equal(folder, '灵感')
    assert.deepEqual([...storage.folders()], ['灵感'])
    await assert.rejects(() => storage.createFolder('喜欢'), /保留分类/)

    const note = await storage.createNote({ title: '第一天', content: '# 你好' }, '灵感')
    assert.equal(note.id, '灵感/第一天.md')
    assert.equal(note.folder, '灵感')
    assert.equal(note.favorite, false)
    const folderHandle = await directory.getDirectoryHandle('灵感')
    const file = await folderHandle.getFileHandle('第一天.md')
    assert.equal(await (await file.getFile()).text(), '# 你好')
    assert.ok(events.length > 0)

    const renamed = await storage.updateNote(note.id, { title: '第二天', content: '# 你好\n\n更新' })
    assert.equal(renamed.id, '灵感/第二天.md')
    assert.equal(renamed.title, '第二天')
    assert.equal(renamed.content, '# 你好\n\n更新')
    await assert.rejects(() => folderHandle.getFileHandle('第一天.md'))

    const favorited = await storage.favorite(renamed.id, true)
    assert.equal(favorited.favorite, true)
    const listed = await storage.getNotes()
    assert.equal(listed.length, 1)
    assert.equal(listed[0].favorite, true)

    const copy = await storage.copy(renamed.id)
    assert.equal(copy.title, '第二天 副本')
    assert.equal(copy.folder, '灵感')
    assert.equal((await storage.getNotes()).length, 2)

    const moved = await storage.move(copy.id, '')
    assert.equal(moved.id, '第二天 副本.md')
    assert.equal(moved.folder, '')
    assert.equal((await storage.getNotes()).filter(item => item.folder === '').length, 1)

    const indexHandle = await (await directory.getDirectoryHandle('.leaf')).getFileHandle('index.json')
    const index = JSON.parse(await (await indexHandle.getFile()).text())
    assert.equal(index.version, 1)
    assert.equal(index.notes['灵感/第二天.md'].favorite, true)

    const mergedInto = await storage.createNote({ title: '汇总', content: '总览' }, '')
    const merged = await storage.merge(moved.id, mergedInto.id)
    assert.match(merged.content, /总览[\s\S]*# 你好/)
    assert.equal((await storage.getNote(moved.id)), undefined)

    assert.equal(await storage.deleteNote(merged.id), true)
    assert.equal((await storage.getNote(merged.id)), undefined)
  } finally {
    await core.stop()
  }
})

test('workspace storage records old content as restorable history', async () => {
  const { core, storage } = await openWorkspace()
  try {
    const note = await storage.createNote({ title: '历史', content: '版本一' })
    await storage.updateNote(note.id, { content: '版本二' })
    await storage.updateNote(note.id, { content: '版本三' })

    const versions = await storage.history(note.id)
    assert.equal(versions.length, 2)
    assert.equal(versions[0].content, '版本二')
    assert.equal(versions[1].content, '版本一')

    const restored = await storage.restore(note.id, versions[1].id)
    assert.equal(restored.content, '版本一')
    assert.equal((await storage.history(note.id)).length, 3)
  } finally {
    await core.stop()
  }
})

test('workspace storage recovers notes and index renamed by an Android provider', async () => {
  const directory = createMemoryDirectory('workspace')
  const leaf = await directory.getDirectoryHandle('.leaf', { create: true })
  const indexFile = await leaf.getFileHandle('index.json (1).txt', { create: true })
  const indexWriter = await indexFile.createWritable()
  await indexWriter.write(JSON.stringify({
    version: 1,
    notes: { '旧笔记.md (1).txt': { createdAt: '2026-01-02T00:00:00.000Z', favorite: true } },
  }))
  await indexWriter.close()
  const legacy = await directory.getFileHandle('旧笔记.md (1).txt', { create: true })
  const legacyWriter = await legacy.createWritable()
  await legacyWriter.write('旧内容')
  await legacyWriter.close()

  const { core, storage } = await openWorkspace({ directory, historyIntervalMs: 0 })
  try {
    const notes = await storage.getNotes()
    assert.equal(notes.length, 1)
    assert.equal(notes[0].id, '旧笔记.md (1).txt')
    assert.equal(notes[0].title, '旧笔记')
    assert.equal(notes[0].favorite, true, 'index.json.txt should still be read')

    const healed = await storage.updateNote(notes[0].id, { content: '修复后的内容' })
    assert.equal(healed.id, '旧笔记.md')
    assert.equal(healed.title, '旧笔记')
    assert.equal(healed.content, '修复后的内容')
    assert.equal(await storage.getNote('旧笔记.md (1).txt'), undefined)
    assert.equal((await storage.getNote('旧笔记.md')).content, '修复后的内容')
  } finally {
    await core.stop()
  }
})

test('workspace storage reads notes edited directly in the folder', async () => {
  const { core, storage, directory } = await openWorkspace()
  try {
    const folder = await directory.getDirectoryHandle('外部', { create: true })
    const file = await folder.getFileHandle('外部笔记.md', { create: true })
    const writable = await file.createWritable()
    await writable.write('来自文件系统')
    await writable.close()

    const notes = await storage.getNotes()
    assert.equal(notes.length, 1)
    assert.equal(notes[0].title, '外部笔记')
    assert.equal(notes[0].folder, '外部')
    assert.equal(notes[0].content, '来自文件系统')
    assert.deepEqual([...storage.folders()], ['外部'])
  } finally {
    await core.stop()
  }
})

test('rapid edits coalesce into one history snapshot and blank versions are skipped', async () => {
  const { core, storage } = await openWorkspace({ historyIntervalMs: 60_000 })
  try {
    const note = await storage.createNote({ title: '合并历史', content: '甲' })
    await storage.updateNote(note.id, { content: '乙' })
    await storage.updateNote(note.id, { content: '丙' })

    const versions = await storage.history(note.id)
    assert.equal(versions.length, 1)
    assert.equal(versions[0].content, '甲')

    const blank = await storage.createNote({ title: '空白', content: '' })
    await storage.updateNote(blank.id, { content: '第一段' })
    assert.equal((await storage.history(blank.id)).length, 0)

    const restored = await storage.restore(note.id, versions[0].id)
    assert.equal(restored.content, '甲')
    const after = await storage.history(note.id)
    assert.equal(after.length, 2)
    assert.equal(after[0].content, '丙')
  } finally {
    await core.stop()
  }
})
