/**
 * Pure text transforms behind the editor's bottom toolbar. Every function
 * returns the next Markdown source plus the caret/selection to restore after
 * the textarea re-renders; nothing here touches the DOM.
 */

export type TextChange = { text: string; start: number; end: number }

export type TextStyleKind = 'color' | 'highlight'
export type TextAlign = 'left' | 'center' | 'right'

/** The blank-line separated block that contains the caret or selection. */
export function paragraphRange(text: string, start: number, end: number): { start: number; end: number } {
  let from = Math.max(0, Math.min(text.length, Math.min(start, end)))
  let to = Math.max(from, Math.min(text.length, Math.max(start, end)))
  // A caret sitting inside the blank separator belongs to the following block.
  while (from > 0 && from < text.length && text[from - 1] === '\n' && text[from] === '\n') from++
  to = Math.max(from, to)
  let begin = 0
  for (let i = from; i > 0; i--) {
    if (text[i - 1] === '\n' && (i < 2 || text[i - 2] === '\n')) { begin = i; break }
  }
  let finish = text.length
  for (let i = to; i < text.length; i++) {
    if (text[i] === '\n' && (i + 1 >= text.length || text[i + 1] === '\n')) { finish = i; break }
  }
  while (begin < finish && text[begin] === '\n') begin++
  if (begin > finish) begin = finish
  return { start: begin, end: finish }
}

export function insertText(text: string, start: number, end: number, insert: string): TextChange {
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)))
  const to = Math.max(from, Math.min(text.length, Math.max(start, end)))
  return { text: text.slice(0, from) + insert + text.slice(to), start: from + insert.length, end: from + insert.length }
}

/** Insert a block (image, drawing) surrounded by blank lines on its own paragraph. */
export function insertBlock(text: string, start: number, end: number, block: string): TextChange {
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)))
  const to = Math.max(from, Math.min(text.length, Math.max(start, end)))
  const before = text.slice(0, from)
  const after = text.slice(to)
  const lead = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const trail = !after ? '' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  const insert = lead + block + trail
  return { text: before + insert + after, start: from + insert.length, end: from + insert.length }
}

type TagRange = { openStart: number; contentStart: number; contentEnd: number; closeEnd: number }

/**
 * Ranges for one element name, shallowest to deepest. `accept` lets span
 * callers distinguish alignment wrappers from color wrappers; every accepted
 * open tag is balanced by its matching close tag.
 */
function findTagRanges(text: string, name: string, accept: (openTag: string) => boolean = () => true): TagRange[] {
  const token = new RegExp(`<\\/?${name}\\b[^>]*>`, 'gi')
  const stack: { openStart: number; contentStart: number; keep: boolean }[] = []
  const ranges: TagRange[] = []
  let match: RegExpExecArray | null
  while ((match = token.exec(text))) {
    if (match[0][1] === '/') {
      const open = stack.pop()
      if (open?.keep) ranges.push({
        openStart: open.openStart,
        contentStart: open.contentStart,
        contentEnd: match.index,
        closeEnd: match.index + match[0].length,
      })
    } else {
      stack.push({ openStart: match.index, contentStart: match.index + match[0].length, keep: accept(match[0]) })
    }
  }
  return ranges
}

function enclosingRange(ranges: TagRange[], start: number, end: number) {
  let best: TagRange | null = null
  for (const range of ranges) {
    if (range.openStart > start || range.closeEnd < end) continue
    if (!best || range.openStart > best.openStart) best = range
  }
  return best
}

/** The line (between newlines) containing the selection. */
function lineRange(text: string, start: number, end: number) {
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)))
  const to = Math.max(from, Math.min(text.length, Math.max(start, end)))
  const begin = text.lastIndexOf('\n', Math.max(0, from - 1)) + 1
  const newline = text.indexOf('\n', to)
  return { start: begin, end: newline < 0 ? text.length : newline }
}

const BLOCK_ELEMENT_TAGS = ['h1', 'h2', 'h3', 'blockquote'] as const
const BLOCK_OPEN = /<(?:h[1-3]|ul|ol|li|blockquote|img|audio|input|button)\b|display\s*:\s*block/i
const ATOMIC = /<img\b[^>]*>|<input\b[^>]*>|<audio\b[^>]*>[\s\S]*?<\/audio>|<button\b[^>]*>[\s\S]*?<\/button>/gi

/** Text around the caret on the current line, never wrapping images, audio or checkboxes. */
function textSegment(text: string, start: number, end: number) {
  const line = lineRange(text, start, end)
  const from = Math.min(start, end)
  const to = Math.max(start, end)
  let begin = line.start
  let finish = line.end
  ATOMIC.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = ATOMIC.exec(text))) {
    const atomStart = match.index
    const atomEnd = match.index + match[0].length
    if (atomEnd <= from) begin = Math.max(begin, atomEnd)
    else if (atomStart >= to) finish = Math.min(finish, atomStart)
    else if (atomStart < from && atomEnd > to) return { start: from, end: from }
  }
  const raw = text.slice(begin, finish)
  const lead = raw.length - raw.trimStart().length
  const trail = raw.length - raw.trimEnd().length
  return { start: begin + lead, end: finish - trail }
}

/** Whole blank-line paragraph, unless it already contains block elements. */
function textualRange(text: string, start: number, end: number) {
  const paragraph = paragraphRange(text, start, end)
  return BLOCK_OPEN.test(text.slice(paragraph.start, paragraph.end))
    ? lineRange(text, start, end)
    : paragraph
}

/**
 * Blocks never wrap each other: a caret inside a list or heading edits that
 * element, otherwise the paragraph (or current line when it contains blocks)
 * is styled.
 */
function blockTarget(text: string, start: number, end: number) {
  const from = Math.min(start, end)
  const to = Math.max(start, end)
  const lists = [...findTagRanges(text, 'ul'), ...findTagRanges(text, 'ol')]
  const list = enclosingRange(lists, from, to)
  if (list) return { start: list.openStart, end: list.closeEnd }
  const blocks: TagRange[] = []
  for (const name of BLOCK_ELEMENT_TAGS) blocks.push(...findTagRanges(text, name))
  blocks.push(...findTagRanges(text, 'span', open => /display\s*:\s*block/i.test(open)))
  const block = enclosingRange(blocks, from, to)
  if (block) return { start: block.openStart, end: block.closeEnd }
  return textualRange(text, from, to)
}

const INLINE_TAGS = new Set(['strong', 'b', 'em', 'i', 'del', 's', 'code'])

/** Where inline formatting should land: the selection, or the text inside the current block or line. */
function contentRange(text: string, start: number, end: number) {
  if (start !== end) {
    let from = Math.min(start, end)
    let to = Math.max(start, end)
    // Selections often include the newlines around a paragraph; wrapping those
    // in an inline tag breaks the preview's block structure, so trim them.
    while (from < to && /\s/.test(text[from])) from++
    while (to > from && /\s/.test(text[to - 1])) to--
    return { start: from, end: to, insideBlock: false }
  }
  const blocks: TagRange[] = []
  for (const name of ['h1', 'h2', 'h3', 'blockquote', 'li']) blocks.push(...findTagRanges(text, name))
  blocks.push(...findTagRanges(text, 'span', open => /display\s*:\s*block/i.test(open)))
  const hit = enclosingRange(blocks.filter(range => range.contentStart <= start && start <= range.contentEnd), start, start)
  if (hit) return { start: hit.contentStart, end: hit.contentEnd, insideBlock: true }
  return { ...textSegment(text, start, end), insideBlock: false }
}

/**
 * Toggle an inline HTML tag on the selection, or on the current paragraph when
 * nothing is selected. A second tap removes the enclosing tag.
 */
export function applyInline(text: string, start: number, end: number, tag: string, placeholder: string): TextChange {
  if (!INLINE_TAGS.has(tag)) return { text, start, end }
  const from = Math.min(start, end)
  const to = Math.max(start, end)
  const relative = findTagRanges(text, tag)
  const enclosing = enclosingRange(relative, from, to)
  if (enclosing) {
    const inner = text.slice(enclosing.contentStart, enclosing.contentEnd)
    const next = text.slice(0, enclosing.openStart) + inner + text.slice(enclosing.closeEnd)
    const shift = enclosing.openStart
    return {
      text: next,
      start: Math.max(shift, from - (enclosing.contentStart - shift)),
      end: Math.max(shift, to - (enclosing.contentStart - shift)),
    }
  }
  const range = contentRange(text, start, end)
  const inner = range.start < range.end ? text.slice(range.start, range.end) : placeholder
  const insert = `<${tag}>${inner}</${tag}>`
  const at = range.start
  const removeEnd = range.start < range.end ? range.end : range.start
  return {
    text: text.slice(0, at) + insert + text.slice(removeEnd),
    start: at + tag.length + 2,
    end: at + tag.length + 2 + inner.length,
  }
}

/**
 * Block formats are plain HTML, never Markdown markers: `<h2>`, `<blockquote>`,
 * `<ul><li>` and `<ol><li>`. Tapping the same format again unwraps it.
 */
export type BlockKind = 'heading' | 'quote' | 'bullet' | 'ordered'

const BLOCK_PATTERNS = {
  heading: /^<h([1-3])>([\s\S]*)<\/h\1>$/,
  quote: /^<blockquote>([\s\S]*)<\/blockquote>$/,
  bullet: /^<ul>([\s\S]*)<\/ul>$/,
  ordered: /^<ol>([\s\S]*)<\/ol>$/,
}

function listItems(content: string) {
  return Array.from(content.matchAll(/<li>([\s\S]*?)<\/li>/g)).map(match => match[1]).join('\n')
}

/** Content under an existing block wrapper, so switching formats keeps the text. */
function unwrapBlock(content: string) {
  const heading = content.match(BLOCK_PATTERNS.heading)
  if (heading) return heading[2]
  const quote = content.match(BLOCK_PATTERNS.quote)
  if (quote) return quote[1]
  const bullet = content.match(BLOCK_PATTERNS.bullet)
  if (bullet) return listItems(bullet[1])
  const ordered = content.match(BLOCK_PATTERNS.ordered)
  if (ordered) return listItems(ordered[1])
  return content
}

function wrapList(content: string, tag: 'ul' | 'ol') {
  const lines = content.split('\n')
  const items = lines.map(line => `<li>${line}</li>`).join('')
  return `<${tag}>${items || '<li></li>'}</${tag}>`
}

export function applyBlock(text: string, start: number, end: number, kind: BlockKind): TextChange {
  const block = blockTarget(text, start, end)
  const raw = text.slice(block.start, block.end)
  const lead = raw.length - raw.trimStart().length
  const trail = raw.length - raw.trimEnd().length
  const inner = raw.slice(lead, raw.length - trail)
  let nextInner: string
  if (kind === 'heading') {
    const match = inner.match(BLOCK_PATTERNS.heading)
    nextInner = match ? match[2] : `<h2>${unwrapBlock(inner) || '标题'}</h2>`
  } else if (kind === 'quote') {
    const match = inner.match(BLOCK_PATTERNS.quote)
    nextInner = match ? match[1] : `<blockquote>${unwrapBlock(inner) || '引用'}</blockquote>`
  } else {
    const pattern = kind === 'bullet' ? BLOCK_PATTERNS.bullet : BLOCK_PATTERNS.ordered
    const match = inner.match(pattern)
    nextInner = match ? listItems(match[1]) : wrapList(unwrapBlock(inner) || '列表项', kind === 'bullet' ? 'ul' : 'ol')
  }
  const replacement = raw.slice(0, lead) + nextInner + raw.slice(raw.length - trail)
  const innerEnd = nextInner.endsWith('</h2>') ? nextInner.length - 5
    : nextInner.endsWith('</blockquote>') ? nextInner.length - 13
      : nextInner.endsWith('</ol>') ? nextInner.lastIndexOf('</li>')
        : nextInner.endsWith('</ul>') ? nextInner.lastIndexOf('</li>')
          : nextInner.length
  // HTML blocks need blank lines around them so Markdown after the block still parses.
  let paddedLead = ''
  let paddedTrail = ''
  if (/^<(?:h[1-3]|ul|ol|blockquote)\b/.test(nextInner)) {
    const before = text.slice(0, block.start)
    const after = text.slice(block.end)
    if (block.start > 0 && !before.endsWith('\n\n')) paddedLead = before.endsWith('\n') ? '\n' : '\n\n'
    if (block.end < text.length && !after.startsWith('\n\n')) paddedTrail = after.startsWith('\n') ? '\n' : '\n\n'
  }
  const caret = block.start + paddedLead.length + lead + Math.max(0, innerEnd)
  return {
    text: text.slice(0, block.start) + paddedLead + replacement + paddedTrail + text.slice(block.end),
    start: caret,
    end: caret,
  }
}

const STYLE_TAGS: Record<TextStyleKind, { tag: string; prop: string }> = {
  color: { tag: 'span', prop: 'color' },
  highlight: { tag: 'mark', prop: 'background-color' },
}

/**
 * Color (`<span style="color:…">`) or highlight (`<mark style="background-color:…">`)
 * on the selection or paragraph. Passing `null` removes an existing wrapper.
 */
export function applyTextStyle(text: string, start: number, end: number, kind: TextStyleKind, value: string | null): TextChange {
  const { tag, prop } = STYLE_TAGS[kind]
  const range = contentRange(text, start, end)
  const wrapper = new RegExp(`^<${tag} style="${prop}:([^"]*)">([\\s\\S]*)</${tag}>$`)
  if (range.start >= range.end) {
    if (!value) return { text, start, end }
    const insert = `<${tag} style="${prop}:${value}">文字</${tag}>`
    return {
      text: text.slice(0, range.start) + insert + text.slice(range.start),
      start: range.start + insert.length - `文字</${tag}>`.length,
      end: range.start + insert.length - `</${tag}>`.length,
    }
  }
  const inner = text.slice(range.start, range.end)
  const match = inner.match(wrapper)
  let replacement: string
  if (match) {
    replacement = value ? `<${tag} style="${prop}:${value}">${match[2]}</${tag}>` : match[2]
  } else if (value) {
    replacement = `<${tag} style="${prop}:${value}">${inner}</${tag}>`
  } else {
    return { text, start, end }
  }
  return {
    text: text.slice(0, range.start) + replacement + text.slice(range.end),
    start: range.start,
    end: range.start + replacement.length,
  }
}

/** Block-level alignment via an inline `display:block` span so Markdown inside still renders. */
export function applyAlign(text: string, start: number, end: number, align: TextAlign): TextChange {
  const from = Math.min(start, end)
  const to = Math.max(start, end)
  const current = enclosingRange(findTagRanges(text, 'span', open => /display\s*:\s*block/i.test(open)), from, to)
  const block = current ? { start: current.openStart, end: current.closeEnd } : textualRange(text, from, to)
  const raw = text.slice(block.start, block.end)
  const lead = raw.length - raw.trimStart().length
  const trail = raw.length - raw.trimEnd().length
  const inner = raw.slice(lead, raw.length - trail)
  const wrapper = /^<span style="display:block;text-align:(left|center|right)">([\s\S]*)<\/span>$/
  const match = inner.match(wrapper)
  let nextInner: string
  if (align === 'left') {
    nextInner = match ? match[2] : inner
  } else if (match) {
    nextInner = `<span style="display:block;text-align:${align}">${match[2]}</span>`
  } else if (inner) {
    nextInner = `<span style="display:block;text-align:${align}">${inner}</span>`
  } else {
    nextInner = `<span style="display:block;text-align:${align}">文字</span>`
  }
  const replacement = raw.slice(0, lead) + nextInner + raw.slice(raw.length - trail)
  const innerEnd = nextInner.endsWith('</span>') ? nextInner.length - 7 : nextInner.length
  const caret = block.start + lead + Math.max(0, innerEnd)
  return { text: text.slice(0, block.start) + replacement + text.slice(block.end), start: caret, end: caret }
}

const TODO_MARKER = /^((?:[-*+]|\d+[.)]) \[[ xX]\] )/
const TODO_INPUT = /^<input\b[^>]*type="checkbox"[^>]*>[ \t]?/i
const LEADING_TAGS = /^[ \t]*(?:(?:<span\b[^>]*>|<mark\b[^>]*>|<strong>|<em>|<del>|<code>)[ \t]*)*/i

/** The todo marker belongs at the start of the current line, inside any block element. */
function todoRange(text: string, start: number, end: number) {
  const from = Math.min(start, end)
  const to = Math.max(start, end)
  const line = lineRange(text, from, to)
  const blocks: TagRange[] = []
  for (const name of ['h1', 'h2', 'h3', 'blockquote', 'li']) blocks.push(...findTagRanges(text, name))
  blocks.push(...findTagRanges(text, 'span', open => /display\s*:\s*block/i.test(open)))
  const hit = enclosingRange(blocks.filter(range => range.contentStart <= from && from <= range.contentEnd), from, from)
  if (!hit) return line
  return { start: Math.max(line.start, hit.contentStart), end: Math.min(line.end, hit.contentEnd) }
}

/** Add an HTML checkbox to the current line, or remove an existing one. */
export function toggleTodo(text: string, start: number, end: number): TextChange {
  const block = todoRange(text, start, end)
  const raw = text.slice(block.start, block.end)
  const lead = raw.match(LEADING_TAGS)?.[0] ?? ''
  const marker = raw.slice(lead.length).match(TODO_INPUT) ?? raw.slice(lead.length).match(TODO_MARKER)
  if (marker) {
    const markerStart = block.start + lead.length
    const markerEnd = markerStart + marker[0].length
    const caret = Math.max(markerStart, Math.min(start, text.length) - (markerEnd - markerStart))
    return { text: text.slice(0, markerStart) + text.slice(markerEnd), start: caret, end: caret }
  }
  const at = block.start + lead.length
  const insert = '<input type="checkbox" disabled> '
  return { text: text.slice(0, at) + insert + text.slice(at), start: at + insert.length, end: at + insert.length }
}

/**
 * Flip the `ordinal`-th task in document order. Hand-written GFM markers
 * (`- [ ]` / `- [x]`) and the editor's own `<input type="checkbox">` widgets
 * both count, so preview checkboxes work for either format.
 */
export function setTaskChecked(content: string, ordinal: number, checked: boolean): string {
  const marker = /([ \t]*(?:[-*+]|\d+[.)]) \[)([ xX])(\])|<input\b[^>]*type="checkbox"[^>]*>/gi
  let index = 0
  let match: RegExpExecArray | null
  while ((match = marker.exec(content))) {
    if (index++ !== ordinal) continue
    if (match[1]) {
      const at = match.index + match[1].length
      return content.slice(0, at) + (checked ? 'x' : ' ') + content.slice(at + 1)
    }
    const tag = match[0]
    const hasChecked = /\schecked(?=[\s/>])/i.test(tag)
    let next = tag
    if (checked && !hasChecked) {
      next = /\sdisabled(?=[\s/>])/i.test(tag)
        ? tag.replace(/\s+disabled(?=[\s/>])/i, ' checked disabled')
        : tag.replace(/\s*\/?>$/, ' checked>')
    }
    if (!checked && hasChecked) next = tag.replace(/\s+checked(?=[\s/>])/i, '')
    return content.slice(0, match.index) + next + content.slice(match.index + tag.length)
  }
  return content
}

const BLOCK_TOKEN = /<\/(h[1-3]|blockquote|ul|ol|li|span)>|<(h[1-3]|blockquote|ul|ol|li)\b[^>]*>|<span\b[^>]*>/gi

/**
 * Enter inside a block format. List items gain a sibling item; headings,
 * quotes and aligned paragraphs end after their closing tag. Plain text keeps
 * the editor's newline-based paragraphs.
 */
export function breakParagraph(text: string, caret: number): TextChange {
  const at = Math.max(0, Math.min(text.length, caret))
  const stack: { name: string; openStart: number; contentStart: number; keep: boolean }[] = []
  const ranges: (TagRange & { name: string })[] = []
  let match: RegExpExecArray | null
  BLOCK_TOKEN.lastIndex = 0
  while ((match = BLOCK_TOKEN.exec(text))) {
    if (match[1]) {
      const name = match[1].toLowerCase()
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name !== name) continue
        const entry = stack[i]
        stack.length = i
        if (entry.keep) ranges.push({
          name, openStart: entry.openStart, contentStart: entry.contentStart,
          contentEnd: match.index, closeEnd: match.index + match[0].length,
        })
        break
      }
    } else if (match[2]) {
      const name = match[2].toLowerCase()
      stack.push({ name, openStart: match.index, contentStart: match.index + match[0].length, keep: true })
    } else {
      stack.push({ name: 'span', openStart: match.index, contentStart: match.index + match[0].length, keep: /display\s*:\s*block/i.test(match[0]) })
    }
  }
  const containing = ranges.filter(range => range.openStart <= at && at <= range.closeEnd)
  const item = containing.filter(range => range.name === 'li').sort((a, b) => b.openStart - a.openStart)[0]
  if (item && at >= item.contentStart) {
    const inner = text.slice(item.contentStart, item.contentEnd)
    if (!inner.trim()) {
      const list = containing.filter(range => (range.name === 'ul' || range.name === 'ol')
        && range.openStart < item.openStart && range.closeEnd > item.closeEnd)
        .sort((a, b) => b.openStart - a.openStart)[0]
      const next = text.slice(0, item.openStart) + text.slice(item.closeEnd)
      if (!list) return insertText(next, item.openStart, item.openStart, '\n\n')
      const closeEnd = list.closeEnd - (item.closeEnd - item.openStart)
      return insertText(next, closeEnd, closeEnd, '\n\n')
    }
    return insertText(text, item.contentEnd, item.contentEnd, '</li><li>')
  }
  const block = containing.sort((a, b) => a.openStart - b.openStart)[0]
  if (block) return insertText(text, block.closeEnd, block.closeEnd, '\n\n')
  return insertText(text, at, at, '\n')
}

/** Plain text for list summaries and search: drop tags, media and legacy image syntax. */
export function plainText(content: string): string {
  return content
    .replace(/<audio\b[^>]*>[\s\S]*?<\/audio>/gi, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}
