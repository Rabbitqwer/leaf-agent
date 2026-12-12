import {
  WorkspaceUnsupportedError,
  workspaceProvider,
  type WorkspaceStorageKind,
} from './workspace-providers.js'
import type { DirectoryHandleLike } from './workspace-directory.js'
import { isSafFolderRef, restoreSafFolder } from './workspace-saf.js'

export {
  WorkspaceUnsupportedError,
  canPickDirectory,
  canUsePrivateStorage,
  workspaceFolderName,
} from './workspace-providers.js'
export type { WorkspaceStorageKind } from './workspace-providers.js'

export interface WorkspaceRecord {
  readonly id: string
  readonly name: string
  readonly createdAt: string
  readonly storage: WorkspaceStorageKind
  readonly directory: DirectoryHandleLike
}

export type WorkspaceAvailability = 'granted' | 'prompt' | 'denied' | 'unsupported'

const databaseName = 'leaf-agent-workspaces'
const storeName = 'records'
const currentKey = 'leaf-agent:workspace:current'

interface StoredRecord {
  id: string
  name: string
  createdAt: string
  storage?: WorkspaceStorageKind
  directory: DirectoryHandleLike
}

/** IndexedDB keeps the SAF URI but not class methods; rebuild the native handle on load. */
function restoreDirectory(value: DirectoryHandleLike): DirectoryHandleLike {
  return isSafFolderRef(value) ? restoreSafFolder(value) : value
}

function openDatabase(): Promise<IDBDatabase | undefined> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(undefined)
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(databaseName, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName, { keyPath: 'id' })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(undefined)
      request.onblocked = () => resolve(undefined)
    } catch {
      resolve(undefined)
    }
  })
}

function readCurrentId(): string | undefined {
  try {
    return globalThis.localStorage?.getItem(currentKey) ?? undefined
  } catch {
    return undefined
  }
}

function writeCurrentId(id: string | undefined) {
  try {
    if (id) globalThis.localStorage?.setItem(currentKey, id)
    else globalThis.localStorage?.removeItem(currentKey)
  } catch {
    // Private-mode storage can be read-only; the in-memory record still works for this session.
  }
}

export interface CreateWorkspaceOptions {
  /** Required: a workspace never gets an implicit default location. */
  readonly storage: WorkspaceStorageKind
}

export interface WorkspaceHost {
  records(): readonly WorkspaceRecord[]
  current(): WorkspaceRecord | undefined
  permission(record: WorkspaceRecord): Promise<WorkspaceAvailability>
  authorize(record: WorkspaceRecord): Promise<boolean>
  create(name: string, options: CreateWorkspaceOptions): Promise<WorkspaceRecord>
  setCurrent(record: WorkspaceRecord): void
}

export async function createWorkspaceHost(): Promise<WorkspaceHost> {
  const database = await openDatabase()
  let records: WorkspaceRecord[] = []
  let currentId = readCurrentId()

  if (database) {
    records = await new Promise<WorkspaceRecord[]>(resolve => {
      try {
        const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll()
        request.onsuccess = () => {
          const stored = (request.result as StoredRecord[]).filter(item => item?.directory)
          resolve(stored.map(item => ({
            id: item.id,
            name: item.name,
            createdAt: item.createdAt,
            storage: item.storage === 'private' ? 'private' as const : 'folder' as const,
            directory: restoreDirectory(item.directory),
          })))
        }
        request.onerror = () => resolve([])
      } catch {
        resolve([])
      }
    })
  }

  function persist(record: WorkspaceRecord) {
    if (!database) return
    try {
      database.transaction(storeName, 'readwrite').objectStore(storeName).put({
        id: record.id,
        name: record.name,
        createdAt: record.createdAt,
        storage: record.storage,
        directory: record.directory,
      } satisfies StoredRecord)
    } catch {
      // Metadata persistence is best effort; note files are the source of truth.
    }
  }

  async function permission(record: WorkspaceRecord): Promise<WorkspaceAvailability> {
    const query = record.directory.queryPermission
    if (typeof query !== 'function') return 'granted'
    try {
      const state = await query.call(record.directory, { mode: 'readwrite' })
      if (state === 'granted' || state === 'prompt') return state
      return 'denied'
    } catch {
      return 'denied'
    }
  }

  async function authorize(record: WorkspaceRecord): Promise<boolean> {
    const state = await permission(record)
    if (state === 'granted') return true
    if (state !== 'prompt') return false
    const request = record.directory.requestPermission
    if (typeof request !== 'function') return true
    try {
      return await request.call(record.directory, { mode: 'readwrite' }) === 'granted'
    } catch {
      return false
    }
  }

  function setCurrent(record: WorkspaceRecord) {
    currentId = record.id
    writeCurrentId(record.id)
  }

  return {
    records: () => [...records],
    current: () => records.find(record => record.id === currentId),
    permission,
    authorize,
    setCurrent,
    async create(name, options) {
      const trimmed = name.trim()
      if (!trimmed) throw new Error('请先填写工作区名称')
      if (trimmed.length > 48) throw new Error('工作区名称不能超过 48 个字符')
      const provider = workspaceProvider(options.storage)
      if (!provider) throw new Error('请选择存储方式')
      if (!provider.available()) throw new WorkspaceUnsupportedError('当前环境无法使用这种存储方式')
      let directory: DirectoryHandleLike
      try {
        directory = await provider.create(trimmed)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw new Error('已取消文件夹选择')
        throw error
      }
      const record: WorkspaceRecord = {
        id: crypto.randomUUID(),
        name: trimmed,
        createdAt: new Date().toISOString(),
        storage: provider.id,
        directory,
      }
      records = [...records, record]
      persist(record)
      setCurrent(record)
      return record
    },
  }
}
