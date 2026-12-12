import { useMemo, useRef, useState, type CSSProperties } from 'react'
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import { setTaskChecked } from './editor-text.js'

/**
 * The preview only needs the few HTML bits the editor itself writes: inline
 * color spans, `<mark>` highlights and block alignment. Everything else runs
 * through the default GitHub-style allowlist, so a note opened from disk cannot
 * smuggle scripts or event handlers into the WebView.
 */
const schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'mark', 'audio'],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] ?? []), 'style'],
    audio: ['controls', 'src', 'preload', 'loop'],
    input: [...(defaultSchema.attributes?.input ?? []), 'type', 'checked', 'disabled'],
    img: [...(defaultSchema.attributes?.img ?? []), 'src', 'alt', 'title'],
  },
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), 'data'],
  },
}

const IMAGE_DATA = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i
const AUDIO_DATA = /^data:audio\/[a-z0-9.+-]+(?:;[a-z0-9=._-]+)*;base64,[a-z0-9+/=]+$/i

function urlTransform(url: string, key?: string) {
  const value = url.trim()
  if (key === 'src' && (IMAGE_DATA.test(value) || AUDIO_DATA.test(value))) return value
  return defaultUrlTransform(url)
}

const ALLOWED_STYLES: Record<string, { name: string; value: RegExp }> = {
  color: { name: 'color', value: /^#[0-9a-fA-F]{3,8}$/ },
  'background-color': { name: 'backgroundColor', value: /^#[0-9a-fA-F]{3,8}$/ },
  'text-align': { name: 'textAlign', value: /^(left|center|right)$/ },
  display: { name: 'display', value: /^block$/ },
}

/** Rebuild a style object from the handful of properties the toolbar writes. */
function safeStyle(node: { properties?: Record<string, unknown> } | undefined): CSSProperties | undefined {
  const raw = node?.properties?.style
  if (typeof raw !== 'string') return undefined
  const style: Record<string, string> = {}
  for (const declaration of raw.split(';')) {
    const colon = declaration.indexOf(':')
    if (colon < 0) continue
    const property = declaration.slice(0, colon).trim().toLowerCase()
    const value = declaration.slice(colon + 1).trim()
    const allowed = ALLOWED_STYLES[property]
    if (allowed?.value.test(value)) style[allowed.name] = value
  }
  return Object.keys(style).length ? style as CSSProperties : undefined
}

function TaskCheck({ checked, editable, onToggle }: { checked: boolean; editable: boolean; onToggle: () => void }) {
  const [pulse, setPulse] = useState(false)
  return <button type="button" role="checkbox" aria-checked={checked}
    aria-label={checked ? '标记为未完成' : '标记为完成'}
    className={`md-task${checked ? ' done' : ''}${pulse ? ' pulse' : ''}`}
    disabled={!editable}
    onClick={() => {
      if (!editable) return
      setPulse(true)
      window.setTimeout(() => setPulse(false), 460)
      onToggle()
    }}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.4 12.5l3.7 3.6 7.7-8.4" /></svg>
  </button>
}

/**
 * A task marker that lives inside an inline HTML wrapper (for example a
 * centered paragraph) is not a GFM list item, so turn it into a real checkbox
 * element. Line-start markers are left untouched for remark-gfm.
 */
function inlineTasks(content: string) {
  return content.replace(/([^\n])([ \t]*)- \[([ xX])\]/g, (_all, before: string, gap: string, mark: string) =>
    `${before}${gap}<input type="checkbox"${mark.toLowerCase() === 'x' ? ' checked' : ''} disabled>`)
}

/**
 * HTML blocks only end at a blank line in Markdown. The editor stores blocks
 * without always surrounding blank lines, so separate them for the preview and
 * let following hand-written Markdown parse normally.
 */
function blockSpacing(content: string) {
  return content
    .replace(/([^\n])(<(?:h[1-3]|ul|ol|blockquote)\b[^>]*>)/g, '$1\n\n$2')
    .replace(/(<\/(?:h[1-3]|ul|ol|blockquote)>)\n?(?!\n)/g, '$1\n\n')
}

export function MarkdownView({ content, editable = false, onTaskChange }: {
  content: string
  editable?: boolean
  onTaskChange?: (next: string) => void
}) {
  const contentRef = useRef(content)
  contentRef.current = content
  const taskChangeRef = useRef(onTaskChange)
  taskChangeRef.current = onTaskChange
  // Reset for every render so preview checkboxes map to their source marker.
  const taskOrder = useRef(0)
  taskOrder.current = 0
  const components = useMemo<Components>(() => ({
    input(props) {
      if (props.type !== 'checkbox') return null
      const ordinal = taskOrder.current++
      return <TaskCheck checked={Boolean(props.checked)} editable={editable}
        onToggle={() => taskChangeRef.current?.(setTaskChecked(contentRef.current, ordinal, !props.checked))} />
    },
    span({ node, children }) {
      return <span style={safeStyle(node)}>{children}</span>
    },
    mark({ node, children }) {
      return <mark style={safeStyle(node)}>{children}</mark>
    },
    img({ src, alt, title }) {
      return <img src={src} alt={alt ?? ''} title={title} loading="lazy" decoding="async" />
    },
  }), [editable])

  return <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, [rehypeSanitize, schema]]}
    urlTransform={urlTransform} components={components}>{blockSpacing(inlineTasks(content))}</Markdown>
}
