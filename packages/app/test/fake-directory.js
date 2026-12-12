let clock = 1_700_000_000_000

export function createMemoryDirectory(name = 'workspace') {
  const entries = new Map()

  const directory = {
    kind: 'directory',
    name,
    entries,
    async getDirectoryHandle(child, options = {}) {
      const existing = entries.get(child)
      if (existing) {
        if (existing.kind !== 'directory') throw new Error(`${child} is a file`)
        return existing
      }
      if (!options.create) throw Object.assign(new Error(`${child} not found`), { name: 'NotFoundError' })
      const created = createMemoryDirectory(child)
      entries.set(child, created)
      return created
    },
    async getFileHandle(child, options = {}) {
      const existing = entries.get(child)
      if (existing) {
        if (existing.kind !== 'file') throw new Error(`${child} is a directory`)
        return existing
      }
      if (!options.create) throw Object.assign(new Error(`${child} not found`), { name: 'NotFoundError' })
      const file = createMemoryFile(child)
      entries.set(child, file)
      return file
    },
    async removeEntry(child, options = {}) {
      const existing = entries.get(child)
      if (!existing) throw Object.assign(new Error(`${child} not found`), { name: 'NotFoundError' })
      if (existing.kind === 'directory' && !options.recursive && existing.entries.size) {
        throw new Error(`${child} is not empty`)
      }
      entries.delete(child)
    },
    async *values() {
      for (const entry of entries.values()) yield entry
    },
  }
  return directory
}

export function createMemoryFile(name) {
  let content = ''
  let lastModified = ++clock
  return {
    kind: 'file',
    name,
    async getFile() {
      return { text: async () => content, lastModified }
    },
    async createWritable() {
      return {
        async write(value) { content = String(value); lastModified = ++clock },
        async close() {},
      }
    },
  }
}
