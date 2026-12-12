import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { breakParagraph, insertBlock, insertText, type TextChange } from './editor-text.js'

/**
 * Inline rich surface for the note body. Editing no longer relies on Markdown
 * syntax: toolbar formats write HTML (strong/em/del/code, headings, lists,
 * quotes, checkboxes) and widgets render images, audio and todos. Markdown
 * text typed by hand stays literal here and is rendered by the preview.
 *
 * Typing is handled natively by the WebView (IME-safe); every input event is
 * serialized back to the stored text. Toolbar commands transform the
 * serialized text and rebuild the DOM, restoring the selection by offsets.
 */

export interface RichEditorHandle {
  focus(): void
  transform(run: (text: string, start: number, end: number) => TextChange): void
  insertBlock(markup: string): void
  getSelection(): { start: number; end: number }
  hasSelection(): boolean
}

interface RichEditorProps {
  value: string
  onChange: (value: string) => void
  onSelectionChange?: (selected: boolean) => void
  onFocus?: () => void
  onBlur?: () => void
  placeholder?: string
  ariaLabel?: string
}

const TODO_PREFIX = /(^|\n)([ \t]*)(- \[[ xX]\] )/g

const START_MARK = '\u0001'
const END_MARK = '\u0002'

function textNode(text: string) {
  return document.createTextNode(text.replace(/ /g, ' '))
}

function attributeValue(tag: string, name: string) {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'))
  return match?.[1] ?? ''
}

function attribute(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

function imageWidget(alt: string, src: string, source: string) {
  const image = document.createElement('img')
  image.dataset.kind = 'image'
  image.dataset.source = source
  image.className = 'rich-image'
  image.setAttribute('contenteditable', 'false')
  image.draggable = false
  image.alt = alt || '图片'
  image.src = src
  return image
}

function audioWidget(src: string, source: string, sync: () => void) {
  const wrap = document.createElement('span')
  wrap.dataset.kind = 'audio'
  wrap.dataset.source = source
  wrap.className = 'rich-audio'
  wrap.setAttribute('contenteditable', 'false')
  const audio = document.createElement('audio')
  audio.controls = true
  audio.preload = 'metadata'
  audio.src = src
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'rich-audio-remove'
  remove.setAttribute('aria-label', '删除这段语音')
  remove.textContent = '×'
  remove.addEventListener('mousedown', event => event.preventDefault())
  remove.addEventListener('click', () => {
    wrap.remove()
    sync()
  })
  wrap.append(audio, remove)
  return wrap
}

function todoWidget(checked: boolean, source: string, sync: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.dataset.kind = 'todo'
  button.dataset.source = source
  button.dataset.checked = checked ? 'true' : 'false'
  button.className = `rich-task${checked ? ' done' : ''}`
  button.setAttribute('contenteditable', 'false')
  button.setAttribute('role', 'checkbox')
  button.setAttribute('aria-checked', checked ? 'true' : 'false')
  button.setAttribute('aria-label', checked ? '标记为未完成' : '标记为完成')
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.4 12.5l3.7 3.6 7.7-8.4" /></svg>'
  button.addEventListener('mousedown', event => event.preventDefault())
  button.addEventListener('click', () => {
    const next = button.dataset.checked !== 'true'
    button.dataset.checked = next ? 'true' : 'false'
    button.dataset.source = `<input type="checkbox"${next ? ' checked' : ''} disabled> `
    button.classList.toggle('done', next)
    button.classList.add('pulse')
    window.setTimeout(() => button.classList.remove('pulse'), 460)
    button.setAttribute('aria-checked', next ? 'true' : 'false')
    button.setAttribute('aria-label', next ? '标记为未完成' : '标记为完成')
    sync()
  })
  return button
}

const COLOR_OPEN = /<span style="color:(#[0-9a-fA-F]{3,8})">/y
const ALIGN_OPEN = /<span style="display:block;text-align:(left|center|right)">/y
const MARK_OPEN = /<mark style="background-color:(#[0-9a-fA-F]{3,8})">/y
const IMAGE_AT = /!\[([^\]]*)\]\((data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+)\)/iy
const HTML_IMAGE_AT = /<img\b[^>]*>/iy
const AUDIO_AT = /<audio\b[^>]*>\s*<\/audio>/iy
const TODO_AT = /<input\b[^>]*type="checkbox"[^>]*>/iy
const SIMPLE_OPEN = /<(strong|b|em|i|del|s|code|h1|h2|h3|ul|ol|li|blockquote)>/iy

const SIMPLE_TAGS = new Set(['strong', 'em', 'del', 'code', 'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'blockquote'])
const TAG_ALIASES: Record<string, string> = { b: 'strong', i: 'em', s: 'del' }
const TAG_CLOSES: Record<string, string[]> = {
  strong: ['</strong>', '</b>'],
  em: ['</em>', '</i>'],
  del: ['</del>', '</s>'],
  code: ['</code>'],
  h1: ['</h1>'],
  h2: ['</h2>'],
  h3: ['</h3>'],
  ul: ['</ul>'],
  ol: ['</ol>'],
  li: ['</li>'],
  blockquote: ['</blockquote>'],
}

function matchAt(pattern: RegExp, text: string, index: number) {
  pattern.lastIndex = index
  return pattern.exec(text)
}

function stripSentinel(value: string) {
  return value.startsWith('\u0000') ? value.slice(1) : value
}

/** Emit a plain-text chunk, turning legacy `- [ ] ` line prefixes into checkboxes. */
function emitText(parent: Node, chunk: string, lineStart: boolean, sync: () => void) {
  const source = lineStart ? chunk : `\u0000${chunk}`
  TODO_PREFIX.lastIndex = 0
  let last = 0
  let match: RegExpExecArray | null
  while ((match = TODO_PREFIX.exec(source))) {
    const end = match.index + match[1].length
    if (end > last) parent.appendChild(textNode(stripSentinel(source.slice(last, end))))
    parent.appendChild(todoWidget(match[3][3].toLowerCase() === 'x', match[0], sync))
    last = match.index + match[0].length
  }
  if (last < source.length) parent.appendChild(textNode(stripSentinel(source.slice(last))))
}

/**
 * Scan the HTML subset the editor writes (plus legacy Markdown images and todo
 * prefixes). A stack keeps nested wrappers balanced; huge base64 payloads are
 * skipped quickly because tags only start at `!` or `<`.
 */
function renderContainer(parent: Node, text: string, sync: () => void) {
  let buffer = ''
  let lineStart = true
  const stack: { node: Node; closes: string[] }[] = []
  const current = () => stack.length ? stack[stack.length - 1].node : parent
  const flush = () => {
    if (!buffer) return
    emitText(current(), buffer, lineStart, sync)
    lineStart = buffer.endsWith('\n')
    buffer = ''
  }
  const push = (node: Node, closes: string[]) => {
    flush()
    current().appendChild(node)
    stack.push({ node, closes })
  }
  const pop = () => {
    flush()
    stack.pop()
  }

  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === '!') {
      const image = matchAt(IMAGE_AT, text, index)
      if (image) {
        flush()
        current().appendChild(imageWidget(image[1], image[2], image[0]))
        lineStart = false
        index += image[0].length
        continue
      }
    } else if (char === '<') {
      if (text.startsWith('<audio', index)) {
        const audio = matchAt(AUDIO_AT, text, index)
        const src = audio ? attributeValue(audio[0], 'src') : ''
        if (audio && /^data:audio\//i.test(src)) {
          flush()
          current().appendChild(audioWidget(src, audio[0], sync))
          lineStart = false
          index += audio[0].length
          continue
        }
      }
      const image = matchAt(HTML_IMAGE_AT, text, index)
      if (image) {
        const src = attributeValue(image[0], 'src')
        if (src) {
          flush()
          current().appendChild(imageWidget(attributeValue(image[0], 'alt'), src, image[0]))
          lineStart = false
          index += image[0].length
          continue
        }
      }
      const todo = matchAt(TODO_AT, text, index)
      if (todo) {
        flush()
        const space = text[index + todo[0].length] === ' ' ? ' ' : ''
        current().appendChild(todoWidget(/\schecked(?=[\s/>])/i.test(todo[0]), todo[0] + space, sync))
        lineStart = false
        index += todo[0].length + space.length
        continue
      }
      const color = matchAt(COLOR_OPEN, text, index)
      if (color) {
        const wrapper = document.createElement('span')
        wrapper.dataset.rich = 'color'
        wrapper.dataset.color = color[1]
        wrapper.style.color = color[1]
        push(wrapper, ['</span>'])
        index += color[0].length
        continue
      }
      const align = matchAt(ALIGN_OPEN, text, index)
      if (align) {
        const wrapper = document.createElement('span')
        wrapper.dataset.rich = 'align'
        wrapper.dataset.align = align[1]
        wrapper.style.display = 'block'
        wrapper.style.textAlign = align[1] as 'left' | 'center' | 'right'
        push(wrapper, ['</span>'])
        index += align[0].length
        continue
      }
      const mark = matchAt(MARK_OPEN, text, index)
      if (mark) {
        const wrapper = document.createElement('mark')
        wrapper.dataset.rich = 'mark'
        wrapper.dataset.color = mark[1]
        wrapper.style.backgroundColor = mark[1]
        push(wrapper, ['</mark>'])
        index += mark[0].length
        continue
      }
      const top = stack[stack.length - 1]
      const close = top?.closes.find(value => text.startsWith(value, index))
      if (close) {
        pop()
        index += close.length
        continue
      }
      const simple = matchAt(SIMPLE_OPEN, text, index)
      if (simple) {
        const name = TAG_ALIASES[simple[1]] ?? simple[1]
        const element = document.createElement(name)
        if (name === 'code') element.className = 'rich-code'
        push(element, TAG_CLOSES[name] ?? [`</${name}>`])
        index += simple[0].length
        continue
      }
    }
    buffer += char
    index++
  }
  flush()
}

function openingTag(element: HTMLElement): string {
  if (element.dataset.rich === 'color') return `<span style="color:${element.dataset.color}">`
  if (element.dataset.rich === 'mark') return `<mark style="background-color:${element.dataset.color}">`
  if (element.dataset.rich === 'align') return `<span style="display:block;text-align:${element.dataset.align}">`
  const tag = element.tagName.toLowerCase()
  return SIMPLE_TAGS.has(tag) ? `<${tag}>` : ''
}

function serializeNode(node: Node): string {
  if (node.nodeType === 3) return (node as Text).data.replace(/ /g, ' ')
  if (node.nodeType !== 1) return ''
  const element = node as HTMLElement
  const kind = element.dataset.kind
  if (kind) {
    if (element.dataset.source) return element.dataset.source
    if (kind === 'image') {
      return `<img src="${attribute(element.getAttribute('src') ?? '')}" alt="${attribute(element.getAttribute('alt') || '图片')}">`
    }
    if (kind === 'audio') {
      return `<audio controls src="${attribute(element.querySelector('audio')?.getAttribute('src') ?? '')}"></audio>`
    }
    if (kind === 'todo') {
      return `<input type="checkbox"${element.dataset.checked === 'true' ? ' checked' : ''} disabled> `
    }
  }
  const tag = element.tagName.toLowerCase()
  const open = openingTag(element)
  const inner = serializeChildren(element)
  if (open) return `${open}${inner}</${tag}>`
  if (tag === 'br') return '\n'
  if ((tag === 'div' || tag === 'p') && inner && !inner.endsWith('\n')) return `${inner}\n`
  return inner
}

function serializeChildren(node: Node): string {
  let out = ''
  for (const child of Array.from(node.childNodes)) out += serializeNode(child)
  return out
}

function findMarker(root: Node, char: string): { node: Text; index: number } | null {
  const walker = document.createTreeWalker(root, 4)
  let node: Text | null
  while ((node = walker.nextNode() as Text | null)) {
    const index = node.data.indexOf(char)
    if (index >= 0) return { node, index }
  }
  return null
}

export const RichEditor = forwardRef<RichEditorHandle, RichEditorProps>(function RichEditor(
  { value, onChange, onSelectionChange, onFocus, onBlur, placeholder = '随手记下此刻的想法…', ariaLabel = '正文' },
  ref,
) {
  const root = useRef<HTMLDivElement>(null)
  const lastValue = useRef('')
  const lastSelection = useRef<[number, number]>([0, 0])
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const selectionChangeRef = useRef(onSelectionChange)
  selectionChangeRef.current = onSelectionChange

  function serialize() {
    return root.current ? serializeChildren(root.current) : ''
  }

  function sync() {
    const next = serialize()
    if (next === lastValue.current) return
    lastValue.current = next
    onChangeRef.current(next)
  }

  /**
   * Source offset of a DOM boundary. cloneContents() would add closing tags
   * for every wrapper the boundary sits inside, which inflates the offset; walk
   * the ancestor path instead so open wrappers only contribute their opening tag.
   */
  function offsetOf(container: Node, offset: number): number {
    const editor = root.current
    if (!editor || !editor.contains(container)) return 0
    let out = ''
    if (container === editor) {
      for (const child of Array.from(editor.childNodes).slice(0, offset)) out += serializeNode(child)
      return out.length
    }
    const path: Node[] = []
    for (let node: Node | null = container; node && node !== editor; node = node.parentNode) path.unshift(node)
    let current: Node = editor
    for (const next of path) {
      const siblings = Array.from(current.childNodes)
      const index = siblings.indexOf(next as ChildNode)
      for (let i = 0; i < index; i++) out += serializeNode(siblings[i])
      if (next.nodeType === 3) {
        out += (next as Text).data.slice(0, offset)
        return out.length
      }
      const element = next as HTMLElement
      out += openingTag(element)
      current = next
    }
    // The boundary is an element and its offset indexes child nodes.
    for (const child of Array.from(container.childNodes).slice(0, offset)) out += serializeNode(child)
    return out.length
  }

  function offsets(): [number, number] {
    const editor = root.current
    const selection = window.getSelection()
    if (!editor || !selection || !selection.rangeCount || !editor.contains(selection.anchorNode)) {
      return lastSelection.current
    }
    const range = selection.getRangeAt(0)
    const start = offsetOf(range.startContainer, range.startOffset)
    const end = offsetOf(range.endContainer, range.endOffset)
    lastSelection.current = [start, end]
    return [start, end]
  }

  function rememberSelection() {
    const [start, end] = offsets()
    selectionChangeRef.current?.(end > start)
  }

  function render(next: string, selection?: [number, number], focus = false) {
    const editor = root.current
    if (!editor) return
    editor.textContent = ''
    let source = next
    if (selection) {
      source = next.slice(0, selection[0]) + START_MARK + next.slice(selection[0], selection[1]) + END_MARK + next.slice(selection[1])
    }
    renderContainer(editor, source, sync)
    if (!selection) { lastSelection.current = [next.length, next.length]; return }
    const startMark = findMarker(editor, START_MARK)
    const endMark = findMarker(editor, END_MARK)
    if (!startMark || !endMark) return
    const same = startMark.node === endMark.node
    endMark.node.deleteData(endMark.index, 1)
    startMark.node.deleteData(startMark.index, 1)
    if (same && endMark.index > startMark.index) endMark.index -= 1
    const range = document.createRange()
    range.setStart(startMark.node, Math.min(startMark.index, startMark.node.data.length))
    range.setEnd(endMark.node, Math.min(endMark.index, endMark.node.data.length))
    if (focus) editor.focus({ preventScroll: true })
    const current = window.getSelection()
    current?.removeAllRanges()
    current?.addRange(range)
    lastSelection.current = [selection[0], selection[1]]
  }

  function insertPlain(text: string) {
    const selection = window.getSelection()
    if (!selection?.rangeCount) return
    const range = selection.getRangeAt(0)
    range.deleteContents()
    const node = document.createTextNode(text)
    range.insertNode(node)
    range.setStartAfter(node)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
    sync()
    rememberSelection()
  }

  function apply(next: string, start: number, end: number) {
    lastValue.current = next
    render(next, [start, end], true)
    onChangeRef.current(next)
    rememberSelection()
  }

  function insertBreak() {
    const current = serialize()
    const [start, end] = offsets()
    const change = start === end ? breakParagraph(current, start) : insertText(current, start, end, '\n')
    apply(change.text, change.start, change.end)
  }

  useEffect(() => {
    if (value === lastValue.current) return
    lastValue.current = value
    render(value)
  }, [value])

  useEffect(() => {
    const update = () => {
      if (typeof document === 'undefined') return
      const editor = root.current
      if (!editor || !editor.contains(document.activeElement)) return
      rememberSelection()
    }
    document.addEventListener('selectionchange', update)
    return () => document.removeEventListener('selectionchange', update)
  })

  useImperativeHandle(ref, () => ({
    focus() {
      root.current?.focus({ preventScroll: true })
    },
    transform(run) {
      const current = serialize()
      const [start, end] = offsets()
      const change = run(current, start, end)
      apply(change.text, change.start, change.end)
    },
    insertBlock(markup) {
      const current = serialize()
      const [start, end] = offsets()
      const change = insertBlock(current, start, end, markup)
      apply(change.text, change.start, change.end)
    },
    getSelection() {
      const [start, end] = offsets()
      return { start, end }
    },
    hasSelection() {
      const [start, end] = offsets()
      return end > start
    },
  }))

  return <div ref={root} className="rich-editor" contentEditable suppressContentEditableWarning
    role="textbox" aria-multiline="true" aria-label={ariaLabel} data-placeholder={placeholder}
    spellCheck={false}
    onInput={() => { sync(); rememberSelection() }}
    onKeyDown={event => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        insertBreak()
      }
    }}
    onBeforeInput={event => {
      const type = (event.nativeEvent as InputEvent).inputType
      if (type === 'insertParagraph' || type === 'insertLineBreak') {
        event.preventDefault()
        insertBreak()
      }
    }}
    onPaste={event => {
      const text = event.clipboardData?.getData('text/plain')
      if (text == null) return
      event.preventDefault()
      insertPlain(text.replace(/\r\n?/g, '\n'))
    }}
    onFocus={() => onFocus?.()}
    onBlur={() => onBlur?.()}
    onPointerUp={rememberSelection}
    onKeyUp={rememberSelection}
  />
})
