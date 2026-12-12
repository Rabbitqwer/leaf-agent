export interface DirectoryEntryLike {
  readonly name: string
  readonly kind: 'file' | 'directory'
}

export interface FileLike {
  text(): Promise<string>
  readonly lastModified: number
}

export interface WritableLike {
  write(data: string): Promise<void>
  close(): Promise<void>
}

export interface FileHandleLike extends DirectoryEntryLike {
  readonly kind: 'file'
  getFile(): Promise<FileLike>
  createWritable(): Promise<WritableLike>
}

export interface DirectoryHandleLike extends DirectoryEntryLike {
  readonly kind: 'directory'
  values(): AsyncIterableIterator<DirectoryEntryLike>
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>
  queryPermission?(options?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
  requestPermission?(options?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
}

/** The browser handle is structurally compatible; the DOM typings omit its async iterators. */
export function asDirectoryHandle(handle: FileSystemDirectoryHandle): DirectoryHandleLike {
  return handle as unknown as DirectoryHandleLike
}
