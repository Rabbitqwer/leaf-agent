/**
 * Minimal ZIP reader for local plugin packages.
 *
 * Supports stored and deflate-compressed entries, rejects ZIP64/encrypted
 * archives, and enforces size limits before inflating anything. Paths are
 * normalized and traversal segments are rejected even though packages are only
 * ever kept in memory.
 */

export interface ZipEntry {
  readonly path: string
  readonly bytes: Uint8Array
}

const maxEntries = 128
const maxEntrySize = 4 * 1024 * 1024
const maxTotalSize = 8 * 1024 * 1024
const maxPathLength = 240
const maxCommentLength = 0xffff

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function decodeName(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

function normalizePath(value: string): string {
  const source = value.replace(/\\/g, '/')
  if (source.startsWith('/') || /^[a-zA-Z]:/.test(source)) throw new Error('插件包中包含绝对路径')
  const parts: string[] = []
  for (const part of source.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') throw new Error('插件包中包含不安全的路径')
    parts.push(part)
  }
  const result = parts.join('/')
  if (!result) throw new Error('插件包中包含空路径')
  if (result.length > maxPathLength) throw new Error('插件包中的文件路径过长')
  return result
}

function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView) {
  const minimum = Math.max(0, bytes.length - 22 - maxCommentLength)
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset
  }
  throw new Error('不是有效的 zip 插件包')
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前环境不支持解压 zip')
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * Build a store-only zip from in-memory files. Used for GitHub source installs
 * so downloaded files go through the same validation and storage path as a
 * local package.
 */
export function writeZip(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  if (!files.size) throw new Error('插件包中没有任何文件')
  if (files.size > maxEntries) throw new Error(`插件包中的文件不能超过 ${maxEntries} 个`)
  const encoder = new TextEncoder()
  const items: { name: Uint8Array; bytes: Uint8Array; crc: number }[] = []
  let totalUncompressed = 0
  for (const [rawPath, bytes] of files) {
    const path = normalizePath(rawPath)
    if (bytes.length > maxEntrySize) throw new Error(`插件包中的文件过大：${path}`)
    totalUncompressed += bytes.length
    if (totalUncompressed > maxTotalSize) throw new Error('插件包解压后过大')
    items.push({ name: encoder.encode(path), bytes, crc: crc32(bytes) })
  }
  const localSize = items.reduce((sum, item) => sum + 30 + item.name.length + item.bytes.length, 0)
  const centralSize = items.reduce((sum, item) => sum + 46 + item.name.length, 0)
  const output = new Uint8Array(localSize + centralSize + 22)
  const view = new DataView(output.buffer)
  let offset = 0
  const locals: number[] = []
  for (const item of items) {
    locals.push(offset)
    view.setUint32(offset, 0x04034b50, true)
    view.setUint16(offset + 4, 20, true)
    view.setUint16(offset + 6, 0x0800, true)
    view.setUint16(offset + 8, 0, true)
    view.setUint16(offset + 10, 0, true)
    view.setUint16(offset + 12, 0, true)
    view.setUint32(offset + 14, item.crc, true)
    view.setUint32(offset + 18, item.bytes.length, true)
    view.setUint32(offset + 22, item.bytes.length, true)
    view.setUint16(offset + 26, item.name.length, true)
    view.setUint16(offset + 28, 0, true)
    offset += 30
    output.set(item.name, offset)
    offset += item.name.length
    output.set(item.bytes, offset)
    offset += item.bytes.length
  }
  const centralOffset = offset
  items.forEach((item, index) => {
    view.setUint32(offset, 0x02014b50, true)
    view.setUint16(offset + 4, 20, true)
    view.setUint16(offset + 6, 20, true)
    view.setUint16(offset + 8, 0x0800, true)
    view.setUint16(offset + 10, 0, true)
    view.setUint16(offset + 12, 0, true)
    view.setUint16(offset + 14, 0, true)
    view.setUint32(offset + 16, item.crc, true)
    view.setUint32(offset + 20, item.bytes.length, true)
    view.setUint32(offset + 24, item.bytes.length, true)
    view.setUint16(offset + 28, item.name.length, true)
    view.setUint16(offset + 30, 0, true)
    view.setUint16(offset + 32, 0, true)
    view.setUint16(offset + 34, 0, true)
    view.setUint16(offset + 36, 0, true)
    view.setUint32(offset + 38, 0, true)
    view.setUint32(offset + 42, locals[index], true)
    offset += 46
    output.set(item.name, offset)
    offset += item.name.length
  })
  view.setUint32(offset, 0x06054b50, true)
  view.setUint16(offset + 4, 0, true)
  view.setUint16(offset + 6, 0, true)
  view.setUint16(offset + 8, items.length, true)
  view.setUint16(offset + 10, items.length, true)
  view.setUint32(offset + 12, offset - centralOffset, true)
  view.setUint32(offset + 16, centralOffset, true)
  view.setUint16(offset + 20, 0, true)
  return output
}

export async function readZip(bytes: Uint8Array): Promise<readonly ZipEntry[]> {  if (bytes.length < 22) throw new Error('不是有效的 zip 插件包')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocd = findEndOfCentralDirectory(bytes, view)
  if (eocd + 22 > bytes.length) throw new Error('zip 结束记录不完整')
  const disk = view.getUint16(eocd + 4, true)
  const centralDisk = view.getUint16(eocd + 6, true)
  const entriesOnDisk = view.getUint16(eocd + 8, true)
  const totalEntries = view.getUint16(eocd + 10, true)
  const centralSize = view.getUint32(eocd + 12, true)
  const centralOffset = view.getUint32(eocd + 16, true)
  if (disk !== 0 || centralDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new Error('不支持分卷 zip 插件包')
  }
  if (totalEntries === 0) throw new Error('插件包是空的')
  if (totalEntries > maxEntries) throw new Error(`插件包中的文件不能超过 ${maxEntries} 个`)
  if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error('不支持 ZIP64 插件包')
  }
  if (centralOffset + centralSize > bytes.length) throw new Error('zip 目录超出文件范围')

  const entries: ZipEntry[] = []
  const seen = new Set<string>()
  let totalUncompressed = 0
  let offset = centralOffset
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('zip 目录损坏')
    }
    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const expectedCrc = view.getUint32(offset + 16, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const uncompressedSize = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    if (flags & 1) throw new Error('不支持加密的 zip 插件包')
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('不支持 ZIP64 插件包')
    }
    if (uncompressedSize > maxEntrySize) throw new Error('插件包中的单个文件过大')
    if (offset + 46 + nameLength > bytes.length) throw new Error('zip 文件项损坏')
    const name = decodeName(bytes.subarray(offset + 46, offset + 46 + nameLength))
    offset += 46 + nameLength + extraLength + commentLength

    if (name.endsWith('/')) continue
    const path = normalizePath(name)
    if (seen.has(path)) throw new Error(`插件包中包含重复文件：${path}`)
    seen.add(path)

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`插件包中的文件损坏：${path}`)
    }
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    if (dataStart + compressedSize > bytes.length) throw new Error(`插件包中的文件超出范围：${path}`)

    const compressed = bytes.subarray(dataStart, dataStart + compressedSize)
    let data: Uint8Array
    if (method === 0) {
      data = compressed.slice()
    } else if (method === 8) {
      try {
        data = await inflateRaw(compressed)
      } catch {
        throw new Error(`无法解压插件包中的文件：${path}`)
      }
    } else {
      throw new Error(`插件包使用了不支持的压缩方式（${method}）：${path}`)
    }
    if (data.length !== uncompressedSize) throw new Error(`插件包中的文件大小不符：${path}`)
    if (crc32(data) !== expectedCrc) throw new Error(`插件包中的文件校验失败：${path}`)
    totalUncompressed += data.length
    if (totalUncompressed > maxTotalSize) throw new Error('插件包解压后过大')
    entries.push({ path, bytes: data })
  }
  if (!entries.length) throw new Error('插件包中没有任何文件')
  return entries
}
