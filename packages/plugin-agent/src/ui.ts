import type { Context } from 'cordis'
import type {
  AgentConfirmation,
  AgentEvent,
  AgentMessage,
  AgentPlacement,
  AgentService,
  AgentStatus,
} from './types.js'

export interface AgentUiOptions {
  readonly showPanel: boolean
  readonly placement: AgentPlacement
}

interface UiMountService {
  registerMount(
    target: string,
    render: (container: HTMLElement) => void | (() => void),
    options?: { publicStyles?: boolean },
  ): unknown
}

function resolveUi(ctx: Context): UiMountService | undefined {
  try {
    const ui = (ctx as unknown as { ui?: UiMountService }).ui
    if (ui && typeof ui.registerMount === 'function') return ui
  } catch {
    // fall through to reflection
  }
  try {
    const ui = (ctx.reflect as unknown as { get(key: string): unknown }).get('ui') as UiMountService | undefined
    return ui && typeof ui.registerMount === 'function' ? ui : undefined
  } catch {
    return undefined
  }
}

function injectStyles(ctx: Context): void {
  try {
    ctx.effect(() => {
      if (typeof document === 'undefined') return () => {}
      const style = document.createElement('style')
      style.dataset.leafAgent = 'styles'
      style.textContent = CSS
      document.head.append(style)
      return () => style.remove()
    })
  } catch {
    // The UI can still render without the stylesheet.
  }
}

/**
 * Registers the sidebar card and the full-screen chat overlay. The card only
 * mounts when the host has a UI service; the ctx.agent service works headless.
 */
export function registerAgentUi(ctx: Context, options: AgentUiOptions, service: AgentService): void {
  if (!options.showPanel || options.placement === 'none') return
  const ui = resolveUi(ctx)
  if (!ui) return
  injectStyles(ctx)

  ui.registerMount(options.placement, container => {
    const doc = container.ownerDocument
    container.classList.add('leaf-ui-card', 'leaf-agent-card')
    container.dataset.leafAgent = 'card'

    const heading = element(doc, 'div', 'leaf-ui-row')
    const title = element(doc, 'strong', 'leaf-ui-title', 'Leaf 助手')
    const badge = element(doc, 'span', 'leaf-ui-text')
    badge.setAttribute('role', 'status')
    heading.append(title, badge)

    const detail = element(doc, 'span', 'leaf-ui-text')
    const action = element(doc, 'div', 'leaf-ui-row')
    const open = element(doc, 'button', 'leaf-ui-button', '打开助手')
    open.type = 'button'
    open.dataset.variant = 'primary'
    action.append(open)
    container.append(heading, detail, action)

    let disposed = false
    let overlay: Overlay | undefined

    const applyStatus = (status: AgentStatus) => {
      if (disposed) return
      badge.textContent = status.label
      badge.dataset.ready = status.ready ? 'true' : 'false'
      detail.textContent = status.detail
      overlay?.setStatus(status)
    }
    const updateStatus = () => {
      if (disposed) return
      try {
        applyStatus(service.status())
      } catch {
        applyStatus({ ready: false, label: '不可用', detail: '助手服务暂时不可用' })
      }
    }
    const openOverlay = () => {
      if (disposed) return
      if (overlay) {
        overlay.focus()
        return
      }
      overlay = createOverlay(doc, service, updateStatus, () => { overlay = undefined })
      overlay.setStatus(service.status())
      overlay.open()
    }
    open.addEventListener('click', openOverlay)

    updateStatus()
    const timer = setInterval(updateStatus, 2_000)
    return () => {
      disposed = true
      clearInterval(timer)
      overlay?.close()
      overlay = undefined
    }
  }, { publicStyles: true })
}

interface Overlay {
  open(): void
  focus(): void
  close(): void
  setStatus(status: AgentStatus): void
}
interface PendingConfirmation {
  readonly resolve: (value: boolean) => void
}

function createOverlay(
  doc: Document,
  service: AgentService,
  onStatusRefresh: () => void,
  onClosed: () => void,
): Overlay {
  const window = doc.defaultView
  const root = element(doc, 'div', 'leaf-agent-overlay')
  root.setAttribute('role', 'presentation')
  const backdrop = element(doc, 'button', 'leaf-agent-backdrop')
  backdrop.type = 'button'
  backdrop.setAttribute('aria-label', '关闭助手')
  const panel = element(doc, 'section', 'leaf-agent-panel')
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  panel.setAttribute('aria-label', 'Leaf 助手')

  const header = element(doc, 'header', 'leaf-agent-header')
  const identities = element(doc, 'div', 'leaf-agent-identities')
  const heading = element(doc, 'strong', 'leaf-agent-title', 'Leaf 助手')
  const subtitle = element(doc, 'span', 'leaf-agent-subtitle', '正在读取状态…')
  const statusDot = element(doc, 'span', 'leaf-agent-dot')
  statusDot.setAttribute('aria-hidden', 'true')
  const statusLine = element(doc, 'span', 'leaf-agent-status')
  statusLine.append(statusDot, subtitle)
  identities.append(heading, statusLine)
  const closeButton = element(doc, 'button', 'leaf-agent-close', '关闭')
  closeButton.type = 'button'
  closeButton.setAttribute('aria-label', '关闭助手')
  header.append(identities, closeButton)

  const log = element(doc, 'div', 'leaf-agent-log')
  log.setAttribute('role', 'log')
  log.setAttribute('aria-live', 'polite')
  log.setAttribute('aria-relevant', 'additions')

  const composer = element(doc, 'form', 'leaf-agent-composer')
  const input = doc.createElement('textarea')
  input.className = 'leaf-agent-input'
  input.rows = 2
  input.placeholder = '例如：帮我找出上周有关项目的笔记并总结'
  input.setAttribute('aria-label', '给 Leaf 的指令')
  input.setAttribute('enterkeyhint', 'send')
  const send = element(doc, 'button', 'leaf-agent-send', '发送')
  send.type = 'submit'
  const stop = element(doc, 'button', 'leaf-agent-stop', '停止')
  stop.type = 'button'
  stop.hidden = true
  const controls = element(doc, 'div', 'leaf-agent-controls')
  controls.append(stop, send)
  composer.append(input, controls)

  panel.append(header)
  panel.append(log, composer)
  root.append(backdrop, panel)

  let opened = false
  let busy = false
  let closed = false
  let controller: AbortController | undefined
  let thinking: HTMLElement | undefined
  let previousOverflow = ''
  let removeEscape = () => {}

  const history: AgentMessage[] = []
  const pending = new Set<PendingConfirmation>()

  const scroll = () => {
    log.scrollTop = log.scrollHeight
  }

  const removeThinking = () => {
    thinking?.remove()
    thinking = undefined
  }

  const showThinking = () => {
    removeThinking()
    const row = element(doc, 'div', 'leaf-agent-thinking')
    const dot = element(doc, 'span', 'leaf-agent-spinner')
    const text = element(doc, 'span', undefined, '思考中…')
    row.append(dot, text)
    log.append(row)
    thinking = row
    scroll()
  }

  const append = (kind: 'user' | 'assistant' | 'error', text: string): HTMLElement => {
    const bubble = element(doc, 'article', `leaf-agent-message leaf-agent-message-${kind}`)
    bubble.textContent = text
    log.append(bubble)
    scroll()
    return bubble
  }

  const appendPlan = (steps: readonly string[]) => {
    const box = element(doc, 'section', 'leaf-agent-plan')
    const label = element(doc, 'strong', 'leaf-agent-plan-label', '计划')
    const list = element(doc, 'ol', 'leaf-agent-plan-list')
    for (const step of steps) {
      const item = doc.createElement('li')
      item.textContent = step
      list.append(item)
    }
    box.append(label, list)
    log.append(box)
    scroll()
  }

  const appendTool = (event: Extract<AgentEvent, { type: 'tool' }>) => {
    const row = element(doc, 'div', `leaf-agent-tool${event.ok ? '' : ' leaf-agent-tool-failed'}`)
    const mark = element(doc, 'span', 'leaf-agent-tool-mark', event.ok ? '✓' : '✕')
    mark.setAttribute('aria-hidden', 'true')
    const body = element(doc, 'span', 'leaf-agent-tool-body')
    const label = element(doc, 'strong', undefined, event.title)
    body.append(label)
    if (event.detail) {
      const detail = element(doc, 'span', 'leaf-agent-tool-detail', event.detail)
      body.append(detail)
    }
    row.append(mark, body)
    log.append(row)
    scroll()
  }

  const askConfirmation = (request: AgentConfirmation): Promise<boolean> => {
    if (closed) return Promise.resolve(false)
    removeThinking()
    const box = element(doc, 'section', 'leaf-agent-confirm')
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', request.title)
    const heading = element(doc, 'strong', 'leaf-agent-confirm-title', request.title)
    const detail = element(doc, 'p', 'leaf-agent-confirm-detail', request.detail)
    const actions = element(doc, 'div', 'leaf-agent-confirm-actions')
    const deny = element(doc, 'button', 'leaf-agent-button', '取消')
    deny.type = 'button'
    const allow = element(doc, 'button', 'leaf-agent-button leaf-agent-button-danger', '允许')
    allow.type = 'button'
    actions.append(deny, allow)
    box.append(heading, detail, actions)
    log.append(box)
    scroll()

    return new Promise(resolve => {
      let settled = false
      const finish = (value: boolean) => {
        if (settled) return
        settled = true
        pending.delete(entry)
        deny.disabled = true
        allow.disabled = true
        deny.textContent = value ? '取消' : '已取消'
        allow.textContent = value ? '已允许' : '允许'
        box.dataset.resolved = value ? 'allowed' : 'denied'
        resolve(value)
      }
      const entry: PendingConfirmation = { resolve: finish }
      pending.add(entry)
      deny.addEventListener('click', () => finish(false))
      allow.addEventListener('click', () => finish(true))
    })
  }

  const setBusy = (value: boolean) => {
    busy = value
    input.disabled = value
    send.disabled = value
    send.textContent = value ? '处理中…' : '发送'
    stop.hidden = !value
    if (!value) controller = undefined
  }

  const abortRun = () => {
    if (!controller) return
    controller.abort()
    controller = undefined
    removeThinking()
    append('assistant', '已停止。')
  }

  const submit = async () => {
    if (busy || closed) return
    const command = input.value.trim()
    if (!command) {
      input.focus()
      return
    }
    input.value = ''
    append('user', command)
    const historyBefore = history.slice()
    const current = new AbortController()
    controller = current
    setBusy(true)
    let finalText = ''
    let errored = false
    try {
      for await (const event of service.run(command, {
        signal: current.signal,
        history: historyBefore,
        confirm: askConfirmation,
      })) {
        if (closed) return
        if (event.type === 'thinking') {
          showThinking()
        } else if (event.type === 'plan') {
          removeThinking()
          appendPlan(event.steps)
        } else if (event.type === 'tool') {
          removeThinking()
          appendTool(event)
        } else if (event.type === 'final') {
          removeThinking()
          finalText = event.text
          append('assistant', event.text)
        } else if (event.type === 'error') {
          removeThinking()
          errored = true
          append('error', event.message)
        }
      }
      if (!closed && finalText) {
        history.push({ role: 'user', content: command }, { role: 'assistant', content: finalText })
        if (history.length > 12) history.splice(0, history.length - 12)
      }
      if (!closed && !finalText && !errored) append('assistant', '任务已结束。')
    } catch (error) {
      removeThinking()
      if (current.signal.aborted) {
        if (!closed) append('assistant', '已停止。')
      } else if (!closed) {
        const message = error instanceof Error ? error.message : String(error)
        append('error', `执行失败：${message}`)
      }
    } finally {
      if (!closed) {
        setBusy(false)
        input.focus()
      }
    }
  }

  composer.addEventListener('submit', event => {
    event.preventDefault()
    void submit()
  })
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      void submit()
    }
  })
  stop.addEventListener('click', abortRun)
  closeButton.addEventListener('click', () => close())
  backdrop.addEventListener('click', () => close())

  function close() {
    if (closed) return
    closed = true
    controller?.abort()
    controller = undefined
    for (const entry of [...pending]) entry.resolve(false)
    pending.clear()
    removeEscape()
    root.remove()
    if (typeof doc.body !== 'undefined') doc.body.style.overflow = previousOverflow
    onClosed()
  }

  const open = () => {
    if (opened) return
    opened = true
    previousOverflow = doc.body.style.overflow
    doc.body.style.overflow = 'hidden'
    doc.body.append(root)
    removeEscape = () => {}
    if (window) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') close()
      }
      window.addEventListener('keydown', onKeyDown)
      removeEscape = () => window.removeEventListener('keydown', onKeyDown)
    }
    append('assistant', '你好，我是 Leaf。可以让我查找、创建、修改或删除笔记；启用屏幕服务后也能查看屏幕。高风险操作会先向你确认。')
    onStatusRefresh()
    input.focus()
  }

  return {
    open,
    focus() { input.focus() },
    close,
    setStatus(status: AgentStatus) {
      if (closed) return
      subtitle.textContent = status.detail
      statusDot.dataset.ready = status.ready ? 'true' : 'false'
    },
  }
}

function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

const CSS = String.raw`
.leaf-agent-card {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}
.leaf-agent-card .leaf-ui-text[data-ready="true"] {
  color: rgb(var(--primary));
}
.leaf-agent-card .leaf-ui-text[data-ready="false"] {
  color: rgb(var(--muted-foreground));
}
.leaf-agent-overlay {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  font-family: inherit;
  color: rgb(var(--foreground));
}
.leaf-agent-backdrop {
  position: absolute;
  inset: 0;
  margin: 0;
  padding: 0;
  border: 0;
  background: rgb(0 0 0 / 0.38);
  -webkit-backdrop-filter: blur(3px);
  backdrop-filter: blur(3px);
  cursor: default;
}
.leaf-agent-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(680px, 100%);
  height: min(88vh, 780px);
  max-height: 88vh;
  overflow: hidden;
  background: rgb(var(--card));
  border-radius: 24px 24px 0 0;
  box-shadow: 0 -20px 70px rgb(0 0 0 / 0.3);
  animation: leaf-agent-rise 180ms ease-out;
}
@media (min-width: 760px) {
  .leaf-agent-overlay { align-items: center; padding: 24px; }
  .leaf-agent-panel {
    height: min(78vh, 760px);
    border-radius: 24px;
    border: 1px solid rgb(var(--border));
  }
}
.leaf-agent-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 1.15rem 0.85rem;
  border-bottom: 1px solid rgb(var(--border));
  background: linear-gradient(180deg, rgb(var(--card)), rgb(var(--card) / 0.92));
}
.leaf-agent-identities {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}
.leaf-agent-title {
  font-size: 1.02rem;
  letter-spacing: 0.01em;
}
.leaf-agent-status {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  color: rgb(var(--muted-foreground));
  font-size: 0.76rem;
}
.leaf-agent-subtitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.leaf-agent-dot {
  flex: none;
  width: 0.48rem;
  height: 0.48rem;
  border-radius: 999px;
  background: rgb(var(--muted-foreground) / 0.5);
}
.leaf-agent-dot[data-ready="true"] { background: rgb(34 197 94); }
.leaf-agent-dot[data-ready="false"] { background: rgb(245 158 11); }
.leaf-agent-close {
  flex: none;
  border: 1px solid rgb(var(--border));
  background: rgb(var(--card));
  color: rgb(var(--muted-foreground));
  border-radius: 999px;
  padding: 0.42rem 0.8rem;
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}
.leaf-agent-close:hover { color: rgb(var(--foreground)); border-color: rgb(var(--foreground) / 0.25); }
.leaf-agent-log {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 1rem 1.1rem 1.2rem;
  background:
    radial-gradient(circle at 100% 0%, rgb(var(--primary) / 0.05), transparent 42%),
    rgb(var(--background) / 0.4);
  scrollbar-width: thin;
}
.leaf-agent-message {
  max-width: 86%;
  padding: 0.68rem 0.86rem;
  border-radius: 16px;
  font-size: 0.9rem;
  line-height: 1.58;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.leaf-agent-message-assistant {
  align-self: flex-start;
  background: rgb(var(--card));
  border: 1px solid rgb(var(--border));
  border-bottom-left-radius: 5px;
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.035);
}
.leaf-agent-message-user {
  align-self: flex-end;
  background: rgb(var(--accent, 116 198 240));
  color: rgb(var(--accent-foreground, 23 42 56));
  border-bottom-right-radius: 5px;
}
.leaf-agent-message-error {
  align-self: stretch;
  max-width: 100%;
  color: rgb(185 28 28);
  background: rgb(254 226 226 / 0.72);
  border: 1px solid rgb(248 113 113 / 0.35);
  font-size: 0.84rem;
}
.leaf-agent-plan {
  align-self: stretch;
  padding: 0.65rem 0.8rem;
  border: 1px dashed rgb(var(--border));
  border-radius: 14px;
  background: rgb(var(--card) / 0.56);
  font-size: 0.8rem;
}
.leaf-agent-plan-label {
  display: block;
  margin-bottom: 0.28rem;
  color: rgb(var(--muted-foreground));
  font-size: 0.72rem;
  letter-spacing: 0.08em;
}
.leaf-agent-plan-list {
  margin: 0;
  padding-left: 1.25rem;
  color: rgb(var(--muted-foreground));
  line-height: 1.55;
}
.leaf-agent-tool {
  display: flex;
  align-items: flex-start;
  gap: 0.45rem;
  align-self: stretch;
  padding: 0.12rem 0.2rem;
  color: rgb(var(--muted-foreground));
  font-size: 0.76rem;
  line-height: 1.45;
}
.leaf-agent-tool-mark {
  flex: none;
  width: 1.1rem;
  height: 1.1rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 0.05rem;
  border-radius: 999px;
  background: rgb(34 197 94 / 0.14);
  color: rgb(21 128 61);
  font-size: 0.66rem;
  font-weight: 700;
}
.leaf-agent-tool-failed .leaf-agent-tool-mark {
  background: rgb(239 68 68 / 0.13);
  color: rgb(185 28 28);
}
.leaf-agent-tool-body { min-width: 0; display: flex; flex-direction: column; gap: 0.08rem; }
.leaf-agent-tool-body strong { color: rgb(var(--foreground)); font-size: 0.78rem; font-weight: 600; }
.leaf-agent-tool-detail { overflow-wrap: anywhere; }
.leaf-agent-thinking {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  align-self: flex-start;
  padding: 0.3rem 0.6rem;
  border-radius: 999px;
  background: rgb(var(--card));
  border: 1px solid rgb(var(--border));
  color: rgb(var(--muted-foreground));
  font-size: 0.76rem;
}
.leaf-agent-spinner {
  width: 0.72rem;
  height: 0.72rem;
  border-radius: 999px;
  border: 2px solid rgb(var(--primary) / 0.2);
  border-top-color: rgb(var(--primary));
  animation: leaf-agent-spin 700ms linear infinite;
}
.leaf-agent-confirm {
  align-self: stretch;
  padding: 0.8rem;
  border: 1px solid rgb(245 158 11 / 0.45);
  border-radius: 16px;
  background: rgb(255 251 235 / 0.86);
  color: rgb(120 53 15);
}
@media (prefers-color-scheme: dark) {
  .leaf-agent-confirm { background: rgb(69 26 3 / 0.34); color: rgb(253 230 138); }
}
.leaf-agent-confirm-title { display: block; font-size: 0.9rem; }
.leaf-agent-confirm-detail {
  margin: 0.3rem 0 0.65rem;
  font-size: 0.8rem;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.leaf-agent-confirm-actions { display: flex; justify-content: flex-end; gap: 0.5rem; }
.leaf-agent-button {
  border: 1px solid rgb(var(--border));
  background: rgb(var(--card));
  color: rgb(var(--foreground));
  border-radius: 999px;
  padding: 0.42rem 0.9rem;
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.leaf-agent-button:disabled { opacity: 0.55; cursor: default; }
.leaf-agent-button-danger {
  border-color: transparent;
  background: rgb(220 38 38);
  color: white;
}
.leaf-agent-composer {
  display: flex;
  align-items: flex-end;
  gap: 0.55rem;
  padding: 0.75rem 0.9rem calc(0.8rem + env(safe-area-inset-bottom));
  border-top: 1px solid rgb(var(--border));
  background: rgb(var(--card));
}
.leaf-agent-input {
  flex: 1;
  min-height: 2.7rem;
  max-height: 9rem;
  resize: none;
  border: 1px solid rgb(var(--border));
  border-radius: 16px;
  background: rgb(var(--background) / 0.65);
  color: rgb(var(--foreground));
  padding: 0.62rem 0.75rem;
  font: inherit;
  font-size: 0.9rem;
  line-height: 1.45;
  outline: none;
}
.leaf-agent-input:focus {
  border-color: rgb(var(--primary) / 0.55);
  box-shadow: 0 0 0 3px rgb(var(--primary) / 0.12);
}
.leaf-agent-input:disabled { opacity: 0.7; }
.leaf-agent-controls { display: flex; flex-direction: column; gap: 0.35rem; }
.leaf-agent-send,
.leaf-agent-stop {
  border: 1px solid transparent;
  border-radius: 14px;
  padding: 0.58rem 0.82rem;
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
}
.leaf-agent-send { background: rgb(var(--accent, 116 198 240)); color: rgb(var(--accent-foreground, 23 42 56)); }
.leaf-agent-send:disabled { opacity: 0.5; cursor: default; }
.leaf-agent-stop {
  background: rgb(var(--muted));
  color: rgb(var(--muted-foreground));
  border-color: rgb(var(--border));
}
.leaf-agent-stop[hidden] { display: none; }
@keyframes leaf-agent-rise {
  from { opacity: 0; transform: translateY(18px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes leaf-agent-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .leaf-agent-panel, .leaf-agent-spinner { animation: none; }
}
`
