import type { Context } from 'cordis'

export interface Note {
  readonly id: string
  readonly title: string
  readonly content: string
  readonly createdAt: string
  readonly updatedAt: string
}

export type NewNote = Pick<Note, 'title' | 'content'>
export type NoteUpdate = Partial<Pick<Note, 'title' | 'content'>>

export interface StorageService {
  getNotes(): Promise<readonly Note[]>
  getNote(id: string): Promise<Note | undefined>
  createNote(input: NewNote): Promise<Note>
  updateNote(id: string, update: NoteUpdate): Promise<Note | undefined>
  deleteNote(id: string): Promise<boolean>
}

declare module 'cordis' {
  interface Context {
    storage: StorageService
  }
}

declare module 'cordis' {
  interface Events {
    'notes:updated': (notes: readonly Note[]) => void
  }
}

export interface StorageOptions {
  readonly initialNotes?: readonly Note[]
  readonly createId?: () => string
  readonly now?: () => string
}

function cloneNote(note: Note): Note {
  return Object.freeze({ ...note })
}

export function storagePlugin(ctx: Context, options: StorageOptions = {}) {
  const notes = new Map<string, Note>()
  for (const note of options.initialNotes ?? []) {
    if (notes.has(note.id)) throw new Error(`Duplicate note id: ${note.id}`)
    notes.set(note.id, cloneNote(note))
  }
  const createId = options.createId ?? (() => globalThis.crypto.randomUUID())
  const now = options.now ?? (() => new Date().toISOString())
  const service: StorageService = {
    async getNotes() {
      return Object.freeze([...notes.values()].map(cloneNote))
    },
    async getNote(id) {
      const note = notes.get(id)
      return note && cloneNote(note)
    },
    async createNote(input) {
      const timestamp = now()
      const id = createId()
      if (notes.has(id)) throw new Error(`Duplicate note id: ${id}`)
      const note = cloneNote({ id, title: input.title, content: input.content, createdAt: timestamp, updatedAt: timestamp })
      notes.set(id, note)
      ctx.emit('notes:updated', await service.getNotes())
      return cloneNote(note)
    },
    async updateNote(id, update) {
      const existing = notes.get(id)
      if (!existing) return undefined
      const note = cloneNote({ ...existing, ...update, updatedAt: now() })
      notes.set(id, note)
      ctx.emit('notes:updated', await service.getNotes())
      return cloneNote(note)
    },
    async deleteNote(id) {
      const deleted = notes.delete(id)
      if (deleted) ctx.emit('notes:updated', await service.getNotes())
      return deleted
    },
  }
  return ctx.provide('storage', service)
}

export { observeNotes, type NotesObservation } from './observe-notes.js'
export { sqliteStoragePlugin, type SqliteDatabase, type SqliteStorageOptions } from './sqlite.js'
export default storagePlugin
