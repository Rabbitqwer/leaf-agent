import type { Context } from 'cordis'
import type { Note, StorageService } from './index.js'

type Rows = readonly Record<string, unknown>[]

export interface SqliteDatabase {
  /** Execute SQL as supplied, without starting an implicit transaction in the adapter. */
  execute(sql: string): Promise<unknown>
  query(sql: string, values?: string[]): Promise<Rows | { readonly values?: Rows }>
  /** Execute within the current SQL transaction when one is active. */
  run(sql: string, values?: string[]): Promise<unknown>
}

export interface SqliteStorageOptions {
  readonly database: SqliteDatabase
  readonly createId?: () => string
  readonly now?: () => string
}

const columns = 'id, title, content, created_at AS createdAt, updated_at AS updatedAt'

function toNote({ id, title, content, createdAt, updatedAt }: Record<string, unknown>): Note {
  if (typeof id !== 'string' || typeof title !== 'string' || typeof content !== 'string' ||
    typeof createdAt !== 'string' || typeof updatedAt !== 'string') {
    throw new Error('Invalid SQLite note row')
  }
  return Object.freeze({ id, title, content, createdAt, updatedAt })
}

export async function sqliteStoragePlugin(ctx: Context, options: SqliteStorageOptions) {
  const { database } = options
  const createId = options.createId ?? (() => globalThis.crypto.randomUUID())
  const now = options.now ?? (() => new Date().toISOString())

  await database.execute(`CREATE TABLE IF NOT EXISTS leaf_notes (
    insertion_order INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`)

  // A transaction spans several asynchronous driver calls. Keep all service calls
  // in the same queue so reads can't see uncommitted changes on this connection.
  let queue = Promise.resolve()
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  async function query(sql: string, values?: string[]): Promise<Rows> {
    const result = await database.query(sql, values)
    return Array.isArray(result) ? result : (result as { values?: Rows }).values ?? []
  }

  async function list(): Promise<readonly Note[]> {
    const rows = await query(`SELECT ${columns} FROM leaf_notes ORDER BY insertion_order`)
    return Object.freeze(rows.map(toNote))
  }

  async function find(id: string): Promise<Note | undefined> {
    const [row] = await query(`SELECT ${columns} FROM leaf_notes WHERE id = ?`, [id])
    return row && toNote(row)
  }

  function write<T extends Note | boolean | undefined>(operation: () => Promise<T>): Promise<T> {
    return serialize(async () => {
      await database.execute('BEGIN IMMEDIATE')
      let result: T
      let snapshot: readonly Note[] | undefined
      try {
        result = await operation()
        // Read under the same transaction so a snapshot failure can roll back the mutation.
        if (result) snapshot = await list()
        await database.execute('COMMIT')
      } catch (error) {
        try {
          await database.execute('ROLLBACK')
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], 'SQLite write and rollback failed')
        }
        throw error
      }
      if (snapshot) ctx.emit('notes:updated', snapshot)
      return result
    })
  }

  const service: StorageService = {
    getNotes: () => serialize(list),
    getNote: id => serialize(() => find(id)),
    createNote({ title, content }) {
      return write(async () => {
        const timestamp = now()
        const id = createId()
        if (await find(id)) throw new Error(`Duplicate note id: ${id}`)
        await database.run('INSERT INTO leaf_notes (id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          [id, title, content, timestamp, timestamp])
        return Object.freeze({ id, title, content, createdAt: timestamp, updatedAt: timestamp })
      })
    },
    updateNote(id, update) {
      const { title, content } = update
      return write(async () => {
        const existing = await find(id)
        if (!existing) return undefined
        const note = Object.freeze({
          ...existing, title: title ?? existing.title, content: content ?? existing.content, updatedAt: now(),
        })
        await database.run('UPDATE leaf_notes SET title = ?, content = ?, updated_at = ? WHERE id = ?',
          [note.title, note.content, note.updatedAt, id])
        return note
      })
    },
    deleteNote(id) {
      return write(async () => {
        if (!await find(id)) return false
        await database.run('DELETE FROM leaf_notes WHERE id = ?', [id])
        return true
      })
    },
  }
  return ctx.provide('storage', service)
}
