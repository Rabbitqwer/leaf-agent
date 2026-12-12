/**
 * Leaf Agent 第三方插件基础模板。
 *
 * 只使用宿主的基础能力：ctx.ui 挂载界面、ctx.storage 读写笔记。
 * 不依赖 React、cordis 运行时或任何构建期之外的包。
 */

interface Note {
  readonly id: string
  readonly title: string
  readonly content: string
  readonly createdAt: string
  readonly updatedAt: string
}

interface StorageLike {
  getNotes(): Promise<readonly Note[]>
  createNote(input: { title: string; content: string }, folder?: string): Promise<Note>
}

interface UiService {
  registerMount(
    target: string | HTMLElement,
    render: (container: HTMLElement) => void | (() => void),
    options?: { publicStyles?: boolean },
  ): unknown
}

interface PluginContext {
  readonly ui?: UiService
  get?(name: string): unknown
  readonly reflect?: { get(name: string): unknown }
  effect?(setup: () => void | (() => void)): unknown
  on?(event: string, listener: (...args: unknown[]) => void): unknown
  [key: string]: unknown
}

type Settings = {
  title?: unknown
  showCreate?: unknown
  folder?: unknown
}

function text(value: unknown, fallback: string, max = 80): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, content?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (content !== undefined) node.textContent = content
  return node
}

export default function basicTemplatePlugin(ctx: PluginContext, config: Settings = {}): void {
  const title = text(config.title, '基础模板')
  const showCreate = config.showCreate !== false && config.showCreate !== 'false'
  const folder = text(config.folder ?? '', '')
  const ui = ctx.ui
  if (!ui) {
    console.warn('[basic] 宿主没有提供 ctx.ui，跳过界面注册')
    return
  }

  // Cordis 4 不允许直接读未 inject 的服务属性（ctx.storage 会抛错）。
  // 第三方入口没有声明 inject 时，用 ctx.get() 或 ctx.reflect.get() 惰性取服务。
  const storage = (): StorageLike | undefined => {
    try {
      const value = ctx.get?.('storage')
      if (value) return value as StorageLike
    } catch {
      // Fall through to reflect.
    }
    try {
      return (ctx.reflect?.get('storage') as StorageLike | undefined) ?? undefined
    } catch {
      return undefined
    }
  }

  ui.registerMount('home-top', container => {
    container.classList.add('leaf-ui-card')
    container.dataset.basicTemplate = '1'

    const heading = element('strong', 'leaf-ui-title', title)
    const count = element('span', 'leaf-ui-text', '正在读取笔记…')
    const row = element('div', 'leaf-ui-row')
    const create = element('button', 'leaf-ui-button', '新建快速笔记')
    create.type = 'button'
    create.dataset.variant = 'primary'
    row.append(create)

    if (!showCreate) create.hidden = true
    container.append(heading, count, row)

    let disposed = false

    const refresh = async () => {
      const store = storage()
      if (!store) {
        count.textContent = '笔记存储不可用'
        return
      }
      try {
        const notes = await store.getNotes()
        if (!disposed) count.textContent = `当前共有 ${notes.length} 条笔记`
      } catch (error) {
        if (!disposed) count.textContent = `读取失败：${error instanceof Error ? error.message : String(error)}`
      }
    }

    const createNote = async () => {
      const store = storage()
      if (!store) {
        count.textContent = '笔记存储不可用'
        return
      }
      const now = new Date()
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      create.disabled = true
      try {
        await store.createNote(
          { title: `快速笔记 ${stamp}`, content: `由「${title}」插件创建。\n\n` },
          folder || undefined,
        )
        await refresh()
      } catch (error) {
        count.textContent = `新建失败：${error instanceof Error ? error.message : String(error)}`
      } finally {
        create.disabled = false
      }
    }

    const onCreate = () => { void createNote() }
    create.addEventListener('click', onCreate)
    void refresh()

    // 笔记变化时刷新计数；监听随插件卸载一起释放。
    let off: (() => void) | undefined
    try {
      const value = ctx.on?.('notes:updated', () => { void refresh() })
      if (typeof value === 'function') {
        const unsubscribe = value as () => void
        if (ctx.effect) ctx.effect(() => () => unsubscribe())
        else off = unsubscribe
      }
    } catch {
      // 事件名不存在时保持静态计数。
    }

    return () => {
      disposed = true
      create.removeEventListener('click', onCreate)
      off?.()
    }
  }, { publicStyles: true })
}
