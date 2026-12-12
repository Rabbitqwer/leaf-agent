import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

interface StyledLine {
  text: string
  font: string
  size: number
  height: number
  gap: number
  color: string
}

const ink = '#262d34'
const faint = '#6d7a72'
const paper = '#fffdf8'
const rule = '#ded8cb'
const family = '"Manrope", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
const mono = '"DM Mono", "SFMono-Regular", Consolas, "Noto Sans Mono CJK SC", monospace'

function stripInline(text: string) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_all, alt: string) => alt ? `[图片：${alt}]` : '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .trimEnd()
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export type ExportResult = 'downloaded' | 'shared' | 'cancelled'

function blobBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]+;base64,/, ''))
    reader.onerror = () => reject(reader.error ?? new Error('读取导出文件失败'))
    reader.readAsDataURL(blob)
  })
}

/** Android WebView ignores anchor downloads, so native builds hand the file to the system share sheet. */
async function save(blob: Blob, filename: string): Promise<ExportResult> {
  if (!Capacitor.isNativePlatform()) {
    download(blob, filename)
    return 'downloaded'
  }
  const written = await Filesystem.writeFile({
    path: filename,
    data: await blobBase64(blob),
    directory: Directory.Cache,
    recursive: true,
  })
  try {
    await Share.share({ title: filename, files: [written.uri], dialogTitle: '保存或分享' })
    return 'shared'
  } catch (error) {
    if (error instanceof Error && /cancel/i.test(error.message)) return 'cancelled'
    throw error
  }
}

export function safeExportName(title: string) {
  const value = title.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').slice(0, 80)
  return value || '无标题'
}

function measureContext() {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前环境不支持导出图片')
  return context
}

function wrapText(context: CanvasRenderingContext2D, text: string, style: { font: string; size: number; height: number; gap: number; color: string }, maxWidth: number): StyledLine[] {
  context.font = style.font
  const result: StyledLine[] = []
  let current = ''
  for (const char of text) {
    const next = current + char
    if (current && context.measureText(next).width > maxWidth) {
      result.push({ ...style, text: current })
      current = char.trimStart()
    } else {
      current = next
    }
  }
  if (current) result.push({ ...style, text: current })
  return result
}

function layoutNote(title: string, content: string, maxWidth: number): StyledLine[] {
  const context = measureContext()
  const lines: StyledLine[] = []
  const titleStyle = { font: `700 54px ${family}`, size: 54, height: 72, gap: 28, color: ink }
  lines.push(...wrapText(context, title.trim() || '无标题', titleStyle, maxWidth))

  let inCode = false
  for (const raw of content.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\t/g, '  ')
    if (/^```/.test(line.trim())) { inCode = !inCode; continue }
    if (!line.trim()) {
      lines.push({ text: '', font: `400 24px ${family}`, size: 24, height: 24, gap: 0, color: ink })
      continue
    }
    if (inCode) {
      lines.push(...wrapText(context, line, { font: `400 26px ${mono}`, size: 26, height: 38, gap: 2, color: '#3d5048' }, maxWidth))
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      const size = level <= 2 ? 42 : level === 3 ? 36 : 31
      const style = {
        font: `700 ${size}px ${family}`,
        size,
        height: Math.round(size * 1.4),
        gap: level <= 2 ? 22 : 14,
        color: ink,
      }
      lines.push(...wrapText(context, stripInline(heading[2]), style, maxWidth))
      continue
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      lines.push({ text: '', font: `400 4px ${family}`, size: 4, height: 18, gap: 8, color: rule })
      continue
    }
    const quote = /^\s*>\s?(.*)$/.exec(line)
    if (quote) {
      lines.push(...wrapText(context, `│ ${stripInline(quote[1])}`, { font: `400 29px ${family}`, size: 29, height: 44, gap: 2, color: faint }, maxWidth))
      continue
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line)
    if (bullet) {
      const indent = Math.min(bullet[1].length, 8) * 8
      const prefix = indent ? `${' '.repeat(0)}◦ ` : '• '
      lines.push(...wrapText(context, prefix + stripInline(bullet[2]), { font: `400 30px ${family}`, size: 30, height: 46, gap: 0, color: ink }, maxWidth - indent))
      continue
    }
    const ordered = /^(\s*)(\d+[.)])\s+(.*)$/.exec(line)
    if (ordered) {
      lines.push(...wrapText(context, `${ordered[2]} ${stripInline(ordered[3])}`, { font: `400 30px ${family}`, size: 30, height: 46, gap: 0, color: ink }, maxWidth))
      continue
    }
    lines.push(...wrapText(context, stripInline(line), { font: `400 30px ${family}`, size: 30, height: 48, gap: 8, color: ink }, maxWidth))
  }
  return lines
}

interface Layout {
  lines: StyledLine[]
  width: number
  padding: number
  contentWidth: number
}

function createLayout(title: string, content: string, width = 1240, padding = 96): Layout {
  return { lines: layoutNote(title, content, width - padding * 2), width, padding, contentWidth: width - padding * 2 }
}

function paintLine(context: CanvasRenderingContext2D, line: StyledLine, x: number, y: number) {
  if (!line.text) {
    if (line.color === rule) {
      context.fillStyle = rule
      context.fillRect(x, y + line.height / 2, Math.min(context.canvas.width, 700), 2)
    }
    return
  }
  context.font = line.font
  context.fillStyle = line.color
  context.textBaseline = 'alphabetic'
  context.fillText(line.text, x, y + line.size)
}

function paintLines(context: CanvasRenderingContext2D, layout: Layout, lines: StyledLine[], top: number, bottom: number) {
  let y = top
  context.save()
  context.beginPath()
  context.rect(0, 0, context.canvas.width, bottom)
  context.clip()
  for (const line of lines) {
    const next = y + line.gap + line.height
    if (next > bottom) break
    y += line.gap
    paintLine(context, line, layout.padding, y)
    y += line.height
  }
  context.restore()
  return y
}

function newCanvas(width: number, height: number, scale: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前环境不支持导出图片')
  context.scale(scale, scale)
  context.fillStyle = paper
  context.fillRect(0, 0, width, height)
  return { canvas, context }
}

function renderLongImage(layout: Layout, scale = 2) {
  const height = layout.padding * 2 + layout.lines.reduce((sum, line) => sum + line.gap + line.height, 0)
  const { canvas, context } = newCanvas(layout.width, height, scale)
  paintLines(context, layout, layout.lines, layout.padding, height)
  return canvas
}

function renderPages(layout: Layout, scale = 2) {
  const pageWidth = layout.width
  const pageHeight = Math.round(pageWidth * Math.SQRT2)
  const pages: HTMLCanvasElement[] = []
  let index = 0
  while (index < layout.lines.length) {
    const { canvas, context } = newCanvas(pageWidth, pageHeight, scale)
    let y = layout.padding
    const bottom = pageHeight - layout.padding
    while (index < layout.lines.length) {
      const line = layout.lines[index]
      if (y + line.gap + line.height > bottom) break
      y += line.gap
      paintLine(context, line, layout.padding, y)
      y += line.height
      index++
    }
    pages.push(canvas)
    if (y === layout.padding) break
  }
  if (!pages.length) pages.push(renderPageOnly(layout, pageWidth, pageHeight, scale))
  return { pages, pageWidth, pageHeight }
}

function renderPageOnly(layout: Layout, width: number, height: number, scale: number) {
  const { canvas } = newCanvas(width, height, scale)
  return canvas
}

function canvasPng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('生成图片失败')), 'image/png')
  })
}

function canvasJpeg(canvas: HTMLCanvasElement) {
  const data = canvas.toDataURL('image/jpeg', 0.92)
  const binary = atob(data.slice(data.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export async function exportPng(title: string, content: string): Promise<ExportResult> {
  const canvas = renderLongImage(createLayout(title, content))
  return save(await canvasPng(canvas), `${safeExportName(title)}.png`)
}

interface PdfImage {
  bytes: Uint8Array
  width: number
  height: number
}

function pdfDocument(images: PdfImage[]) {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  let length = 0
  const offsets: number[] = []
  const push = (value: string | Uint8Array) => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value
    chunks.push(bytes)
    length += bytes.length
  }
  push('%PDF-1.7\n')
  const object = (id: number, header: string, stream?: Uint8Array) => {
    offsets[id] = length
    push(`${id} 0 obj\n${header}\n`)
    if (stream) {
      push('stream\n')
      push(stream)
      push('\nendstream\n')
    }
    push('endobj\n')
  }

  const pageWidth = 595.28
  const pageHeight = 841.89
  const count = images.length
  const objects = 2 + count * 3
  const kids: string[] = []
  images.forEach((image, index) => {
    const pageId = 3 + index * 3
    const imageId = pageId + 1
    const contentId = pageId + 2
    kids.push(`${pageId} 0 R`)
    object(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`)
    object(imageId, `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>`, image.bytes)
    const stream = encoder.encode(`q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q`)
    object(contentId, `<< /Length ${stream.length} >>`, stream)
  })
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${count} >>`)

  const xrefOffset = length
  let xref = `xref\n0 ${objects + 1}\n0000000000 65535 f \n`
  for (let id = 1; id <= objects; id++) {
    xref += `${String(offsets[id] ?? 0).padStart(10, '0')} 00000 n \n`
  }
  xref += `trailer\n<< /Size ${objects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  push(xref)

  const output = new Uint8Array(length)
  let cursor = 0
  for (const chunk of chunks) {
    output.set(chunk, cursor)
    cursor += chunk.length
  }
  return output
}

export async function exportPdf(title: string, content: string): Promise<ExportResult> {
  const layout = createLayout(title, content)
  const { pages } = renderPages(layout)
  const images = pages.map(page => ({ bytes: canvasJpeg(page), width: page.width, height: page.height }))
  const bytes = pdfDocument(images)
  return save(new Blob([bytes], { type: 'application/pdf' }), `${safeExportName(title)}.pdf`)
}

export function exportMarkdown(title: string, content: string): Promise<ExportResult> {
  return save(new Blob([content], { type: 'text/markdown;charset=utf-8' }), `${safeExportName(title)}.md`)
}

export async function shareNote(title: string, content: string): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  if (Capacitor.isNativePlatform()) {
    try {
      await Share.share({ title, text: content, dialogTitle: '分享笔记' })
      return 'shared'
    } catch (error) {
      return error instanceof Error && /cancel/i.test(error.message) ? 'cancelled' : 'failed'
    }
  }
  if (navigator.share) {
    try {
      await navigator.share({ title, text: content })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
    }
  }
  try {
    await navigator.clipboard.writeText(content)
    return 'copied'
  } catch {
    return 'failed'
  }
}
