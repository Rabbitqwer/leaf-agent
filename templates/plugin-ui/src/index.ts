/**
 * Leaf Agent 界面 / 主题模板。
 *
 * 演示三件事：
 * 1. 在多个便捷位置注册 DOM 卡片（位置只是便利入口，不是白名单）。
 * 2. 用样式表资源 + CSS 变量做主题，不污染其它插件。
 * 3. 可选地覆盖宿主全局强调色，并在停用时恢复。
 */

const PLUGIN_ID = 'com.example.ui-kit'

interface PluginContext {
  readonly ui?: {
    registerMount(
      target: string | HTMLElement,
      render: (container: HTMLElement) => void | (() => void),
      options?: { publicStyles?: boolean },
    ): unknown
  }
  readonly plugins?: {
    assetUrl?(id: string, path: string): Promise<string | undefined>
  }
  effect?(setup: () => void | (() => void)): unknown
  [key: string]: unknown
}

interface Settings {
  accent?: unknown
  radius?: unknown
  previewText?: unknown
  globalTint?: unknown
}

const ACCENTS: Record<string, string> = {
  blue: '116 198 240',
  pink: '244 114 182',
  mint: '94 219 164',
  violet: '167 139 250',
}

const LABELS: Record<string, string> = {
  blue: '天蓝',
  pink: '樱粉',
  mint: '薄荷',
  violet: '紫罗兰',
}

function pickAccent(value: unknown): string {
  return typeof value === 'string' && ACCENTS[value] ? value : 'blue'
}

function pickRadius(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? Math.min(30, Math.max(8, Math.round(numeric))) : 18
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, content?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (content !== undefined) node.textContent = content
  return node
}

export default async function uiKitPlugin(ctx: PluginContext, config: Settings = {}): Promise<void> {
  const accentKey = pickAccent(config.accent)
  const accent = ACCENTS[accentKey]
  const radius = pickRadius(config.radius)
  const previewText = typeof config.previewText === 'string' && config.previewText.trim()
    ? config.previewText.trim().slice(0, 160)
    : '这是一张由界面模板生成的卡片。'
  const globalTint = config.globalTint === true || config.globalTint === 'true'

  // 1. 安装插件包内的样式表。style.css 在 plugin.json 的 assets 中声明。
  let href: string | undefined
  try {
    href = await ctx.plugins?.assetUrl?.(PLUGIN_ID, 'style.css')
  } catch {
    href = undefined
  }
  if (href && ctx.effect) {
    ctx.effect(() => {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = href as string
      link.dataset.uiKit = 'style'
      document.head.append(link)
      return () => link.remove()
    })
  }

  // 2. 可选：覆盖宿主的全局强调色变量。变量是 RGB 三元组，例如 116 198 240。
  if (globalTint && ctx.effect) {
    const root = document.documentElement
    const previous = root.style.getPropertyValue('--accent')
    ctx.effect(() => {
      root.style.setProperty('--accent', accent)
      return () => {
        if (previous) root.style.setProperty('--accent', previous)
        else root.style.removeProperty('--accent')
      }
    })
  }

  const ui = ctx.ui
  if (!ui) {
    console.warn('[ui-kit] 宿主没有提供 ctx.ui')
    return
  }

  const buildCard = (container: HTMLElement, compact: boolean, note?: string) => {
    container.classList.add('leaf-kit-card')
    container.style.setProperty('--kit-accent', accent)
    container.style.setProperty('--kit-radius', `${radius}px`)
    container.dataset.accent = accentKey

    const badge = element('span', 'leaf-kit-badge', LABELS[accentKey])
    const title = element('strong', 'leaf-kit-title', '界面模板')
    const head = element('div', 'leaf-kit-head')
    head.append(title, badge)

    const text = element('p', 'leaf-kit-text', previewText)
    container.append(head, text)

    if (!compact) {
      const action = element('button', 'leaf-kit-button', '点我换数字')
      action.type = 'button'
      let count = 0
      action.addEventListener('click', () => {
        count += 1
        action.textContent = `已点击 ${count} 次`
      })
      container.append(action)
    }

    if (note) container.append(element('span', 'leaf-kit-note', note))
    return () => {
      container.style.removeProperty('--kit-accent')
      container.style.removeProperty('--kit-radius')
    }
  }

  ui.registerMount('home-top', container => buildCard(container, false), { publicStyles: false })
  ui.registerMount('sidebar-extra', container => buildCard(container, true, '侧边栏位置'), { publicStyles: false })
  ui.registerMount('settings-top', container => buildCard(container, true, '设置页位置'), { publicStyles: false })
}
