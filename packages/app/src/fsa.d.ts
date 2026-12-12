export {}

declare global {
  interface FileSystemDirectoryHandle {
    values(): AsyncIterableIterator<FileSystemHandle>
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>
    keys(): AsyncIterableIterator<string>
    queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
    requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
  }

  interface Window {
    showDirectoryPicker?(options?: {
      id?: string
      mode?: 'read' | 'readwrite'
      startIn?: string | FileSystemHandle
    }): Promise<FileSystemDirectoryHandle>
  }

  interface StorageManager {
    getDirectory?(): Promise<FileSystemDirectoryHandle>
  }
}
