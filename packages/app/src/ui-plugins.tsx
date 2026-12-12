import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { DomSlot, useCordis, type UIPlacement } from '@leaf-agent/core'
import { AI_PROTOCOLS, AI_PROVIDER_PRESETS, type AIProtocol } from '@leaf-agent/plugin-ai-gateway'
import { aiGateway, type AIGatewayProviderInput, type AIGatewayProviderView } from './ai-gateway.js'
import {
  type BuiltinPluginStatus, type BuiltinPluginView, type InstalledPluginInfo,
  PLUGIN_CATEGORIES, type PluginService, type PluginSettingField,
  type PluginPermissionKey, type PluginPermissionInfo,
  type PluginSettingOption, type PluginSettingValue, type PluginSettings,
  resolvePermissions,
} from './plugin-manager.js'
import { ConfirmDialog } from './ui-sheet.js'
import {
  ChevronRightIcon, EyeIcon, FilePlusIcon, GatewayIcon, PaletteIcon,
  PluginIcon, PlusIcon, SettingsIcon, ShieldIcon, SwitchIcon, TrashIcon,
} from './icons.js'

export type PluginsView = 'menu' | 'appearance' | 'gateway' | 'builtin' | 'third' | 'shizuku' | 'slots'

type PermissionStatus = 'unavailable' | 'denied' | 'granted'
type ScreenStatus = 'off' | 'checking' | PermissionStatus

const builtinStatus: Record<BuiltinPluginStatus, string> = {
  active: '运行中',
  'on-demand': '按需加载',
  available: '内置可用',
  config: '需要配置',
}

const helpText = `插件包结构（zip）
plugin.json
index.js
style.css

plugin.json 示例
{
  "id": "com.example.hello",
  "name": "示例插件",
  "version": "1.0.0",
  "category": "工具",
  "main": "index.js",
  "assets": ["style.css"],
  "settings": [
    { "key": "greeting", "label": "提示文字", "type": "text" }
  ]
}`

function said(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请重试'
}

function groupsOf<T>(items: readonly T[], category: (item: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = category(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  const order = PLUGIN_CATEGORIES as readonly string[]
  return [...groups].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
}

type SettingsTarget = {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly category: string
  readonly description: string
  readonly author?: string
  readonly kind: 'builtin' | 'third'
  readonly permissions: readonly PluginPermissionKey[]
  readonly fields: readonly PluginSettingField[]
  readonly values: PluginSettings
}

export function PluginsPanel({ view, onView, onToast, query }: {
  view: PluginsView
  onView: (view: PluginsView) => void
  onToast: (message: string) => void
  query: string
}) {
  const ctx = useCordis()
  const service = ctx.plugins
  if (!service) {
    return <section className="plugins-page" aria-label="插件管理">
      <p className="plugin-empty" role="status">插件服务尚未就绪。</p>
    </section>
  }
  return <Plugins service={service} view={view} onView={onView} onToast={onToast} query={query} />
}

function Plugins({ service, view, onView, onToast, query }: {
  service: PluginService
  view: PluginsView
  onView: (view: PluginsView) => void
  onToast: (message: string) => void
  query: string
}) {
  const snapshot = useSyncExternalStore(service.subscribe, service.snapshot, service.snapshot)
  const ctx = useCordis()
  const placements = useSyncExternalStore(ctx.ui.subscribe, () => ctx.ui.placements, () => ctx.ui.placements)
  const [url, setUrl] = useState('')
  const [installing, setInstalling] = useState<'url' | 'file' | null>(null)
  const [busy, setBusy] = useState<{ id: string; action: 'enable' | 'disable' | 'close' } | null>(null)
  const [removeTarget, setRemoveTarget] = useState<InstalledPluginInfo | null>(null)
  const [infoTarget, setInfoTarget] = useState<SettingsTarget | null>(null)
  const [settingsTarget, setSettingsTarget] = useState<SettingsTarget | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const working = installing !== null || busy !== null
  const term = query.trim().toLowerCase()
  const matching = (text: string) => !term || text.toLowerCase().includes(term)
  const themePlugin = snapshot.builtins.find(plugin => plugin.id === 'leaf.theme.default')
  const shizukuPlugin = snapshot.builtins.find(plugin => plugin.id === 'leaf.native.shizuku')
  const gatewayPlugin = snapshot.builtins.find(plugin => plugin.id === 'leaf.ai.gateway')

  function openInfo(target: SettingsTarget) {
    setInfoTarget(target)
  }

  function openSettings(target: SettingsTarget) {
    setSettingsTarget(target)
  }

  async function saveSettings(target: SettingsTarget, values: Record<string, PluginSettingValue>) {
    if (target.kind === 'builtin') await service.updateBuiltinSettings(target.id, values)
    else await service.updateSettings(target.id, values)
    onToast(`已保存「${target.name}」的设置`)
    setSettingsTarget(null)
  }

  async function installFromUrl() {
    if (!url.trim() || working) return
    setInstalling('url')
    try {
      const item = await service.installFromUrl(url)
      setUrl('')
      onToast(`已安装「${item.manifest.name}」，默认停用`)
    } catch (error) {
      onToast(said(error))
    } finally {
      setInstalling(null)
    }
  }

  async function installFromFile(file: File | undefined) {
    if (!file || working) return
    setInstalling('file')
    try {
      const item = await service.installFromFile(file)
      onToast(`已安装「${item.manifest.name}」，默认停用`)
    } catch (error) {
      onToast(said(error))
    } finally {
      if (fileInput.current) fileInput.current.value = ''
      setInstalling(null)
    }
  }

  async function toggleThird(item: InstalledPluginInfo) {
    if (working) return
    const id = item.manifest.id
    const action = item.enabled ? 'disable' : 'enable'
    setBusy({ id, action })
    try {
      if (action === 'enable') {
        await service.enable(id)
        onToast(`已启用「${item.manifest.name}」`)
      } else {
        await service.disable(id)
        onToast(`已停用「${item.manifest.name}」`)
      }
    } catch (error) {
      onToast(said(error))
    } finally {
      setBusy(null)
    }
  }

  async function toggleBuiltin(plugin: BuiltinPluginView) {
    if (working) return
    const id = plugin.id
    const active = plugin.active || plugin.enabled
    setBusy({ id, action: active ? 'close' : 'enable' })
    try {
      if (active) {
        await service.disableBuiltin(id)
        onToast(`已关闭「${plugin.name}」`)
      } else {
        await service.enableBuiltin(id)
        onToast(`已启用「${plugin.name}」`)
      }
    } catch (error) {
      onToast(said(error))
    } finally {
      setBusy(null)
    }
  }

  if (view === 'menu') {
    const entries = [
      {
        key: 'gateway' as const,
        title: 'AI 网关',
        note: gatewayPlugin?.active ? '运行中' : '接入模型服务商',
        icon: <GatewayIcon size={20} />,
      },
      {
        key: 'appearance' as const,
        title: '外观',
        note: '主题色与图标色调',
        icon: <PaletteIcon size={20} />,
      },
      {
        key: 'builtin' as const,
        title: '内置插件',
        note: `${snapshot.builtins.length} 个`,
        icon: <PluginIcon size={20} />,
      },
      {
        key: 'third' as const,
        title: '第三方插件',
        note: snapshot.installed.length ? `已安装 ${snapshot.installed.length} 个` : '未安装',
        icon: <FilePlusIcon size={20} />,
      },
      {
        key: 'slots' as const,
        title: '界面插槽',
        note: placements.length ? `${placements.length} 个可放置位置` : '暂无可放置位置',
        icon: <SwitchIcon size={20} />,
      },
      {
        key: 'shizuku' as const,
        title: 'Shizuku 授权',
        note: shizukuPlugin?.active ? '系统服务已启用' : '系统级权限授权',
        icon: <ShieldIcon size={20} />,
      },
    ].filter(item => matching(`${item.title} ${item.note}`))
    return <section className="settings-menu" aria-label="设置">
      {entries.map(item => <button key={item.key} type="button" className="settings-entry" onClick={() => onView(item.key)}>
        <span className="settings-entry-icon" aria-hidden="true">{item.icon}</span>
        <span className="settings-entry-copy">
          <strong>{item.title}</strong>
          <small>{item.note}</small>
        </span>
        <ChevronRightIcon size={18} />
      </button>)}
      {!entries.length && <p className="plugin-empty">没有匹配的设置项。</p>}
    </section>
  }

  if (view === 'appearance') {
    return <AppearancePanel plugin={themePlugin} onSave={values => service.updateBuiltinSettings('leaf.theme.default', values)}
      onToast={onToast} />
  }

  if (view === 'gateway') {
    return <GatewayPanel service={service} gatewayPlugin={gatewayPlugin} onToast={onToast} />
  }

  if (view === 'shizuku') {
    return <ShizukuPanel service={service} shizuku={shizukuPlugin} onToast={onToast} />
  }

  if (view === 'builtin') {
    const items = snapshot.builtins.filter(plugin => matching(`${plugin.name} ${plugin.description} ${plugin.category}`))
    return <section className="plugins-page" aria-label="内置插件">
      {groupsOf(items, plugin => plugin.category).map(([category, group]) => (
        <section className="plugin-group" key={category} aria-label={`${category}插件`}>
          <h2>{category}<small>{group.length}</small></h2>
          {group.map(plugin => <BuiltinRow key={plugin.id} plugin={plugin}
            busy={busy?.id === plugin.id ? busy.action : undefined}
            disabled={working}
            onToggle={() => void toggleBuiltin(plugin)}
            onInfo={() => openInfo({
              id: plugin.id,
              name: plugin.name,
              version: plugin.version,
              category: plugin.category,
              description: plugin.description,
              author: plugin.author,
              kind: 'builtin',
              permissions: plugin.permissions ?? [],
              fields: plugin.settings ?? [],
              values: plugin.values,
            })}
            onSettings={() => openSettings({
              id: plugin.id,
              name: plugin.name,
              version: plugin.version,
              category: plugin.category,
              description: plugin.description,
              author: plugin.author,
              kind: 'builtin',
              permissions: plugin.permissions ?? [],
              fields: plugin.settings ?? [],
              values: plugin.values,
            })} />)}
        </section>
      ))}
      {!items.length && <p className="plugin-empty">没有匹配的内置插件。</p>}
      {infoTarget && <PluginInfoDialog key={`info:${infoTarget.id}`} target={infoTarget}
        onClose={() => setInfoTarget(null)} />}
      {settingsTarget && <PluginSettingsDialog key={settingsTarget.id} target={settingsTarget}
        onCancel={() => setSettingsTarget(null)}
        onSave={values => saveSettings(settingsTarget, values)} />}
    </section>
  }

  if (view === 'slots') return <SlotsPanel />

  const installed = snapshot.installed.filter(item => matching(`${item.manifest.name} ${item.manifest.description} ${item.manifest.category}`))
  return <section className="plugins-page" aria-label="第三方插件">
    {!term && <section className="plugin-install" aria-label="安装第三方插件">
      <h2>安装插件包</h2>
      <p>粘贴 GitHub 仓库、插件目录或 .zip 下载链接，或从本机选择 .zip 文件。GitHub 会直接读取 plugin.json、入口和资源文件，安装后需要手动启用。</p>
      <form className="plugin-install-row" onSubmit={event => { event.preventDefault(); void installFromUrl() }}>
        <input type="url" inputMode="url" aria-label="插件地址" placeholder="https://github.com/owner/repo"
          value={url} onInput={event => setUrl(event.currentTarget.value)} disabled={working} />
        <button type="submit" className="solid-button" disabled={working || !url.trim()}>
          {installing === 'url' ? '安装中…' : '安装'}
        </button>
      </form>
      <input ref={fileInput} type="file" accept=".zip,application/zip" aria-label="选择插件包" hidden
        onChange={event => { const file = event.currentTarget.files?.[0]; void installFromFile(file) }} />
      <button type="button" className="ghost-button" disabled={working} onClick={() => fileInput.current?.click()}>
        <FilePlusIcon size={18} />{installing === 'file' ? '读取中…' : '从文件安装'}
      </button>
      <details className="plugin-help">
        <summary>插件包格式</summary>
        <p>本机安装只接受 zip；GitHub 安装会直接读取 plugin.json、main 入口、style.css 和 assets 中列出的文件。入口必须已打包为单文件，其他资源可通过 <code>ctx.plugins.assetUrl(id, path)</code> 作为 Blob 读取。</p>
        <pre>{helpText}</pre>
      </details>
      <p className="plugin-warning">第三方插件与主程序共享同一个 JavaScript 环境，可以读写工作区数据。只安装你信任的插件。</p>
      <p className="plugin-slot-hint">
        插件界面可以放到
        <button type="button" className="link-button" onClick={() => onView('slots')}>固定界面位置</button>
        ，并可选用宿主的公共 CSS 样式。
      </p>
    </section>}

    {installed.length
      ? groupsOf(installed, item => item.manifest.category).map(([category, items]) => (
        <section className="plugin-group" key={category} aria-label={`${category}插件`}>
          <h2>{category}<small>{items.length}</small></h2>
          {items.map(item => <InstalledRow key={item.manifest.id} item={item}
            busy={busy?.id === item.manifest.id ? busy.action : undefined}
            disabled={working}
            onToggle={() => void toggleThird(item)}
            onRemove={() => setRemoveTarget(item)}
            onInfo={() => openInfo({
              id: item.manifest.id,
              name: item.manifest.name,
              version: item.manifest.version,
              category: item.manifest.category,
              description: item.manifest.description,
              author: item.manifest.author,
              kind: 'third',
              permissions: item.permissions,
              fields: item.manifest.settings,
              values: item.settings,
            })}
            onSettings={() => openSettings({
              id: item.manifest.id,
              name: item.manifest.name,
              version: item.manifest.version,
              category: item.manifest.category,
              description: item.manifest.description,
              author: item.manifest.author,
              kind: 'third',
              permissions: item.permissions,
              fields: item.manifest.settings,
              values: item.settings,
            })} />)}
        </section>
      ))
      : <p className="plugin-empty">{term ? '没有匹配的第三方插件。' : '还没有安装第三方插件。安装后默认停用，手动启用后才会启动。'}</p>}

    <ConfirmDialog open={Boolean(removeTarget)} title="卸载插件"
      message={`确定要卸载「${removeTarget?.manifest.name ?? ''}」吗？插件包和启用状态都会从本机删除。`}
      confirmLabel="卸载"
      onCancel={() => setRemoveTarget(null)}
      onConfirm={async () => {
        if (!removeTarget) return
        const target = removeTarget
        try {
          await service.uninstall(target.manifest.id)
          setRemoveTarget(null)
          onToast(`已卸载「${target.manifest.name}」`)
        } catch (error) {
          onToast(said(error))
        }
      }} />
    {infoTarget && <PluginInfoDialog key={`info:${infoTarget.id}`} target={infoTarget}
      onClose={() => setInfoTarget(null)} />}
    {settingsTarget && <PluginSettingsDialog key={settingsTarget.id} target={settingsTarget}
      onCancel={() => setSettingsTarget(null)}
      onSave={values => saveSettings(settingsTarget, values)} />}
  </section>
}

function SlotsPanel() {
  const ctx = useCordis()
  const ui = ctx.ui
  const placements = useSyncExternalStore(ui.subscribe, () => ui.placements, () => ui.placements)
  return <section className="plugins-page slots-page" aria-label="界面插槽">
    <section className="plugin-install" aria-label="界面插槽说明">
      <h2>界面插槽</h2>
      <p>下列位置由 App 固定提供，第三方插件在自己的入口代码里调用 <code>ctx.ui.registerMount(name, render)</code> 注册 DOM 内容，不需要在设置里手动添加。注册会随插件卸载自动清理；<code>render</code> 返回的函数在界面移除时调用。</p>
      <p>这些只是<strong>便捷位置，不是白名单</strong>：插件也可以把任意 <code>HTMLElement</code> 作为第一个参数传给 <code>registerMount</code>，或用 <code>ctx.effect</code> 完全自行管理任意 DOM 位置。</p>
      <p>传入 <code>{'{ publicStyles: true }'}</code> 可选用宿主公共样式，使用 <code>.leaf-ui-card</code>、<code>.leaf-ui-title</code>、<code>.leaf-ui-text</code>、<code>.leaf-ui-button</code> 等类。此页只读，用于查看位置与当前占用情况。</p>
      <pre>{`ctx.ui.registerMount('home-top', box => {
  box.classList.add('leaf-ui-card')
  box.textContent = '来自插件的内容'
}, { publicStyles: true })`}</pre>
    </section>
    {placements.map(placement => <SlotCard key={placement.name} placement={placement} />)}
    {!placements.length && <p className="plugin-empty">宿主还没有注册界面位置。</p>}
  </section>
}

function SlotCard({ placement }: { placement: UIPlacement }) {
  const ctx = useCordis()
  const ui = ctx.ui
  const snapshot = () => ui.getMounts(placement.name)
  const mounts = useSyncExternalStore(ui.subscribe, snapshot, snapshot)
  return <article className="slot-card">
    <header>
      <strong>{placement.label}</strong>
      <code>{placement.name}</code>
    </header>
    <p>{placement.description}</p>
    <small>{mounts.length ? `当前 ${mounts.length} 个插件界面` : '当前没有插件使用'}</small>
  </article>
}

/** Settings exist when the manifest declares fields or the plugin mounts custom settings. */
function useHasPluginSettings(id: string, hasFields: boolean): boolean {
  const ctx = useCordis()
  const mounted = useSyncExternalStore(
    ctx.ui.subscribe,
    () => ctx.ui.getMounts(`plugin-settings:${id}`).length + ctx.ui.getSlot(`plugin-settings:${id}`).length,
    () => 0,
  )
  return hasFields || mounted > 0
}

function BuiltinRow({ plugin, busy, disabled, onToggle, onInfo, onSettings }: {
  plugin: BuiltinPluginView
  busy?: 'enable' | 'disable' | 'close'
  disabled: boolean
  onToggle: () => void
  onInfo: () => void
  onSettings: () => void
}) {
  const closable = Boolean(plugin.runtime)
  const hasSettings = useHasPluginSettings(plugin.id, Boolean(plugin.settings?.length))
  const active = plugin.active || plugin.enabled
  const status = plugin.runtime
    ? (plugin.active ? '运行中' : plugin.enabled ? '等待服务' : '已停用')
    : builtinStatus[plugin.status]
  return <article className={`plugin-row compact${active && plugin.runtime ? ' enabled' : ''}`} aria-busy={Boolean(busy)}>
    <button type="button" className="plugin-main" onClick={onInfo} aria-label={`查看 ${plugin.name} 简介`}>
      <span className="plugin-icon" aria-hidden="true"><PluginIcon size={20} /></span>
      <span className="plugin-copy">
        <span className="plugin-title">
          <strong>{plugin.name}</strong>
          <span className="plugin-version">v{plugin.version}</span>
          <span className={`plugin-status ${plugin.runtime ? (plugin.active ? 'active' : '') : plugin.status}`}>{status}</span>
        </span>
        <span className="plugin-summary">{plugin.description}</span>
        {plugin.error && <span className="plugin-error" role="status">启动失败：{plugin.error}</span>}
      </span>
    </button>
    {(hasSettings || closable) && <div className="plugin-actions">
      {hasSettings && <button type="button" className="plugin-gear" aria-label={`${plugin.name}设置`}
        disabled={disabled} onClick={onSettings}><SettingsIcon size={17} /></button>}
      {closable && <button type="button" role="switch" className="plugin-switch"
        aria-checked={active} aria-label={`${active ? '关闭' : '启用'} ${plugin.name}`}
        disabled={disabled} onClick={onToggle} />}
    </div>}
  </article>
}

function InstalledRow({ item, busy, disabled, onToggle, onRemove, onInfo, onSettings }: {
  item: InstalledPluginInfo
  busy?: 'enable' | 'disable' | 'close'
  disabled: boolean
  onToggle: () => void
  onRemove: () => void
  onInfo: () => void
  onSettings: () => void
}) {
  const name = item.manifest.name
  const hasSettings = useHasPluginSettings(item.manifest.id, item.manifest.settings.length > 0)
  return <article className={`plugin-row third compact${item.enabled ? ' enabled' : ''}`} aria-busy={Boolean(busy)}>
    <button type="button" className="plugin-main" onClick={onInfo} aria-label={`查看 ${name} 简介`}>
      <span className="plugin-icon" aria-hidden="true"><PluginIcon size={20} /></span>
      <span className="plugin-copy">
        <span className="plugin-title">
          <strong>{name}</strong>
          <span className="plugin-version">v{item.manifest.version}</span>
        </span>
        <span className="plugin-summary">{item.manifest.description || '这个插件没有提供说明。'}</span>
        {item.error && <span className="plugin-error" role="status">启动失败：{item.error}</span>}
      </span>
    </button>
    <div className="plugin-actions">
      {hasSettings && <button type="button" className="plugin-gear" aria-label={`${name}设置`}
        disabled={disabled} onClick={onSettings}><SettingsIcon size={17} /></button>}
      <button type="button" role="switch" className="plugin-switch"
        aria-checked={item.enabled} aria-label={`${item.enabled ? '停用' : '启用'} ${name}`}
        disabled={disabled}
        onClick={onToggle} />
      <button type="button" className="icon-button plugin-remove" aria-label={`卸载 ${name}`}
        disabled={disabled} onClick={onRemove}><TrashIcon size={18} /></button>
    </div>
  </article>
}

function dynamicOptions(
  field: PluginSettingField,
  draft: Record<string, PluginSettingValue>,
  providers: readonly AIGatewayProviderView[],
): readonly PluginSettingOption[] {
  if (field.source === 'ai-providers') {
    return providers.map(provider => ({ label: provider.name, value: provider.id }))
  }
  if (field.source === 'ai-models') {
    const parentId = field.dependsOn ? String(draft[field.dependsOn] ?? '') : ''
    const provider = providers.find(item => item.id === parentId)
    return (provider?.models ?? []).map(model => ({ label: model, value: model }))
  }
  return field.options ?? []
}

function SettingsFields({ fields, draft, disabled, onChange, providers = [] }: {
  fields: readonly PluginSettingField[]
  draft: Record<string, PluginSettingValue>
  disabled: boolean
  onChange: (key: string, value: PluginSettingValue) => void
  providers?: readonly AIGatewayProviderView[]
}) {
  return <div className="plugin-fields">
    {fields.map(field => field.type === 'boolean'
      ? <div className="plugin-check" key={field.key}>
        <span className="plugin-check-copy">
          <strong>{field.label}</strong>
          {field.description && <small>{field.description}</small>}
        </span>
        <button type="button" role="switch" className="plugin-switch"
          aria-checked={Boolean(draft[field.key])} aria-label={field.label} disabled={disabled}
          onClick={() => onChange(field.key, !draft[field.key])} />
      </div>
      : <label className="plugin-field" key={field.key}>
        <span>{field.label}</span>
        {field.type === 'select'
          ? (() => {
            const options = [...dynamicOptions(field, draft, providers)]
            const current = String(draft[field.key] ?? '')
            if (field.source && current && !options.some(option => option.value === current)) {
              options.unshift({ label: `${current}（不在当前列表）`, value: current })
            }
            return <select value={current} disabled={disabled}
              onChange={event => onChange(field.key, event.currentTarget.value)}>
              {field.source && <option value="">{field.source === 'ai-providers'
                ? (options.some(option => option.value) ? '选择 AI 服务' : '请先在 AI 网关添加服务')
                : (options.some(option => option.value) ? '选择模型' : '暂无模型，请到 AI 网关获取')}</option>}
              {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          })()
          : <input type={field.type === 'number' ? 'number' : 'text'}
            value={String(draft[field.key] ?? '')}
            placeholder={field.placeholder}
            min={field.min} max={field.max} step={field.step}
            maxLength={field.type === 'text' ? 2000 : undefined}
            disabled={disabled}
            onChange={event => {
              if (field.type === 'number') {
                const raw = event.currentTarget.value
                const next = raw === '' ? Number(field.default) : Number(raw)
                onChange(field.key, Number.isFinite(next) ? next : Number(field.default))
              } else {
                onChange(field.key, event.currentTarget.value)
              }
            }} />}
        {field.description && <small>{field.description}</small>}
      </label>)}
  </div>
}

function PluginInfoDialog({ target, onClose }: {
  target: SettingsTarget
  onClose: () => void
}) {
  const permissions = resolvePermissions(target.permissions)
  return <div className="dialog-layer">
    <button className="sheet-backdrop" aria-label="关闭" onClick={onClose} />
    <div className="dialog-card plugin-info-dialog" role="dialog" aria-modal="true"
      aria-label={`${target.name}简介`}>
      <header className="plugin-detail-head">
        <span className="plugin-icon" aria-hidden="true"><PluginIcon size={22} /></span>
        <div className="plugin-detail-heading">
          <h2>{target.name}</h2>
          <p>v{target.version} · {target.category} · {target.kind === 'builtin' ? '内置插件' : '第三方插件'}{target.author ? ` · ${target.author}` : ''}</p>
        </div>
      </header>
      <p className="plugin-detail-description">{target.description || '这个插件没有提供说明。'}</p>

      <section className="plugin-detail-block" aria-label="权限范围">
        <h3>权限范围</h3>
        {permissions.length
          ? <ul className="plugin-permission-list">
            {permissions.map(item => <li key={item.key}>
              <strong>{item.label}</strong>
              <span>{item.detail}</span>
            </li>)}
          </ul>
          : <p className="plugin-detail-empty">未检测到额外的系统权限，只使用宿主公开的界面与数据能力。</p>}
        <small>由 App 根据插件包内容自动检测，仅供参考；系统权限可在 Android 设置中随时撤回。</small>
      </section>

      <div className="dialog-actions">
        <button type="button" className="ghost-button" onClick={onClose}>关闭</button>
      </div>
    </div>
  </div>
}

function PluginSettingsDialog({ target, onCancel, onSave }: {
  target: SettingsTarget
  onCancel: () => void
  onSave: (values: Record<string, PluginSettingValue>) => Promise<void>
}) {
  const [draft, setDraft] = useState<Record<string, PluginSettingValue>>({ ...target.values })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const gateway = useSyncExternalStore(aiGateway.subscribe, aiGateway.snapshot, aiGateway.snapshot)
  const attempted = useRef(new Set<string>())
  const hasFields = target.fields.length > 0

  function update(key: string, value: PluginSettingValue) {
    setDraft(current => {
      const next = { ...current, [key]: value }
      for (const field of target.fields) {
        if (field.source === 'ai-models' && field.dependsOn === key) next[field.key] = ''
      }
      return next
    })
  }

  // Plugin settings can use `source: 'ai-models'`. Prime that list from the
  // provider's API once per dialog; the AI gateway page can be used to retry.
  useEffect(() => {
    for (const field of target.fields) {
      if (field.source !== 'ai-models' || !field.dependsOn) continue
      const providerId = String(draft[field.dependsOn] ?? '')
      if (!providerId || attempted.current.has(providerId)) continue
      const provider = gateway.providers.find(item => item.id === providerId)
      if (!provider || provider.models.length) continue
      attempted.current.add(providerId)
      void aiGateway.refreshModels(providerId).catch(() => {})
    }
  }, [draft, gateway, target.fields])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onSave(draft)
    } catch (reason) {
      setError(said(reason))
    } finally {
      setBusy(false)
    }
  }

  return <div className="dialog-layer">
    <button className="sheet-backdrop" aria-label="取消" onClick={() => { if (!busy) onCancel() }} />
    <form className="dialog-card plugin-settings-dialog" role="dialog" aria-modal="true"
      aria-label={`${target.name}设置`} onSubmit={submit}>
      <header className="plugin-detail-head">
        <span className="plugin-icon" aria-hidden="true"><PluginIcon size={22} /></span>
        <div className="plugin-detail-heading">
          <h2>{target.name}</h2>
          <p>v{target.version} · 插件设置</p>
        </div>
      </header>

      {hasFields && <section className="plugin-detail-block" aria-label="设置项">
        <SettingsFields fields={target.fields} draft={draft} disabled={busy} onChange={update}
          providers={gateway.providers} />
      </section>}

      <DomSlot name={`plugin-settings:${target.id}`} className="plugin-custom-settings" />

      {!hasFields && <p className="plugin-detail-empty">这个插件没有声明设置项；插件自定义的设置会显示在下方。</p>}

      {error && <p className="plugin-settings-error" role="status">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="ghost-button" disabled={busy} onClick={onCancel}>关闭</button>
        {hasFields && <button type="submit" className="solid-button" disabled={busy}>{busy ? '保存中…' : '保存设置'}</button>}
      </div>
    </form>
  </div>
}

function AppearancePanel({ plugin, onSave, onToast }: {
  plugin?: BuiltinPluginView
  onSave: (values: Record<string, PluginSettingValue>) => Promise<void>
  onToast: (message: string) => void
}) {
  const [draft, setDraft] = useState<Record<string, PluginSettingValue>>(plugin ? { ...plugin.values } : {})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (plugin) setDraft({ ...plugin.values })
  }, [plugin?.values]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!plugin) {
    return <section className="plugins-page" aria-label="外观">
      <p className="plugin-empty" role="status">主题插件尚未就绪。</p>
    </section>
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !plugin) return
    setBusy(true)
    setError('')
    try {
      await onSave(draft)
      onToast('外观已更新')
    } catch (reason) {
      setError(said(reason))
    } finally {
      setBusy(false)
    }
  }

  return <section className="plugins-page appearance-page" aria-label="外观">
    <form className="appearance-card" onSubmit={submit}>
      <header>
        <span className="settings-entry-icon" aria-hidden="true"><PaletteIcon size={20} /></span>
        <div>
          <h2>外观</h2>
          <p>调整主题色和图标色调，保存后立即生效。</p>
        </div>
      </header>
      <SettingsFields fields={plugin.settings ?? []} draft={draft} disabled={busy}
        onChange={(key, value) => setDraft(current => ({ ...current, [key]: value }))} />
      {error && <p className="plugin-settings-error" role="status">{error}</p>}
      <button type="submit" className="solid-button" disabled={busy}>{busy ? '保存中…' : '保存外观'}</button>
    </form>
  </section>
}

const protocolShort: Record<AIProtocol, string> = {
  'openai-chat': 'OpenAI Chat',
  'openai-responses': 'OpenAI Responses',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  ollama: 'Ollama',
  'azure-openai': 'Azure OpenAI',
}

function GatewayPanel({ service, gatewayPlugin, onToast }: {
  service: PluginService
  gatewayPlugin?: BuiltinPluginView
  onToast: (message: string) => void
}) {
  const snapshot = useSyncExternalStore(aiGateway.subscribe, aiGateway.snapshot, aiGateway.snapshot)
  const [editor, setEditor] = useState<{ provider?: AIGatewayProviderView } | null>(null)
  const [removeTarget, setRemoveTarget] = useState<AIGatewayProviderView | null>(null)
  const [busy, setBusy] = useState('')
  const active = gatewayPlugin?.active ?? false
  const enabled = gatewayPlugin?.enabled ?? false

  async function toggle() {
    if (!gatewayPlugin || busy) return
    setBusy('toggle')
    try {
      if (active || enabled) {
        await service.disableBuiltin('leaf.ai.gateway')
        onToast('AI 网关已停用')
      } else {
        if (!snapshot.providers.length) throw new Error('请先添加至少一个 AI 服务')
        await service.enableBuiltin('leaf.ai.gateway')
        onToast('AI 网关已启用')
      }
    } catch (error) {
      onToast(said(error))
    } finally {
      setBusy('')
    }
  }

  async function refresh(provider: AIGatewayProviderView) {
    if (busy) return
    setBusy(`models:${provider.id}`)
    try {
      const models = await aiGateway.refreshModels(provider.id)
      onToast(models.length
        ? `已连接「${provider.name}」，读取到 ${models.length} 个模型`
        : `已连接「${provider.name}」，服务没有返回模型；可在编辑中手动填写`)
    } catch (error) {
      onToast(said(error))
    } finally {
      setBusy('')
    }
  }

  async function save(input: AIGatewayProviderInput) {
    const id = aiGateway.saveProvider(input)
    setEditor(null)
    setBusy(`models:${id}`)
    try {
      const models = await aiGateway.refreshModels(id)
      onToast(models.length
        ? `AI 服务已保存，读取到 ${models.length} 个模型`
        : 'AI 服务已保存；服务没有返回模型，可手动填写模型名')
    } catch (error) {
      onToast(`AI 服务已保存，但获取模型失败：${said(error)}`)
    } finally {
      setBusy('')
    }
  }

  return <section className="plugins-page gateway-page" aria-label="AI 网关">
    <article className="gateway-card">
      <header>
        <span className="gateway-icon" aria-hidden="true"><GatewayIcon size={26} /></span>
        <div>
          <h2>AI 网关</h2>
          <p>把已配置的服务商提供给所有 AI 插件。插件只选择服务和模型，不再各自填写地址与密钥。</p>
        </div>
        <span className={`gateway-status${active ? ' on' : ''}`}>{active ? '运行中' : enabled ? '等待服务' : '未启用'}</span>
        <button type="button" role="switch" className="plugin-switch"
          aria-checked={active || enabled} aria-label={active || enabled ? '停用 AI 网关' : '启用 AI 网关'}
          disabled={Boolean(busy) || !gatewayPlugin} onClick={() => void toggle()} />
      </header>
      <div className="gateway-protocols" aria-label="支持的协议">
        {AI_PROTOCOLS.map(item => <span key={item.value}>{protocolShort[item.value]}</span>)}
      </div>
      <p className="gateway-note">密钥仅保存在本机应用存储中，不会上传到 Leaf-Agent；它会随请求直接发给你配置的服务商。明文 HTTP 仅允许本机或局域网地址。</p>
    </article>

    <section className="gateway-providers" aria-label="服务配置">
      <div className="gateway-section-head">
        <h2>服务配置<small>{snapshot.providers.length}</small></h2>
        <button type="button" className="ghost-button gateway-add" onClick={() => setEditor({})}>
          <PlusIcon size={16} />添加服务
        </button>
      </div>
      {snapshot.providers.length
        ? snapshot.providers.map(provider => <article className="gateway-provider" key={provider.id} aria-busy={busy.endsWith(provider.id)}>
          <header>
            <strong>{provider.name}</strong>
            {snapshot.defaultProviderId === provider.id && <span className="gateway-badge">默认</span>}
            <span className="gateway-protocol">{protocolShort[provider.protocol]}</span>
          </header>
          <code className="gateway-url">{provider.baseUrl}</code>
          <div className="gateway-meta">
            <span>{provider.models.length ? `${provider.models.length} 个模型` : '尚未获取模型'}</span>
            {provider.hasApiKey && <span>已保存密钥</span>}
            {provider.apiVersion && <span>API {provider.apiVersion}</span>}
          </div>
          {provider.models.length > 0 && <details className="gateway-models">
            <summary>查看模型</summary>
            <p>{provider.models.join(' · ')}</p>
          </details>}
          <div className="gateway-actions">
            <button type="button" className="ghost-button" disabled={Boolean(busy)}
              onClick={() => void refresh(provider)}>
              {busy === `models:${provider.id}` ? '连接中…' : '测试并获取模型'}
            </button>
            <button type="button" className="ghost-button" disabled={Boolean(busy)}
              onClick={() => setEditor({ provider })}>编辑</button>
            {snapshot.defaultProviderId !== provider.id && <button type="button" className="ghost-button"
              disabled={Boolean(busy)} onClick={() => {
                try { aiGateway.setDefaultProvider(provider.id); onToast(`已将「${provider.name}」设为默认服务`) }
                catch (error) { onToast(said(error)) }
              }}>设为默认</button>}
            <button type="button" className="icon-button gateway-remove" aria-label={`删除 ${provider.name}`}
              disabled={Boolean(busy)} onClick={() => setRemoveTarget(provider)}><TrashIcon size={17} /></button>
          </div>
        </article>)
        : <p className="plugin-empty">还没有 AI 服务。添加一个服务后，AI 插件就能从列表中选择。</p>}
    </section>

    {editor && <GatewayProviderDialog
      provider={editor.provider}
      secret={editor.provider ? aiGateway.secret(editor.provider.id) : undefined}
      onCancel={() => setEditor(null)}
      onSave={save} />}

    <ConfirmDialog open={Boolean(removeTarget)} title="删除 AI 服务"
      message={`确定要删除「${removeTarget?.name ?? ''}」吗？使用它的插件会暂时不可用。`}
      confirmLabel="删除"
      onCancel={() => setRemoveTarget(null)}
      onConfirm={() => {
        if (!removeTarget) return
        aiGateway.removeProvider(removeTarget.id)
        setRemoveTarget(null)
        onToast('AI 服务已删除')
      }} />
  </section>
}

function GatewayProviderDialog({ provider, secret, onCancel, onSave }: {
  provider?: AIGatewayProviderView
  secret?: string
  onCancel: () => void
  onSave: (input: AIGatewayProviderInput) => Promise<void>
}) {
  const [presetId, setPresetId] = useState('')
  const [name, setName] = useState(provider?.name ?? '')
  const [protocol, setProtocol] = useState<AIProtocol>(provider?.protocol ?? 'openai-chat')
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? '')
  const [apiKey, setApiKey] = useState('')
  const [apiVersion, setApiVersion] = useState(provider?.apiVersion ?? '')
  const [manualModels, setManualModels] = useState((provider?.models ?? []).join('\n'))
  const [clearKey, setClearKey] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function applyPreset(value: string) {
    setPresetId(value)
    const preset = AI_PROVIDER_PRESETS.find(item => item.id === value)
    if (!preset) return
    setProtocol(preset.protocol)
    setBaseUrl(preset.baseUrl)
    if (!provider) setName(preset.name)
    if (preset.protocol !== 'azure-openai') setApiVersion('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onSave({
        ...(provider ? { id: provider.id } : {}),
        name,
        protocol,
        baseUrl,
        ...(clearKey ? { apiKey: null } : apiKey.trim() ? { apiKey } : {}),
        ...(protocol === 'azure-openai' ? { apiVersion } : {}),
        models: manualModels.split(/\r?\n|,/).map(value => value.trim()).filter(Boolean),
      })
    } catch (reason) {
      setError(said(reason))
    } finally {
      setBusy(false)
    }
  }

  return <div className="dialog-layer">
    <button className="sheet-backdrop" aria-label="取消" onClick={() => { if (!busy) onCancel() }} />
    <form className="dialog-card plugin-settings-dialog gateway-dialog" role="dialog" aria-modal="true"
      aria-label={provider ? `${provider.name}设置` : '添加 AI 服务'} onSubmit={submit}>
      <h2>{provider ? '编辑 AI 服务' : '添加 AI 服务'}</h2>
      <label className="plugin-field">
        <span>服务商预设</span>
        <select value={presetId} disabled={busy} onChange={event => applyPreset(event.currentTarget.value)}>
          <option value="">自定义 / 手动填写</option>
          {AI_PROVIDER_PRESETS.map(preset => <option key={preset.id} value={preset.id}>
            {preset.name}{preset.note ? ` — ${preset.note}` : ''}
          </option>)}
        </select>
        <small>预设只填写名称、协议和地址，密钥仍需自己填写，所有字段都可修改。</small>
      </label>
      <label className="plugin-field">
        <span>服务名称</span>
        <input value={name} maxLength={60} disabled={busy} placeholder="例如：我的 DeepSeek"
          onChange={event => setName(event.currentTarget.value)} />
      </label>
      <label className="plugin-field">
        <span>协议</span>
        <select value={protocol} disabled={busy}
          onChange={event => setProtocol(event.currentTarget.value as AIProtocol)}>
          {AI_PROTOCOLS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <small>{AI_PROTOCOLS.find(item => item.value === protocol)?.hint}</small>
      </label>
      <label className="plugin-field">
        <span>服务地址</span>
        <input value={baseUrl} maxLength={500} disabled={busy} inputMode="url"
          placeholder={protocol === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta'
            : protocol === 'anthropic' ? 'https://api.anthropic.com/v1'
            : protocol === 'ollama' ? 'http://192.168.1.10:11434'
            : 'https://api.example.com/v1'}
          onChange={event => setBaseUrl(event.currentTarget.value)} />
        <small>通常以 /v1 结尾。手机上的 127.0.0.1 指向手机自身；连接电脑上的服务请填写电脑的局域网地址。</small>
      </label>
      <label className="plugin-field">
        <span>API 密钥</span>
        <input type={showKey ? 'text' : 'password'} value={apiKey} maxLength={4096} disabled={busy || clearKey}
          autoComplete="off" spellCheck={false}
          placeholder={provider?.hasApiKey ? '已保存，留空保持不变' : '不需要密钥的服务可以留空'}
          onChange={event => setApiKey(event.currentTarget.value)} />
        <small>
          密钥仅保存在本机。{provider?.hasApiKey && !clearKey && <button type="button" className="link-button"
            onClick={() => setClearKey(true)}>清除已保存的密钥</button>}
          {clearKey && <button type="button" className="link-button" onClick={() => setClearKey(false)}>取消清除</button>}
          {' '}<button type="button" className="link-button" onClick={() => setShowKey(value => !value)}>
            {showKey ? '隐藏' : '显示'}
          </button>
        </small>
      </label>
      {protocol === 'azure-openai' && <label className="plugin-field">
        <span>api-version</span>
        <input value={apiVersion} maxLength={40} disabled={busy} placeholder="2024-10-21"
          onChange={event => setApiVersion(event.currentTarget.value)} />
        <small>Azure 的「模型」填写部署名（deployment），例如 my-gpt4o。</small>
      </label>}
      <label className="plugin-field">
        <span>手动模型</span>
        <textarea value={manualModels} rows={3} disabled={busy} spellCheck={false}
          placeholder="每行一个模型名；留空则只使用服务返回的模型列表"
          onChange={event => setManualModels(event.currentTarget.value)} />
        <small>用于不支持模型列表接口的兼容服务，或在获取模型失败时保底。</small>
      </label>
      {error && <p className="plugin-settings-error" role="status">{error}</p>}
      {secret === undefined && provider?.hasApiKey && <p className="gateway-note">已保存的密钥无法再次显示，可输入新密钥覆盖。</p>}
      <div className="dialog-actions">
        <button type="button" className="ghost-button" disabled={busy} onClick={onCancel}>取消</button>
        <button type="submit" className="solid-button" disabled={busy}>{busy ? '保存中…' : '保存'}</button>
      </div>
    </form>
  </div>
}

const shizukuStatusLabel: Record<ScreenStatus, string> = {
  off: '未就绪',
  checking: '检查中',
  granted: '已授权',
  denied: '未授权',
  unavailable: '不可用',
}

type OcrModelStatus = 'unknown' | 'ready' | 'downloading' | 'unavailable' | 'failed'
const ocrModelStatusLabel: Record<OcrModelStatus, string> = {
  unknown: '未检查',
  ready: '已就绪',
  downloading: '下载中',
  unavailable: '不可用',
  failed: '下载失败',
}

function ShizukuPanel({ service, shizuku, onToast }: {
  service: PluginService
  shizuku?: BuiltinPluginView
  onToast: (message: string) => void
}) {
  const ctx = useCordis()
  const [status, setStatus] = useState<ScreenStatus>(shizuku?.active ? 'checking' : 'off')
  const [busy, setBusy] = useState(false)
  const [ocrState, setOcrState] = useState<OcrModelStatus>('unknown')
  const [ocrBusy, setOcrBusy] = useState(false)
  const active = shizuku?.active ?? false

  function bridge() {
    return (ctx as unknown as { shizuku?: {
      permission(): Promise<PermissionStatus>
      requestPermission(): Promise<PermissionStatus>
    } }).shizuku
  }

  async function check() {
    if (!active) { setStatus('off'); return }
    const shizukuService = bridge()
    if (!shizukuService) { setStatus('unavailable'); return }
    setStatus('checking')
    try {
      setStatus(await shizukuService.permission())
    } catch {
      setStatus('unavailable')
    }
  }

  useEffect(() => {
    let cancelled = false
    if (!active) { setStatus('off'); return }
    const shizukuService = bridge()
    if (!shizukuService) { setStatus('unavailable'); return }
    setStatus('checking')
    shizukuService.permission()
      .then(next => { if (!cancelled) setStatus(next) })
      .catch(() => { if (!cancelled) setStatus('unavailable') })
    return () => { cancelled = true }
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  // Shizuku grants often happen in its own app. Re-check whenever the host
  // becomes visible again so the user does not have to hunt for "重新检查".
  useEffect(() => {
    if (!active) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const shizukuService = bridge()
      if (!shizukuService) { setStatus('unavailable'); return }
      shizukuService.permission()
        .then(setStatus)
        .catch(() => setStatus('unavailable'))
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  async function request() {
    if (busy) return
    setBusy(true)
    try {
      if (!active) await service.enableBuiltin('leaf.native.shizuku')
      const shizukuService = bridge()
      if (!shizukuService) throw new Error('Shizuku 服务尚未就绪')
      const next = await shizukuService.requestPermission()
      setStatus(next)
      onToast(next === 'granted' ? 'Shizuku 已授权' : next === 'denied' ? 'Shizuku 未授权' : 'Shizuku 不可用')
    } catch (error) {
      onToast(said(error))
    } finally {
      setBusy(false)
    }
  }

  async function prepareOcr() {
    if (ocrBusy) return
    const screen = (ctx as unknown as { screen?: {
      virtual?: { ocrModel?: () => Promise<{ ready: boolean; state: string }> }
    } }).screen
    const probe = screen?.virtual?.ocrModel
    if (typeof probe !== 'function') { onToast('原生插件尚未就绪'); return }
    setOcrBusy(true)
    try {
      const result = await probe()
      const next: OcrModelStatus = result.ready ? 'ready'
        : result.state === 'downloading' ? 'downloading'
        : result.state === 'unavailable' ? 'unavailable'
        : 'failed'
      setOcrState(next)
      if (next === 'ready') onToast('文字识别模型已就绪')
      else if (next === 'downloading') onToast('正在下载模型，请稍后重新检查')
      else if (next === 'unavailable') onToast('设备无法使用 Google Play 服务')
      else onToast('模型下载失败，请检查网络后重试')
    } catch {
      setOcrState('unavailable')
      onToast('无法访问文字识别模型')
    } finally {
      setOcrBusy(false)
    }
  }

  const action = busy ? '处理中…'
    : status === 'granted' ? '已授权'
    : status === 'checking' ? '检查中…'
    : '请求授权'

  return <section className="plugins-page shizuku-page" aria-label="Shizuku 授权">
    <article className="shizuku-card">
      <header>
        <span className="shizuku-icon" aria-hidden="true"><ShieldIcon size={26} /></span>
        <div>
          <h2>Shizuku 授权</h2>
          <p>授予本应用 Shizuku 权限。授权由 Shizuku 应用管理，本应用不会请求 root。</p>
        </div>
        <span className={`shizuku-status ${status}`}>{shizukuStatusLabel[status]}</span>
      </header>
      <div className="shizuku-actions">
        <button type="button" className="solid-button" disabled={busy || status === 'granted'} onClick={() => void request()}>
          {action}
        </button>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => void check()}>重新检查</button>
      </div>
    </article>
    <article className="shizuku-card">
      <header>
        <span className="shizuku-icon" aria-hidden="true"><EyeIcon size={26} /></span>
        <div>
          <h2>文字识别模型</h2>
          <p>无障碍层级读不到文字时，用本机 OCR 识别虚拟屏画面。模型不随安装包提供，需要时在这里下载。</p>
        </div>
        <span className={`shizuku-status${ocrState === 'ready' ? ' granted' : ocrState === 'failed' ? ' denied' : ''}`}>{ocrModelStatusLabel[ocrState]}</span>
      </header>
      <div className="shizuku-actions">
        <button type="button" className="solid-button" disabled={ocrBusy || ocrState === 'ready'} onClick={() => void prepareOcr()}>
          {ocrBusy ? '处理中…' : ocrState === 'downloading' ? '重新检查' : ocrState === 'ready' ? '已就绪' : '下载模型'}
        </button>
      </div>
    </article>
    <p className="plugin-help shizuku-help">状态为「不可用」时，请先安装并启动 Shizuku（Android 11 及以上）并确认版本为 v13 或更新，再回到这里授权。如果已经在 Shizuku 管理器里授权，返回本页会自动重新检查，也可以点「重新检查」。</p>
    <p className="plugin-help shizuku-help">不下载模型时，屏幕读取只使用无障碍层级；自绘应用可能读不到控件。下载需要 Google Play 服务与网络。</p>
  </section>
}
