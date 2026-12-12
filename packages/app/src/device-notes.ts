import type { LeafContext } from '@leaf-agent/core'
import type { Note, StorageService } from '@leaf-agent/plugin-storage'

const prefix = 'leaf-agent:notes:v1:'

export function deviceNotes(ctx: LeafContext, store: Storage) {
  function read(id: string): Note | undefined {
    const raw = store.getItem(prefix + id)
    if (raw === null) return undefined
    const value = JSON.parse(raw)
    if (!value || value.id !== id || ['title', 'content', 'createdAt', 'updatedAt'].some(key => typeof value[key] !== 'string')) {
      throw new Error('本机笔记格式无效')
    }
    return Object.freeze(value)
  }
  function list(): readonly Note[] {
    const notes: Note[] = []
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i)
      if (!key?.startsWith(prefix)) continue
      const note = read(key.slice(prefix.length))
      if (note) notes.push(note)
    }
    return Object.freeze(notes.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)))
  }
  function notify() { ctx.emit('notes:updated', list()) }
  function write(note: Note) {
    store.setItem(prefix + note.id, JSON.stringify(note))
    notify()
    return Object.freeze(note)
  }
  const service: StorageService = {
    async getNote(id) { return read(id) },
    async getNotes() { return list() },
    async createNote({ title, content }) {
      const id = crypto.randomUUID()
      if (read(id)) throw new Error('笔记 ID 冲突')
      const now = new Date().toISOString()
      return write({ id, title, content, createdAt: now, updatedAt: now })
    },
    async updateNote(id, update) {
      const old = read(id)
      if (!old) return undefined
      return write({ ...old, title: update.title ?? old.title, content: update.content ?? old.content, updatedAt: new Date().toISOString() })
    },
    async deleteNote(id) {
      if (!read(id)) return false
      store.removeItem(prefix + id)
      notify()
      return true
    },
  }
  return ctx.provide('storage', service)
}
