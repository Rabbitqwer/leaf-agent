import { Capacitor, registerPlugin } from '@capacitor/core'
import type {
  DirectoryEntryLike,
  DirectoryHandleLike,
  FileHandleLike,
  FileLike,
  WritableLike,
} from './workspace-directory.js'

export interface SafEntry {
  readonly uri: string
  readonly name: string
  readonly kind: 'file' | 'directory'
}

export interface SafBridge {
  pick(): Promise<{ uri: string; name: string }>
  check(options: { uri: string }): Promise<{ status: 'granted' | 'denied' }>
  list(options: { uri: string }): Promise<{ entries: SafEntry[] }>
  child(options: {
    parentUri: string
    name: string
    kind: 'file' | 'directory'
    create: boolean
  }): Promise<{ entry: SafEntry }>
  read(options: { uri: string }): Promise<{ text: string; lastModified: number }>
  write(options: { uri: string; text: string }): Promise<void>
  remove(options: { parentUri: string; name: string; recursive: boolean }): Promise<void>
}

const defaultBridge = registerPlugin<SafBridge>('SafFolder')
// Keep the bridge out of enumerable fields: IndexedDB must be able to clone a
// directory handle without trying to serialize the Capacitor proxy.
const bridges = new WeakMap<object, SafBridge>()

/** Native SAF folders are only used inside the Android shell; browsers keep File System Access. */
export function canUseSafFolder(): boolean {
  try {
    return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('SafFolder')
  } catch {
    return false
  }
}

export interface SafFolderRef {
  readonly kind: 'directory'
  readonly name: string
  readonly native: { readonly type: 'saf'; readonly uri: string }
}

export function isSafFolderRef(value: unknown): value is SafFolderRef {
  const item = value as { kind?: unknown; name?: unknown; native?: { type?: unknown; uri?: unknown } } | null
  return Boolean(item && item.kind === 'directory' && typeof item.name === 'string'
    && item.native && item.native.type === 'saf' && typeof item.native.uri === 'string')
}

export function restoreSafFolder(value: SafFolderRef): SafDirectoryHandle {
  return new SafDirectoryHandle(value.name, value.native.uri)
}

class SafFileHandle implements FileHandleLike {
  readonly kind = 'file' as const
  constructor(
    readonly name: string,
    readonly uri: string,
    api: SafBridge = defaultBridge,
  ) {
    bridges.set(this, api)
  }

  private get api(): SafBridge { return bridges.get(this) ?? defaultBridge }

  async getFile(): Promise<FileLike> {
    const { text, lastModified } = await this.api.read({ uri: this.uri })
    return { text: async () => text, lastModified }
  }

  async createWritable(): Promise<WritableLike> {
    let content = ''
    return {
      write: async data => { content += data },
      close: async () => { await this.api.write({ uri: this.uri, text: content }) },
    }
  }
}

export class SafDirectoryHandle implements DirectoryHandleLike {
  readonly kind = 'directory' as const
  readonly native: { readonly type: 'saf'; readonly uri: string }
  constructor(
    readonly name: string,
    readonly uri: string,
    api: SafBridge = defaultBridge,
  ) {
    bridges.set(this, api)
    this.native = { type: 'saf', uri }
  }

  private get api(): SafBridge { return bridges.get(this) ?? defaultBridge }

  async *values(): AsyncIterableIterator<DirectoryEntryLike> {
    const { entries } = await this.api.list({ uri: this.uri })
    for (const item of entries) {
      yield item.kind === 'directory'
        ? new SafDirectoryHandle(item.name, item.uri, this.api)
        : new SafFileHandle(item.name, item.uri, this.api)
    }
  }

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}): Promise<DirectoryHandleLike> {
    const { entry } = await this.api.child({
      parentUri: this.uri,
      name,
      kind: 'directory',
      create: options.create === true,
    })
    return new SafDirectoryHandle(entry.name, entry.uri, this.api)
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}): Promise<FileHandleLike> {
    const { entry } = await this.api.child({
      parentUri: this.uri,
      name,
      kind: 'file',
      create: options.create === true,
    })
    return new SafFileHandle(entry.name, entry.uri, this.api)
  }

  async removeEntry(name: string, options: { recursive?: boolean } = {}): Promise<void> {
    await this.api.remove({ parentUri: this.uri, name, recursive: options.recursive === true })
  }

  async queryPermission(): Promise<PermissionState> {
    try {
      return (await this.api.check({ uri: this.uri })).status
    } catch {
      return 'denied'
    }
  }

  async requestPermission(): Promise<PermissionState> {
    // The persisted tree grant cannot be re-prompted outside the picker.
    return this.queryPermission()
  }
}

export async function pickSafFolder(api: SafBridge = defaultBridge): Promise<SafDirectoryHandle> {
  const { uri, name } = await api.pick()
  return new SafDirectoryHandle(name, uri, api)
}

export function isSafCancellation(error: unknown): boolean {
  const value = error as { code?: unknown; message?: unknown } | null
  return Boolean(value && (value.code === 'CANCELLED' || /cancel/i.test(String(value.message ?? ''))))
}
