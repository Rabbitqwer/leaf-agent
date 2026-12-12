import type { LeafContext } from '@leaf-agent/core'
import type { NewNote, Note, NoteUpdate, StorageService } from '@leaf-agent/plugin-storage'
import type { DirectoryHandleLike, FileHandleLike } from './workspace-directory.js'

export interface WorkspaceNote extends Note {
  /** Empty string means the workspace root. */
  readonly folder: string
  readonly favorite: boolean
}

export interface HistoryVersion {
  readonly id: string
  readonly savedAt: string
  readonly content: string
}

export interface WorkspaceStorageService extends StorageService {
  readonly workspaceName: string
  folders(): readonly string[]
  notes(): Promise<readonly WorkspaceNote[]>
  getNote(id: string): Promise<WorkspaceNote | undefined>
  getNotes(): Promise<readonly WorkspaceNote[]>
  createNote(input: NewNote, folder?: string): Promise<WorkspaceNote>
  updateNote(id: string, update: NoteUpdate, options?: { history?: boolean }): Promise<WorkspaceNote | undefined>
  deleteNote(id: string): Promise<boolean>
  createFolder(name: string): Promise<string>
  favorite(id: string, favorite: boolean): Promise<WorkspaceNote | undefined>
  move(id: string, folder: string): Promise<WorkspaceNote | undefined>
  copy(id: string): Promise<WorkspaceNote | undefined>
  merge(sourceId: string, targetId: string): Promise<WorkspaceNote | undefined>
  history(id: string): Promise<readonly HistoryVersion[]>
  restore(id: string, versionId: string): Promise<WorkspaceNote | undefined>
}

export interface WorkspaceStorageOptions {
  readonly directory: DirectoryHandleLike
  readonly name: string
  readonly now?: () => string
  /** Minimum gap between automatic history snapshots of one note. */
  readonly historyIntervalMs?: number
}

interface IndexEntry {
  createdAt: string
  favorite: boolean
}

interface IndexState {
  version: 1
  notes: Record<string, IndexEntry>
}

const leafFolder = '.leaf'
const indexFile = 'index.json'
const historyFolder = 'history'
const maxVersions = 20
const reservedFolders = new Set(['全部', '喜欢'])

// Some Android document providers append the MIME extension to a requested
// name (e.g. "note.md" -> "note.md (1).txt"). Treat those as markdown too so
// notes created by older builds remain visible and can heal on the next save.
const renamedMarkdown = /^(.*)\.md(?: \(\d+\))?\.txt$/i

function isMarkdown(name: string) {
  return name.toLowerCase().endsWith('.md') || renamedMarkdown.test(name)
}

function trimFileName(value: string) {
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')
}

function noteBase(title: string) {
  let base = trimFileName(title).replace(/^\.+/, '').slice(0, 80) || '无标题'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = `笔记-${base}`
  return base
}

function folderName(name: string) {
  const base = trimFileName(name).replace(/^\.+/, '').slice(0, 60)
  if (!base) throw new Error('分类名称不能为空')
  if (reservedFolders.has(base)) throw new Error('“全部”和“喜欢”是保留分类')
  return base
}

function splitId(id: string): { folder: string; name: string } {
  const slash = id.indexOf('/')
  if (slash < 0) return { folder: '', name: id }
  return { folder: id.slice(0, slash), name: id.slice(slash + 1) }
}

function makeId(folder: string, name: string) {
  return folder ? `${folder}/${name}` : name
}

function encodeId(id: string) {
  const bytes = new TextEncoder().encode(id)
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function titleOf(name: string) {
  if (name.toLowerCase().endsWith('.md')) return name.slice(0, -3)
  const match = renamedMarkdown.exec(name)
  return match ? match[1] : name
}

function compareVersionNames(a: string, b: string) {
  const [aStamp, aSequence] = a.split('-')
  const [bStamp, bSequence] = b.split('-')
  return (Number(bStamp) || 0) - (Number(aStamp) || 0)
    || (Number(bSequence) || 0) - (Number(aSequence) || 0)
}

async function fileExists(directory: DirectoryHandleLike, name: string) {
  try {
    await directory.getFileHandle(name)
    return true
  } catch {
    return false
  }
}

export function workspaceStoragePlugin(ctx: LeafContext, options: WorkspaceStorageOptions) {
  const root = options.directory
  const now = options.now ?? (() => new Date().toISOString())
  const historyInterval = options.historyIntervalMs ?? 60_000
  let folders: string[] = []
  let index: IndexState = { version: 1, notes: {} }
  let indexWrite: Promise<void> = Promise.resolve()
  let versionSequence = 0
  const lastVersionAt = new Map<string, number>()

  async function readText(directory: DirectoryHandleLike, name: string) {
    const handle = await directory.getFileHandle(name)
    return (await handle.getFile()).text()
  }

  async function writeText(directory: DirectoryHandleLike, name: string, text: string) {
    const handle = await directory.getFileHandle(name, { create: true })
    const writable = await handle.createWritable()
    try {
      await writable.write(text)
    } finally {
      await writable.close()
    }
    // The provider may expose a different display name than requested.
    return handle.name
  }

  async function readIndexText(leaf: DirectoryHandleLike) {
    try { return await readText(leaf, indexFile) } catch { /* look for a provider-renamed copy */ }
    for await (const entry of leaf.values()) {
      if (entry.kind !== 'file' || !/^index\.json(?: \(\d+\))?\.txt$/i.test(entry.name)) continue
      try { return await readText(leaf, entry.name) } catch { /* try the next copy */ }
    }
    throw new Error('index not found')
  }

  async function loadIndex() {
    try {
      const leaf = await root.getDirectoryHandle(leafFolder)
      const parsed = JSON.parse(await readIndexText(leaf))
      if (parsed?.version !== 1 || !parsed.notes || typeof parsed.notes !== 'object') return
      const notes: Record<string, IndexEntry> = {}
      for (const [id, value] of Object.entries(parsed.notes as Record<string, unknown>)) {
        if (!value || typeof value !== 'object') continue
        const createdAt = (value as IndexEntry).createdAt
        if (typeof createdAt !== 'string') continue
        notes[id] = { createdAt, favorite: (value as IndexEntry).favorite === true }
      }
      index = { version: 1, notes }
    } catch {
      // A missing or damaged index only loses favorite flags and creation dates.
    }
  }

  function persistIndex() {
    const payload = JSON.stringify(index)
    indexWrite = indexWrite.then(async () => {
      try {
        const leaf = await root.getDirectoryHandle(leafFolder, { create: true })
        await writeText(leaf, indexFile, payload)
      } catch {
        // File contents remain authoritative when metadata cannot be written.
      }
    })
    return indexWrite
  }

  async function scanFolders() {
    const found: string[] = []
    for await (const entry of root.values()) {
      if (entry.kind === 'directory' && !entry.name.startsWith('.')) found.push(entry.name)
    }
    folders = found.sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }

  async function readNote(handle: FileHandleLike, folder: string): Promise<WorkspaceNote> {
    const file = await handle.getFile()
    const content = await file.text()
    const id = makeId(folder, handle.name)
    const meta = index.notes[id]
    const modified = new Date(file.lastModified || Date.now()).toISOString()
    return Object.freeze({
      id,
      title: titleOf(handle.name),
      content,
      folder,
      favorite: meta?.favorite ?? false,
      createdAt: meta?.createdAt ?? modified,
      updatedAt: modified,
    })
  }

  async function listNotes(): Promise<readonly WorkspaceNote[]> {
    const notes: WorkspaceNote[] = []
    const found: string[] = []
    for await (const entry of root.values()) {
      if (entry.kind === 'file') {
        if (isMarkdown(entry.name)) notes.push(await readNote(entry as FileHandleLike, ''))
      } else if (!entry.name.startsWith('.')) {
        found.push(entry.name)
        const directory = entry as DirectoryHandleLike
        for await (const child of directory.values()) {
          if (child.kind === 'file' && isMarkdown(child.name)) {
            notes.push(await readNote(child as FileHandleLike, entry.name))
          }
        }
      }
    }
    folders = found.sort((a, b) => a.localeCompare(b, 'zh-CN'))
    return Object.freeze(notes.sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title, 'zh-CN')
    ))
  }

  async function getNote(id: string) {
    const { folder, name } = splitId(id)
    try {
      const directory = folder ? await root.getDirectoryHandle(folder) : root
      const handle = await directory.getFileHandle(name)
      return await readNote(handle, folder)
    } catch {
      return undefined
    }
  }

  async function uniqueName(directory: DirectoryHandleLike, base: string, folder: string, ignoreId?: string) {
    for (let number = 1; number < 1000; number++) {
      const name = `${number === 1 ? base : `${base} (${number})`}.md`
      if (makeId(folder, name) === ignoreId) return name
      if (!await fileExists(directory, name)) return name
    }
    throw new Error('同名文件过多，请换一个标题')
  }

  async function historyDirectory(id: string, create: boolean) {
    const leaf = await root.getDirectoryHandle(leafFolder, { create })
    const history = await leaf.getDirectoryHandle(historyFolder, { create })
    return history.getDirectoryHandle(encodeId(id), { create })
  }

  async function saveVersion(id: string, content: string, force = false) {
    if (!content.trim()) return
    const previous = lastVersionAt.get(id)
    const stamp = Date.now()
    if (!force && previous !== undefined && stamp - previous < historyInterval) return
    try {
      const directory = await historyDirectory(id, true)
      const name = `${stamp}-${String(versionSequence++).padStart(6, '0')}-${Math.random().toString(36).slice(2, 7)}.md`
      await writeText(directory, name, content)
      lastVersionAt.set(id, stamp)
      const names: string[] = []
      for await (const entry of directory.values()) {
        if (entry.kind === 'file' && isMarkdown(entry.name)) names.push(entry.name)
      }
      names.sort(compareVersionNames)
      for (const old of names.slice(maxVersions)) await directory.removeEntry(old)
    } catch {
      // History is a convenience; a failed snapshot must not block saving.
    }
  }

  async function moveVersions(from: string, to: string) {
    if (from === to) return
    try {
      const source = await historyDirectory(from, false)
      const target = await historyDirectory(to, true)
      for await (const entry of source.values()) {
        if (entry.kind !== 'file' || !isMarkdown(entry.name)) continue
        await writeText(target, entry.name, await readText(source, entry.name))
      }
      const leaf = await root.getDirectoryHandle(leafFolder)
      const history = await leaf.getDirectoryHandle(historyFolder)
      await history.removeEntry(encodeId(from), { recursive: true })
    } catch {
      // Missing history is fine.
    }
  }

  function moveMeta(from: string, to: string) {
    if (from === to || !index.notes[from]) return
    index.notes[to] = index.notes[from]
    delete index.notes[from]
  }

  async function broadcast() {
    ctx.emit('notes:updated', await listNotes())
  }

  const ready = (async () => {
    await loadIndex()
    await scanFolders()
  })()

  const service: WorkspaceStorageService = {
    workspaceName: options.name,
    folders: () => folders,
    notes: () => listNotes(),
    async getNotes() {
      await ready
      return listNotes()
    },
    async getNote(id) {
      await ready
      return getNote(id)
    },
    async createNote(input: NewNote, folder = '') {
      await ready
      const target = folder && folders.includes(folder) ? folder : ''
      const directory = target ? await root.getDirectoryHandle(target) : root
      const filename = await uniqueName(directory, noteBase(input.title), target)
      const actualName = await writeText(directory, filename, input.content)
      const id = makeId(target, actualName)
      const timestamp = now()
      index.notes[id] = { createdAt: timestamp, favorite: false }
      await persistIndex()
      const note: WorkspaceNote = Object.freeze({
        id,
        title: titleOf(actualName),
        content: input.content,
        folder: target,
        favorite: false,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      await broadcast()
      return note
    },
    async updateNote(id: string, update: NoteUpdate, options: { history?: boolean } = {}) {
      await ready
      const current = await getNote(id)
      if (!current) return undefined
      const { folder, name } = splitId(id)
      const directory = folder ? await root.getDirectoryHandle(folder) : root
      const nextContent = update.content ?? current.content
      const desired = noteBase(update.title ?? current.title)
      let filename = name
      if (`${desired}.md` !== name) {
        filename = await uniqueName(directory, desired, folder, id)
      }
      if (nextContent !== current.content && options.history !== false) await saveVersion(id, current.content)
      const actualName = await writeText(directory, filename, nextContent)
      const nextId = makeId(folder, actualName)
      if (nextId !== id) {
        if (actualName !== name) {
          try { await directory.removeEntry(name) } catch { /* already gone */ }
        }
        moveMeta(id, nextId)
        await moveVersions(id, nextId)
        const last = lastVersionAt.get(id)
        if (last !== undefined) {
          lastVersionAt.delete(id)
          lastVersionAt.set(nextId, last)
        }
      }
      const timestamp = now()
      index.notes[nextId] = index.notes[nextId] ?? { createdAt: current.createdAt, favorite: current.favorite }
      await persistIndex()
      const note: WorkspaceNote = Object.freeze({
        id: nextId,
        title: titleOf(actualName),
        content: nextContent,
        folder,
        favorite: current.favorite,
        createdAt: index.notes[nextId].createdAt,
        updatedAt: timestamp,
      })
      await broadcast()
      return note
    },
    async deleteNote(id: string) {
      await ready
      const { folder, name } = splitId(id)
      try {
        const directory = folder ? await root.getDirectoryHandle(folder) : root
        await directory.removeEntry(name)
      } catch {
        return false
      }
      delete index.notes[id]
      lastVersionAt.delete(id)
      await persistIndex()
      try {
        const leaf = await root.getDirectoryHandle(leafFolder)
        const history = await leaf.getDirectoryHandle(historyFolder)
        await history.removeEntry(encodeId(id), { recursive: true })
      } catch {
        // No history to remove.
      }
      await broadcast()
      return true
    },
    async createFolder(name) {
      await ready
      const safe = folderName(name)
      await root.getDirectoryHandle(safe, { create: true })
      await scanFolders()
      await broadcast()
      return safe
    },
    async favorite(id, favorite) {
      await ready
      const current = await getNote(id)
      if (!current) return undefined
      index.notes[id] = { createdAt: current.createdAt, favorite }
      await persistIndex()
      await broadcast()
      return Object.freeze({ ...current, favorite })
    },
    async move(id, folder) {
      await ready
      const current = await getNote(id)
      if (!current) return undefined
      const target = folder && folders.includes(folder) ? folder : ''
      if (target === current.folder) return current
      const { name } = splitId(id)
      const fromDirectory = current.folder ? await root.getDirectoryHandle(current.folder) : root
      const toDirectory = target ? await root.getDirectoryHandle(target) : root
      const filename = await uniqueName(toDirectory, noteBase(current.title), target)
      const actualName = await writeText(toDirectory, filename, current.content)
      try { await fromDirectory.removeEntry(name) } catch { /* already gone */ }
      const nextId = makeId(target, actualName)
      moveMeta(id, nextId)
      await persistIndex()
      await moveVersions(id, nextId)
      const last = lastVersionAt.get(id)
      if (last !== undefined) {
        lastVersionAt.delete(id)
        lastVersionAt.set(nextId, last)
      }
      const note: WorkspaceNote = Object.freeze({ ...current, id: nextId, folder: target, title: titleOf(actualName) })
      await broadcast()
      return note
    },
    async copy(id) {
      await ready
      const current = await getNote(id)
      if (!current) return undefined
      return service.createNote(
        { title: `${current.title} 副本`, content: current.content },
        current.folder,
      )
    },
    async merge(sourceId, targetId) {
      await ready
      if (sourceId === targetId) return undefined
      const [source, target] = await Promise.all([getNote(sourceId), getNote(targetId)])
      if (!source || !target) return undefined
      const content = target.content.trimEnd()
        ? `${target.content.trimEnd()}\n\n---\n\n${source.content}`
        : source.content
      await service.updateNote(targetId, { content })
      await service.deleteNote(sourceId)
      return getNote(targetId)
    },
    async history(id) {
      await ready
      const versions: HistoryVersion[] = []
      try {
        const directory = await historyDirectory(id, false)
        const names: string[] = []
        for await (const entry of directory.values()) {
          if (entry.kind === 'file' && isMarkdown(entry.name)) names.push(entry.name)
        }
        names.sort(compareVersionNames)
        for (const name of names.slice(0, maxVersions)) {
          const stamp = parseFloat(name)
          versions.push(Object.freeze({
            id: name,
            savedAt: new Date(Number.isFinite(stamp) ? stamp : Date.now()).toISOString(),
            content: await readText(directory, name),
          }))
        }
      } catch {
        // No history yet.
      }
      return Object.freeze(versions)
    },
    async restore(id, versionId) {
      await ready
      if (!versionId || versionId.includes('/') || versionId.includes('\\')) return undefined
      try {
        const directory = await historyDirectory(id, false)
        const content = await readText(directory, versionId)
        const current = await getNote(id)
        if (!current) return undefined
        await saveVersion(id, current.content, true)
        return service.updateNote(id, { content }, { history: false })
      } catch {
        return undefined
      }
    },
  }

  return ctx.provide('storage', service)
}

export default workspaceStoragePlugin
