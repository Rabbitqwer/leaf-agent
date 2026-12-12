import { asDirectoryHandle, type DirectoryHandleLike } from './workspace-directory.js'
import {
  canUseSafFolder, isSafCancellation, pickSafFolder,
} from './workspace-saf.js'

export type WorkspaceStorageKind = 'folder' | 'private'

export class WorkspaceUnsupportedError extends Error {
  constructor(message = '当前环境不支持文件夹选择器') {
    super(message)
    this.name = 'WorkspaceUnsupportedError'
  }
}

export function workspaceFolderName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 60)
  return cleaned || 'Leaf Workspace'
}

export function canPickDirectory() {
  return typeof window.showDirectoryPicker === 'function' || canUseSafFolder()
}

export function canUsePrivateStorage() {
  return typeof navigator.storage?.getDirectory === 'function'
}

/**
 * A storage provider is a small plugin: it owns where a workspace lives and
 * how its folder is created. Adding a new storage backend means adding one entry.
 */
export interface WorkspaceProvider {
  readonly id: WorkspaceStorageKind
  readonly label: string
  readonly description: string
  available(): boolean
  create(name: string): Promise<DirectoryHandleLike>
}

async function pickDirectory(): Promise<DirectoryHandleLike> {
  const picker = window.showDirectoryPicker
  if (typeof picker !== 'function') throw new WorkspaceUnsupportedError()
  const handle = await picker.call(window, { id: 'leaf-agent-workspace', mode: 'readwrite' })
  return asDirectoryHandle(handle)
}

async function privateDirectory(name: string): Promise<DirectoryHandleLike> {
  const storage = navigator.storage
  if (typeof storage?.getDirectory !== 'function') {
    throw new WorkspaceUnsupportedError('当前环境不支持应用存储')
  }
  const root = await storage.getDirectory()
  const app = await root.getDirectoryHandle('leaf-agent', { create: true })
  return asDirectoryHandle(await app.getDirectoryHandle(workspaceFolderName(name), { create: true }))
}

export const workspaceProviders: readonly WorkspaceProvider[] = Object.freeze([
  {
    id: 'folder',
    label: '设备存储',
    description: '在你选择的文件夹中保存 Markdown 笔记，其他应用也能访问这些文件。',
    available: canPickDirectory,
    async create(name) {
      let parent: DirectoryHandleLike
      try {
        parent = canUseSafFolder() ? await pickSafFolder() : await pickDirectory()
      } catch (error) {
        if (isSafCancellation(error)) throw new DOMException('Folder selection cancelled', 'AbortError')
        throw error
      }
      return parent.getDirectoryHandle(workspaceFolderName(name), { create: true })
    },
  },
  {
    id: 'private',
    label: '应用存储',
    description: '笔记保存在应用内部，其他应用无法访问；卸载应用后数据会被删除。',
    available: canUsePrivateStorage,
    async create(name) {
      return privateDirectory(name)
    },
  },
])

export function workspaceProvider(id: WorkspaceStorageKind) {
  return workspaceProviders.find(provider => provider.id === id)
}
