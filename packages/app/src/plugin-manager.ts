import type { Component, Context, Fiber } from 'cordis'
import type { LeafContext } from '@leaf-agent/core'
import {
  defaultSettings, decodeBase64, encodeBase64, normalizeSettingFields,
  normalizeSettingValues, parsePluginManifest, parsePluginPackage, PLUGIN_CATEGORIES,
  type InstalledManifest, type ParsedPluginPackage, type PluginCategory,
  type PluginManifest, type PluginSettingField, type PluginSettingValue, type PluginSettings,
} from './plugin-package.js'
import { writeZip } from './zip.js'
import { aiGateway } from './ai-gateway.js'
import { detectPermissions, isPluginPermissionKey, type PluginPermissionKey } from './plugin-permissions.js'

export { PLUGIN_CATEGORIES } from './plugin-package.js'
export type {
  InstalledManifest, PluginCategory, PluginManifest, PluginSettingField,
  PluginSettingOption, PluginSettingOptionSource, PluginSettingValue, PluginSettings,
} from './plugin-package.js'
export type { PluginPermissionKey, PluginPermissionInfo } from './plugin-permissions.js'
export { resolvePermissions } from './plugin-permissions.js'

export type BuiltinPluginStatus = 'active' | 'on-demand' | 'available' | 'config'
export type BuiltinRuntimeKind = 'gateway' | 'screen' | 'secrets' | 'shizuku'

export interface BuiltinPluginInfo extends PluginManifest {
  readonly status: BuiltinPluginStatus
  /** Core plugins are part of the app shell and cannot be turned off. */
  readonly locked: boolean
  /** Optional built-in components that this host knows how to start and stop. */
  readonly runtime?: BuiltinRuntimeKind
  readonly settings?: readonly PluginSettingField[]
  /** Capabilities declared by the host implementation (shown in the detail sheet). */
  readonly permissions?: readonly PluginPermissionKey[]
}

export interface BuiltinPluginView extends BuiltinPluginInfo {
  readonly enabled: boolean
  readonly active: boolean
  readonly error?: string
  readonly values: PluginSettings
}

export type PluginSource = 'github' | 'file'

export interface InstalledPluginInfo {
  readonly manifest: InstalledManifest
  readonly source: PluginSource
  readonly sourceUrl?: string
  readonly installedAt: string
  /** Whether the user wants this plugin running. */
  readonly enabled: boolean
  /** Whether the Cordis fiber is currently loaded. */
  readonly active: boolean
  readonly error?: string
  readonly settings: PluginSettings
  /** Auto-detected capability report for the installed package. */
  readonly permissions: readonly PluginPermissionKey[]
}

export interface PluginSnapshot {
  readonly revision: number
  readonly builtins: readonly BuiltinPluginView[]
  readonly installed: readonly InstalledPluginInfo[]
}

export interface PluginService {
  readonly persistent: boolean
  snapshot(): PluginSnapshot
  subscribe(listener: () => void): () => void
  installFromUrl(url: string): Promise<InstalledPluginInfo>
  installFromFile(file: File): Promise<InstalledPluginInfo>
  enable(id: string): Promise<void>
  disable(id: string): Promise<void>
  uninstall(id: string): Promise<void>
  updateSettings(id: string, values: Record<string, PluginSettingValue>): Promise<void>
  enableBuiltin(id: string): Promise<void>
  disableBuiltin(id: string): Promise<void>
  updateBuiltinSettings(id: string, values: Record<string, PluginSettingValue>): Promise<void>
  /** A blob URL for a non-entry file inside an installed package. */
  assetUrl(id: string, path: string): Promise<string | undefined>
}

declare module 'cordis' {
  interface Context {
    plugins: PluginService
  }
}

const themeAccents: Record<string, readonly [string, string]> = {
  blue: ['116 198 240', '23 42 56'],
  purple: ['139 124 246', '255 255 255'],
  green: ['100 190 140', '19 48 34'],
  orange: ['242 166 90', '58 35 10'],
  pink: ['232 130 170', '255 255 255'],
}

const themeSettings: readonly PluginSettingField[] = [
  {
    key: 'accent',
    label: '主题色',
    type: 'select',
    description: '用于开关、按钮和强调色。',
    default: 'blue',
    options: [
      { label: '晴蓝', value: 'blue' },
      { label: '鸢尾紫', value: 'purple' },
      { label: '苔绿', value: 'green' },
      { label: '暖橙', value: 'orange' },
      { label: '山茶粉', value: 'pink' },
    ],
  },
  {
    key: 'iconTone',
    label: '图标底色浓度',
    type: 'number',
    description: '控制图标第二层颜色的透明度，数值越大越明显。',
    default: 0.38,
    min: 0.2,
    max: 0.8,
    step: 0.02,
  },
]

const secretSettings: readonly PluginSettingField[] = [
  {
    key: 'owner',
    label: '密钥所有者',
    type: 'text',
    description: '密钥的命名空间，只能使用字母、数字、点、下划线或短横线。',
    default: 'leaf-agent',
    placeholder: 'leaf-agent',
  },
]

/**
 * Every plugin package that ships with this repository. Optional plugins are
 * listed too: they are built in, but need host configuration before they can
 * be used by another plugin.
 */
export const builtinPlugins: readonly BuiltinPluginInfo[] = Object.freeze([
  {
    id: 'leaf.theme.default',
    name: '默认主题',
    version: '0.1.0',
    category: '界面',
    description: '定义纸张配色、圆角、阴影与图标色调。',
    status: 'active',
    locked: true,
    permissions: [],
    settings: themeSettings,
  },
  {
    id: 'leaf.editor',
    name: '笔记编辑器',
    version: '0.1.0',
    category: '界面',
    description: '首页、编辑器、侧边栏、搜索、历史与导出界面。',
    status: 'active',
    locked: true,
    permissions: ['ui', 'notes', 'files'],
  },
  {
    id: 'leaf.workspace.launcher',
    name: '工作区引导',
    version: '0.1.0',
    category: '界面',
    description: '首次启动时选择存储方式并创建工作区。',
    status: 'on-demand',
    locked: true,
    permissions: ['ui', 'files'],
  },
  {
    id: 'leaf.workspace.storage',
    name: '工作区存储',
    version: '0.1.0',
    category: '工作区',
    description: '以 Markdown 文件读写笔记、分类和历史版本。',
    status: 'active',
    locked: true,
    permissions: ['notes', 'files'],
  },
  {
    id: 'leaf.plugin.host',
    name: '插件宿主',
    version: '0.1.0',
    category: '工具',
    description: '加载、启用和停用本页管理的内置与第三方插件。',
    status: 'active',
    locked: true,
    permissions: ['notes'],
  },
  {
    id: 'leaf.storage.memory',
    name: '内存存储',
    version: '0.1.0',
    category: '存储',
    description: '提供内存版 ctx.storage，适合测试或临时会话。',
    status: 'available',
    locked: true,
    permissions: [],
  },
  {
    id: 'leaf.storage.sqlite',
    name: 'SQLite 存储',
    version: '0.1.0',
    category: '存储',
    description: '基于 SQLite 的持久化存储后端，需要在宿主中接入数据库。',
    status: 'config',
    locked: true,
    permissions: ['files'],
  },
  {
    id: 'leaf.ai.gateway',
    name: 'AI 网关',
    version: '0.1.0',
    category: 'AI',
    description: '提供 ctx.aiGateway 与 ctx.ai，接入 OpenAI、Claude、Gemini、Ollama、Azure 等服务。',
    status: 'available',
    locked: false,
    runtime: 'gateway',
    permissions: ['network', 'secrets'],
  },
  {
    id: 'leaf.media',
    name: '媒体服务',
    version: '0.1.0',
    category: '媒体',
    description: '提供 ctx.media，需要在宿主中配置资源解析器。',
    status: 'config',
    locked: true,
    permissions: ['files'],
  },
  {
    id: 'leaf.extensions',
    name: '签名扩展',
    version: '0.1.0',
    category: '扩展',
    description: '校验并加载签名扩展包，不执行未知字节码。',
    status: 'config',
    locked: true,
    permissions: ['files'],
  },
  {
    id: 'leaf.native.shizuku',
    name: 'Shizuku 服务',
    version: '0.1.0',
    category: '原生',
    description: '提供 ctx.shizuku，把系统级 Shizuku 授权开放给其他插件。',
    status: 'available',
    locked: false,
    runtime: 'shizuku',
    permissions: ['shizuku', 'accessibility'],
  },
  {
    id: 'leaf.native.screen',
    name: '屏幕桥',
    version: '0.1.0',
    category: '原生',
    description: '通过 ctx.screen 暴露原生屏幕能力，仅在 Android 宿主上可用。',
    status: 'available',
    locked: false,
    runtime: 'screen',
    permissions: ['accessibility', 'shizuku'],
  },
  {
    id: 'leaf.native.secrets',
    name: '密钥存储',
    version: '0.1.0',
    category: '原生',
    description: '通过 ctx.secrets 读写原生密钥，需要指定所有者。',
    status: 'available',
    locked: false,
    runtime: 'secrets',
    permissions: ['secrets'],
    settings: secretSettings,
  },
])

const recordKey = 'leaf-agent:plugins:installed:v2'
const packagePrefix = 'leaf-agent:plugins:package:v2:'
const builtinKey = 'leaf-agent:plugins:builtins:v1'
const maxPackageBytes = 1.5 * 1024 * 1024
const activationTimeout = 10_000

interface StoredPlugin {
  manifest: InstalledManifest
  source: PluginSource
  sourceUrl?: string
  installedAt: string
  enabled: boolean
  settings: PluginSettings
  /** Undefined on records written before capability detection existed. */
  permissions?: readonly PluginPermissionKey[]
}

interface LoadedModule {
  readonly component: Component
  readonly manifest?: unknown
}

type PluginStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type BuiltinRuntimeComponent = (values: PluginSettings) => Component | Promise<Component>

export interface PluginManagerOptions {
  readonly now?: () => string
  readonly storage?: PluginStorage
  readonly importModule?: (code: string) => Promise<LoadedModule>
  readonly fetch?: typeof globalThis.fetch
  readonly maxPackageBytes?: number
  readonly activationTimeout?: number
  readonly runtimeComponents?: Partial<Record<BuiltinRuntimeKind, BuiltinRuntimeComponent>>
}

export interface PluginManager {
  readonly service: PluginService
  /** Start every plugin the user enabled in a previous session. */
  restore(): Promise<void>
  dispose(): Promise<void>
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  return String(error)
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const guard = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/** A plugin stuck in `apply()` must not keep the enable switch or app shutdown waiting forever. */
async function disposeQuietly(fiber: Fiber) {
  await Promise.race([
    fiber.dispose().catch(() => {}),
    new Promise<void>(resolve => setTimeout(resolve, 1_000)),
  ])
}

function isClassComponent(value: Function) {
  if (/^class[\s{]/.test(Function.prototype.toString.call(value))) return true
  const prototype = (value as { prototype?: object }).prototype
  return Boolean(prototype) && Object.getOwnPropertyNames(prototype)
    .some(name => name !== 'constructor')
}

/**
 * Async plugin startup normally leaves Cordis waiting in LOADING forever. Cap
 * the returned promise so the fiber fails (and can be disposed) at a known time.
 * Class constructors are synchronous and are left untouched.
 */
function capStartup(component: Component, ms: number): Component {
  if (typeof component === 'function') {
    if (isClassComponent(component)) return component
    const fn = component as Component.Function
    const capped = ((ctx: Context, config: unknown) => {
      const result = fn(ctx, config)
      return result && typeof result.then === 'function'
        ? withTimeout(Promise.resolve(result), ms, '插件启动超时')
        : result
    }) as Component.Function
    return Object.assign(capped, component)
  }
  if (component && typeof component === 'object' && typeof component.apply === 'function') {
    const object = component as Component.Object
    return {
      ...object,
      apply(ctx: Context, config: unknown) {
        const result = object.apply(ctx, config)
        return result && typeof result.then === 'function'
          ? withTimeout(Promise.resolve(result), ms, '插件启动超时')
          : result
      },
    }
  }
  return component
}

const textAssetPattern = /\.(?:js|mjs|cjs|ts|tsx|jsx|json|java|kt|kts|xml|md|txt|css|html)$/i

/** Best-effort capability scan over the entry bundle and readable assets. */
function scanPackagePermissions(entryText: string, pkg: ParsedPluginPackage): PluginPermissionKey[] {
  const texts: string[] = [entryText]
  let budget = 800_000
  for (const [path, bytes] of pkg.assets) {
    if (budget <= 0) break
    if (!textAssetPattern.test(path) || bytes.length > 240_000) continue
    texts.push(new TextDecoder('utf-8', { fatal: false }).decode(bytes))
    budget -= bytes.length
  }
  return detectPermissions(texts)
}

function isComponent(value: unknown): value is Component {
  return typeof value === 'function' || (typeof value === 'object' && value !== null && typeof (value as { apply?: unknown }).apply === 'function')
}

/** Accepts the common export shapes used by this repository and by the starter template. */
function pickComponent(module: Record<string, unknown>): Component {
  for (const candidate of [module.default, module.plugin, module.apply]) {
    if (isComponent(candidate)) return candidate
  }
  const exported = Object.entries(module)
    .filter(([name]) => name !== 'manifest' && !name.startsWith('__'))
    .filter(([, value]) => typeof value === 'function')
  if (exported.length === 1) return exported[0][1] as Component
  throw new Error('插件入口需要导出默认函数、plugin、apply 或唯一的函数导出')
}

async function importFromCode(code: string): Promise<LoadedModule> {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try {
    const module = await import(/* @vite-ignore */ url) as Record<string, unknown>
    return { component: pickComponent(module), manifest: module.manifest }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export interface PluginZipTarget {
  readonly kind: 'zip'
  readonly url: string
  readonly sourceUrl: string
}

export interface PluginGitHubTarget {
  readonly kind: 'github'
  readonly owner: string
  readonly repo: string
  readonly ref?: string
  readonly path: string
  readonly sourceUrl: string
}

export type PluginInstallTarget = PluginZipTarget | PluginGitHubTarget

function safeSegments(pathname: string): string[] {
  try {
    return pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part))
  } catch {
    throw new Error('链接中包含无法识别的字符')
  }
}

function safeSourcePath(parts: readonly string[]): string {
  const clean: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..' || part.includes('\\')) throw new Error('插件路径不能跳出仓库目录')
    clean.push(part)
  }
  return clean.join('/')
}

/** GitHub repositories and folders install straight from their source files. */
export function resolvePluginTarget(input: string): PluginInstallTarget {
  const value = input.trim()
  if (!value) throw new Error('请填写插件地址')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('链接格式不正确')
  }
  if (url.protocol !== 'https:') throw new Error('只支持 https 链接')

  if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
    const parts = safeSegments(url.pathname)
    const owner = parts[0] ?? ''
    const repo = (parts[1] ?? '').replace(/\.git$/i, '')
    if (!owner || !repo) throw new Error('请粘贴 GitHub 仓库或插件目录的链接')
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
      throw new Error('GitHub 仓库地址格式不正确')
    }
    const rest = parts.slice(2)
    if (!rest.length) return { kind: 'github', owner, repo, path: '', sourceUrl: value }
    const action = rest[0]
    if (action === 'tree') {
      if (!rest[1]) throw new Error('请粘贴具体的 GitHub 插件目录链接')
      return { kind: 'github', owner, repo, ref: rest[1], path: safeSourcePath(rest.slice(2)), sourceUrl: value }
    }
    if (action === 'blob' || action === 'raw') {
      if (!rest[1] || rest.length < 3) throw new Error('请粘贴具体的 GitHub 文件或目录链接')
      const file = safeSourcePath(rest.slice(2))
      if (/\.zip$/i.test(file)) {
        return {
          kind: 'zip',
          url: `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(rest[1])}/${encodePath(file)}`,
          sourceUrl: value,
        }
      }
      const folder = safeSourcePath(rest.slice(2, -1))
      return { kind: 'github', owner, repo, ref: rest[1], path: folder, sourceUrl: value }
    }
    if (action === 'releases' && rest[1] === 'download') {
      requireZipPath(url)
      return { kind: 'zip', url: url.toString(), sourceUrl: value }
    }
    if (action === 'releases' && rest[1] === 'tag' && rest[2]) {
      return { kind: 'github', owner, repo, ref: rest[2], path: '', sourceUrl: value }
    }
    if (action === 'archive') {
      requireZipPath(url)
      return { kind: 'zip', url: url.toString(), sourceUrl: value }
    }
    throw new Error('请粘贴 GitHub 仓库、插件目录或 plugin.json 的链接')
  }

  if (url.hostname === 'raw.githubusercontent.com') {
    const parts = safeSegments(url.pathname)
    if (parts.length < 4) throw new Error('请粘贴完整的 GitHub 文件链接')
    const [owner, repo, ref, ...rest] = parts
    const file = safeSourcePath(rest)
    if (/\.zip$/i.test(file)) return { kind: 'zip', url: url.toString(), sourceUrl: value }
    // A raw link always points at a file; install from the folder that contains it.
    const folder = safeSourcePath(rest.slice(0, -1))
    return { kind: 'github', owner, repo, ref, path: folder, sourceUrl: value }
  }

  requireZipPath(url)
  return { kind: 'zip', url: url.toString(), sourceUrl: value }
}

function requireZipPath(url: URL) {
  if (!/\.zip$/i.test(url.pathname)) throw new Error('请提供 .zip 插件包链接，或 GitHub 仓库 / 插件目录链接')
}

function encodePath(path: string): string {
  return path.split('/').filter(Boolean).map(encodeURIComponent).join('/')
}

function githubRawBase(owner: string, repo: string, ref: string, path: string): string {
  const folder = path ? `${encodePath(path)}/` : ''
  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(ref)}/${folder}`
}

function filenameFromUrl(url: string) {
  try {
    const name = new URL(url).pathname.split('/').pop() ?? 'plugin.zip'
    return decodeURIComponent(name) || 'plugin.zip'
  } catch {
    return 'plugin.zip'
  }
}

function mimeType(path: string) {
  const extension = path.split('.').pop()?.toLowerCase()
  const types: Record<string, string> = {
    css: 'text/css',
    js: 'text/javascript',
    mjs: 'text/javascript',
    json: 'application/json',
    html: 'text/html',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    wasm: 'application/wasm',
  }
  return (extension && types[extension]) || 'application/octet-stream'
}

function packageKey(id: string) {
  return packagePrefix + id
}

function readRecords(storage: PluginStorage | undefined): Map<string, StoredPlugin> {
  const records = new Map<string, StoredPlugin>()
  if (!storage) return records
  let parsed: unknown
  try {
    const raw = storage.getItem(recordKey)
    if (!raw) return records
    parsed = JSON.parse(raw)
  } catch {
    return records
  }
  if (!Array.isArray(parsed)) return records
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const record = item as Partial<StoredPlugin> & { manifest?: Record<string, unknown> }
    const manifest = record.manifest
    if (!manifest || typeof manifest !== 'object') continue
    if (typeof manifest.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(manifest.id)) continue
    if (typeof manifest.name !== 'string' || typeof manifest.main !== 'string') continue
    let settingsFields: readonly PluginSettingField[]
    try {
      settingsFields = normalizeSettingFields(manifest.settings)
    } catch {
      continue
    }
    const installedManifest: InstalledManifest = {
      id: manifest.id,
      name: manifest.name,
      version: typeof manifest.version === 'string' ? manifest.version : '0.1.0',
      category: (PLUGIN_CATEGORIES as readonly string[]).includes(manifest.category as string)
        ? manifest.category as PluginCategory
        : '其他',
      description: typeof manifest.description === 'string' ? manifest.description : '',
      author: typeof manifest.author === 'string' ? manifest.author : undefined,
      homepage: typeof manifest.homepage === 'string' ? manifest.homepage : undefined,
      main: manifest.main,
      settings: settingsFields,
    }
    const permissions = Array.isArray(record.permissions)
      ? record.permissions.filter(isPluginPermissionKey)
      : undefined
    records.set(installedManifest.id, {
      manifest: installedManifest,
      source: record.source === 'github' ? 'github' : 'file',
      sourceUrl: typeof record.sourceUrl === 'string' ? record.sourceUrl : undefined,
      installedAt: typeof record.installedAt === 'string' ? record.installedAt : new Date(0).toISOString(),
      enabled: record.enabled === true,
      settings: normalizeSettingValues(settingsFields, record.settings),
      ...permissions ? { permissions } : {},
    })
  }
  return records
}

function readBuiltinState(storage: PluginStorage | undefined) {
  const enabled = new Set<string>()
  const values = new Map<string, PluginSettings>()
  if (!storage) return { enabled, values }
  try {
    const raw = storage.getItem(builtinKey)
    if (!raw) return { enabled, values }
    const parsed = JSON.parse(raw) as { enabled?: unknown; values?: unknown }
    if (Array.isArray(parsed.enabled)) {
      for (const id of parsed.enabled) {
        if (typeof id === 'string' && builtinPlugins.some(plugin => plugin.id === id && plugin.runtime)) enabled.add(id)
      }
    }
    if (parsed.values && typeof parsed.values === 'object') {
      for (const plugin of builtinPlugins) {
        if (!plugin.settings?.length) continue
        const rawValues = (parsed.values as Record<string, unknown>)[plugin.id]
        values.set(plugin.id, normalizeSettingValues(plugin.settings, rawValues))
      }
    }
  } catch {
    /* start from defaults */
  }
  return { enabled, values }
}

function defaultStorage(): PluginStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

async function defaultRuntimeComponent(kind: BuiltinRuntimeKind, values: PluginSettings): Promise<Component> {
  if (kind === 'gateway') {
    const gateway = await import('@leaf-agent/plugin-ai-gateway')
    return (ctx: Context) => gateway.aiGatewayPlugin(ctx, {
      getProviders: () => aiGateway.configs(),
      getDefaultProviderId: () => aiGateway.snapshot().defaultProviderId || undefined,
      subscribe: listener => aiGateway.subscribe(listener),
    })
  }
  const native = await import('@leaf-agent/plugin-native')
  if (kind === 'shizuku') return native.shizukuPlugin
  if (kind === 'screen') return native.screenPlugin
  return (ctx: Context) => native.secretsPlugin(ctx, { owner: String(values.owner ?? 'leaf-agent') })
}

export function createPluginManager(ctx: LeafContext, options: PluginManagerOptions = {}): PluginManager {
  const storage = options.storage ?? defaultStorage()
  const now = options.now ?? (() => new Date().toISOString())
  const importModule = options.importModule ?? importFromCode
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
  const maxBytes = options.maxPackageBytes ?? maxPackageBytes
  const timeout = options.activationTimeout ?? activationTimeout
  const records = readRecords(storage)
  const builtinState = readBuiltinState(storage)
  const builtinEnabled = builtinState.enabled
  const builtinValues = builtinState.values
  const thirdFibers = new Map<string, Fiber>()
  const thirdActivating = new Map<string, Promise<void>>()
  const builtinFibers = new Map<string, Fiber>()
  const builtinActivating = new Map<string, Promise<void>>()
  const loaded = new Map<string, LoadedModule>()
  const packages = new Map<string, Uint8Array>()
  const parsedPackages = new Map<string, ParsedPluginPackage>()
  const assetUrls = new Map<string, Map<string, string>>()
  const errors = new Map<string, string>()
  const listeners = new Set<() => void>()
  const runtimeComponents: Record<BuiltinRuntimeKind, BuiltinRuntimeComponent> = {
    gateway: options.runtimeComponents?.gateway ?? (values => defaultRuntimeComponent('gateway', values)),
    shizuku: options.runtimeComponents?.shizuku ?? (values => defaultRuntimeComponent('shizuku', values)),
    screen: options.runtimeComponents?.screen ?? (values => defaultRuntimeComponent('screen', values)),
    secrets: options.runtimeComponents?.secrets ?? (values => defaultRuntimeComponent('secrets', values)),
  }
  let revision = 0
  let disposed = false
  let restoring: Promise<void> | undefined
  let snapshot = buildSnapshot()
  let permissionsRestoring: Promise<void> | undefined

  /** Records written by older app versions have no capability report yet. */
  function hydratePermissions() {
    if (permissionsRestoring) return permissionsRestoring
    permissionsRestoring = (async () => {
      let changed = false
      for (const record of records.values()) {
        if (record.permissions) continue
        try {
          const pkg = await materialize(record)
          const entry = pkg.files.get(pkg.entry)
          const entryText = entry ? new TextDecoder('utf-8', { fatal: false }).decode(entry) : ''
          record.permissions = scanPackagePermissions(entryText, pkg)
        } catch {
          record.permissions = []
        }
        changed = true
      }
      if (changed) {
        try { saveRecords() } catch { /* keep the in-memory report */ }
        notify()
      }
    })().finally(() => { permissionsRestoring = undefined })
    return permissionsRestoring
  }

  function applyThemeSettings() {
    if (typeof document === 'undefined') return
    const values = builtinValues.get('leaf.theme.default')
    if (!values) return
    const tone = values.iconTone
    if (typeof tone === 'number') document.documentElement.style.setProperty('--icon-tone-opacity', String(tone))
    const accent = themeAccents[String(values.accent ?? 'blue')] ?? themeAccents.blue
    document.documentElement.style.setProperty('--accent', accent[0])
    document.documentElement.style.setProperty('--accent-foreground', accent[1])
  }

  applyThemeSettings()

  function notify() {
    if (disposed) return
    revision += 1
    snapshot = buildSnapshot()
    for (const listener of listeners) listener()
  }

  function buildSnapshot(): PluginSnapshot {
    const installed = [...records.values()]
      .sort((a, b) => b.installedAt.localeCompare(a.installedAt))
      .map<InstalledPluginInfo>(record => ({
        manifest: record.manifest,
        source: record.source,
        sourceUrl: record.sourceUrl,
        installedAt: record.installedAt,
        enabled: record.enabled,
        active: thirdFibers.has(record.manifest.id),
        error: errors.get(record.manifest.id),
        settings: record.settings,
        permissions: record.permissions ?? [],
      }))
    const builtins = builtinPlugins.map<BuiltinPluginView>(plugin => ({
      ...plugin,
      enabled: plugin.runtime
        ? builtinEnabled.has(plugin.id)
        : plugin.status === 'active' || plugin.status === 'on-demand',
      active: plugin.runtime ? builtinFibers.has(plugin.id) : plugin.status === 'active',
      error: errors.get(plugin.id),
      values: builtinValues.get(plugin.id) ?? defaultSettings(plugin.settings ?? []),
    }))
    return Object.freeze({
      revision,
      builtins: Object.freeze(builtins),
      installed: Object.freeze(installed),
    })
  }

  function saveRecords() {
    if (!storage) return
    try {
      storage.setItem(recordKey, JSON.stringify([...records.values()]))
    } catch (error) {
      throw new Error(`插件状态无法保存：${errorMessage(error)}`)
    }
  }

  function saveBuiltins() {
    if (!storage) return
    try {
      storage.setItem(builtinKey, JSON.stringify({
        enabled: [...builtinEnabled],
        values: Object.fromEntries(builtinValues),
      }))
    } catch (error) {
      throw new Error(`内置插件状态无法保存：${errorMessage(error)}`)
    }
  }

  async function packageBytes(record: StoredPlugin) {
    const id = record.manifest.id
    const cached = packages.get(id)
    if (cached) return cached
    let stored: string | null = null
    try {
      stored = storage?.getItem(packageKey(id)) ?? null
    } catch {
      stored = null
    }
    if (!stored) throw new Error('插件包已丢失，请重新安装')
    let bytes: Uint8Array
    try {
      bytes = decodeBase64(stored)
    } catch {
      throw new Error('插件包已损坏，请重新安装')
    }
    packages.set(id, bytes)
    return bytes
  }

  async function materialize(record: StoredPlugin) {
    const id = record.manifest.id
    const cached = parsedPackages.get(id)
    if (cached) return cached
    const parsed = await parsePluginPackage(await packageBytes(record), record.manifest.name)
    parsedPackages.set(id, parsed)
    return parsed
  }

  async function loadModule(record: StoredPlugin) {
    const id = record.manifest.id
    const cached = loaded.get(id)
    if (cached) return cached
    const pkg = await materialize(record)
    const entry = pkg.files.get(pkg.entry)
    if (!entry) throw new Error(`插件包中缺少入口文件：${pkg.manifest.main}`)
    const code = new TextDecoder('utf-8', { fatal: false }).decode(entry)
    const module = await withTimeout(importModule(code), timeout, '插件加载超时')
    loaded.set(id, module)
    return module
  }

  function revokeAssets(id: string) {
    const urls = assetUrls.get(id)
    if (urls) {
      for (const url of urls.values()) URL.revokeObjectURL(url)
      assetUrls.delete(id)
    }
  }

  async function assetUrl(id: string, path: string) {
    const record = records.get(id)
    if (!record) throw new Error('没有找到这个插件')
    const normalized = path.replace(/\\/g, '/').replace(/^\.?\//, '')
    const parts = normalized.split('/')
    if (!normalized || normalized.startsWith('/') || parts.some(part => !part || part === '..')) return undefined
    const pkg = await materialize(record)
    const bytes = pkg.assets.get(normalized)
    if (!bytes) return undefined
    let urls = assetUrls.get(id)
    if (!urls) {
      urls = new Map()
      assetUrls.set(id, urls)
    }
    const cached = urls.get(normalized)
    if (cached) return cached
    const url = URL.createObjectURL(new Blob([bytes], { type: mimeType(normalized) }))
    urls.set(normalized, url)
    return url
  }

  async function activateThird(record: StoredPlugin) {
    const id = record.manifest.id
    if (disposed) throw new Error('插件宿主已经停止')
    if (thirdFibers.has(id)) return
    const running = thirdActivating.get(id)
    if (running) return running
    const task = (async () => {
      const module = await loadModule(record)
      if (disposed) throw new Error('插件宿主已经停止')
      let fiber: Fiber | undefined
      try {
        const config = record.manifest.settings.length ? record.settings : undefined
        fiber = ctx.use(capStartup(module.component, timeout), config)
        await withTimeout(Promise.resolve(fiber), timeout + 2_000, '插件启动超时')
      } catch (error) {
        if (fiber) await disposeQuietly(fiber)
        loaded.delete(id)
        throw error
      }
      if (disposed) {
        await disposeQuietly(fiber)
        loaded.delete(id)
        throw new Error('插件宿主已经停止')
      }
      thirdFibers.set(id, fiber)
      errors.delete(id)
    })()
    thirdActivating.set(id, task)
    return task.finally(() => { thirdActivating.delete(id) })
  }

  async function deactivateThird(id: string) {
    const fiber = thirdFibers.get(id)
    thirdFibers.delete(id)
    loaded.delete(id)
    if (fiber) await fiber.dispose()
  }

  async function startBuiltin(plugin: BuiltinPluginInfo) {
    if (!plugin.runtime) throw new Error('这个内置插件不能从插件页启动')
    if (disposed) throw new Error('插件宿主已经停止')
    if (builtinFibers.has(plugin.id)) return
    const running = builtinActivating.get(plugin.id)
    if (running) return running
    const task = (async () => {
      const values = builtinValues.get(plugin.id) ?? defaultSettings(plugin.settings ?? [])
      const component = await withTimeout(
        Promise.resolve(runtimeComponents[plugin.runtime as BuiltinRuntimeKind](values)),
        timeout + 2_000,
        '插件加载超时',
      )
      if (disposed) throw new Error('插件宿主已经停止')
      let fiber: Fiber | undefined
      try {
        const config = plugin.settings?.length ? values : undefined
        fiber = ctx.use(capStartup(component, timeout), config)
        await withTimeout(Promise.resolve(fiber), timeout + 2_000, '插件启动超时')
      } catch (error) {
        if (fiber) await disposeQuietly(fiber)
        throw error
      }
      if (disposed) {
        await disposeQuietly(fiber)
        throw new Error('插件宿主已经停止')
      }
      builtinFibers.set(plugin.id, fiber)
      errors.delete(plugin.id)
    })()
    builtinActivating.set(plugin.id, task)
    return task.finally(() => { builtinActivating.delete(plugin.id) })
  }

  async function stopBuiltin(id: string) {
    const fiber = builtinFibers.get(id)
    builtinFibers.delete(id)
    if (fiber) await fiber.dispose()
  }

  async function installBytes(bytes: Uint8Array, source: PluginSource, sourceUrl: string | undefined, fallbackName: string) {
    if (disposed) throw new Error('插件宿主已经停止')
    if (!bytes.length) throw new Error('插件包是空的')
    if (bytes.length > maxBytes) throw new Error(`插件包不能超过 ${Math.round(maxBytes / 1024)} KB`)
    const pkg = await parsePluginPackage(bytes, fallbackName)
    const manifest = pkg.manifest
    const previous = records.get(manifest.id)
    const entry = pkg.files.get(pkg.entry)
    if (!entry) throw new Error(`插件包中缺少入口文件：${manifest.main}`)
    const entryText = new TextDecoder('utf-8', { fatal: false }).decode(entry)
    const module = await withTimeout(
      importModule(entryText),
      timeout,
      '插件加载超时',
    )
    if (!isComponent(module.component)) throw new Error('插件入口需要导出一个 Cordis 插件函数')
    const record: StoredPlugin = {
      manifest,
      source,
      sourceUrl,
      installedAt: now(),
      // Overwriting an installed plugin keeps its enablement and settings so an
      // update does not silently turn the plugin off.
      enabled: previous?.enabled ?? false,
      settings: normalizeSettingValues(manifest.settings, previous?.settings),
      permissions: scanPackagePermissions(entryText, pkg),
    }
    const previousBytes = previous ? packages.get(manifest.id) : undefined
    const previousPackage = previous ? parsedPackages.get(manifest.id) : undefined
    const previousModule = previous ? loaded.get(manifest.id) : undefined
    let previousStored: string | null = null
    try { previousStored = storage?.getItem(packageKey(manifest.id)) ?? null } catch { /* best effort */ }
    if (previous) {
      const pendingActivation = thirdActivating.get(manifest.id)
      if (pendingActivation) {
        try { await pendingActivation } catch { /* the new package replaces it */ }
      }
      await deactivateThird(manifest.id)
      revokeAssets(manifest.id)
    }
    records.set(manifest.id, record)
    packages.set(manifest.id, bytes)
    parsedPackages.set(manifest.id, pkg)
    loaded.set(manifest.id, module)
    try {
      if (storage) {
        try {
          storage.setItem(packageKey(manifest.id), encodeBase64(bytes))
        } catch (error) {
          throw new Error(`插件包无法保存：${errorMessage(error)}`)
        }
      }
      saveRecords()
    } catch (error) {
      records.delete(manifest.id)
      packages.delete(manifest.id)
      parsedPackages.delete(manifest.id)
      loaded.delete(manifest.id)
      try {
        if (previous) {
          records.set(manifest.id, previous)
          if (previousBytes) packages.set(manifest.id, previousBytes)
          if (previousPackage) parsedPackages.set(manifest.id, previousPackage)
          if (previousModule) loaded.set(manifest.id, previousModule)
          if (previousStored) storage?.setItem(packageKey(manifest.id), previousStored)
          saveRecords()
        } else {
          storage?.removeItem(packageKey(manifest.id))
        }
      } catch {
        // best effort: the original error is the useful one
      }
      throw error
    }
    if (previous?.enabled) {
      try {
        await activateThird(record)
      } catch (error) {
        record.enabled = false
        errors.set(manifest.id, errorMessage(error))
        try { saveRecords() } catch { /* best effort */ }
      }
    }
    notify()
    return snapshot.installed.find(item => item.manifest.id === manifest.id) as InstalledPluginInfo
  }

  async function installFromFile(file: File) {
    if (!/\.zip$/i.test(file.name)) throw new Error('请选择 .zip 插件包')
    if (file.size > maxBytes) throw new Error(`插件包不能超过 ${Math.round(maxBytes / 1024)} KB`)
    return installBytes(
      new Uint8Array(await file.arrayBuffer()),
      'file',
      undefined,
      file.name.replace(/\.zip$/i, ''),
    )
  }

  async function downloadFile(url: string, optional = false): Promise<Uint8Array | undefined> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20_000)
    let response: Response
    try {
      response = await fetcher(url, {
        headers: { accept: 'application/json, text/javascript, text/css, */*' },
        cache: 'no-store',
        signal: controller.signal,
      })
    } catch (error) {
      throw new Error(controller.signal.aborted ? '下载插件文件超时' : `无法下载插件文件：${errorMessage(error)}`)
    } finally {
      clearTimeout(timer)
    }
    if (optional && response.status === 404) return undefined
    if (!response.ok) throw new Error(`下载插件文件失败（HTTP ${response.status}）`)
    const length = Number(response.headers.get('content-length') ?? 0)
    if (length > maxBytes) throw new Error(`插件文件不能超过 ${Math.round(maxBytes / 1024)} KB`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > maxBytes) throw new Error(`插件文件不能超过 ${Math.round(maxBytes / 1024)} KB`)
    return bytes
  }

  async function installFromGitHub(target: PluginGitHubTarget) {
    if (disposed) throw new Error('插件宿主已经停止')
    const refs = target.ref ? [target.ref] : ['main', 'master']
    let base = ''
    let manifestBytes: Uint8Array | undefined
    for (const ref of refs) {
      const candidate = await downloadFile(`${githubRawBase(target.owner, target.repo, ref, target.path)}plugin.json`, true)
      if (candidate) {
        base = githubRawBase(target.owner, target.repo, ref, target.path)
        manifestBytes = candidate
        break
      }
    }
    if (!manifestBytes) {
      throw new Error('仓库中找不到 plugin.json，请确认插件目录，或粘贴插件目录的链接')
    }
    const document = parsePluginManifest(
      new TextDecoder('utf-8', { fatal: false }).decode(manifestBytes),
      target.repo,
    )
    const files = new Map<string, Uint8Array>()
    let total = 0
    const add = (path: string, bytes: Uint8Array) => {
      total += bytes.length
      if (total > maxBytes) throw new Error(`插件文件总大小不能超过 ${Math.round(maxBytes / 1024)} KB`)
      files.set(path, bytes)
    }
    add('plugin.json', manifestBytes)
    const entry = await downloadFile(`${base}${encodePath(document.manifest.main)}`, true)
    if (!entry) throw new Error(`仓库中缺少入口文件：${document.manifest.main}`)
    add(document.manifest.main, entry)
    if (!files.has('style.css')) {
      const style = await downloadFile(`${base}style.css`, true)
      if (style) add('style.css', style)
    }
    for (const asset of document.assets) {
      if (files.has(asset)) continue
      const bytes = await downloadFile(`${base}${encodePath(asset)}`, true)
      if (!bytes) throw new Error(`仓库中缺少插件资源：${asset}`)
      add(asset, bytes)
    }
    return installBytes(writeZip(files), 'github', target.sourceUrl, target.repo)
  }

  async function installZipUrl(target: PluginZipTarget) {
    let response: Response
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20_000)
    try {
      response = await fetcher(target.url, {
        headers: { accept: 'application/zip, application/octet-stream, */*' },
        cache: 'no-store',
        signal: controller.signal,
      })
    } catch (error) {
      throw new Error(controller.signal.aborted ? '下载插件包超时' : `无法下载插件包：${errorMessage(error)}`)
    } finally {
      clearTimeout(timer)
    }
    if (!response.ok) throw new Error(`下载插件包失败（HTTP ${response.status}）`)
    const length = Number(response.headers.get('content-length') ?? 0)
    if (length > maxBytes) throw new Error(`插件包不能超过 ${Math.round(maxBytes / 1024)} KB`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const filename = filenameFromUrl(target.url).replace(/\.zip$/i, '')
    return installBytes(bytes, 'github', target.sourceUrl, filename || 'plugin')
  }

  async function installFromUrl(input: string) {
    const target = resolvePluginTarget(input)
    return target.kind === 'github' ? installFromGitHub(target) : installZipUrl(target)
  }

  async function enable(id: string) {
    const record = records.get(id)
    if (!record) throw new Error('没有找到这个插件')
    if (thirdFibers.has(id)) return
    try {
      await activateThird(record)
      record.enabled = true
      errors.delete(id)
      saveRecords()
    } catch (error) {
      record.enabled = false
      errors.set(id, errorMessage(error))
      await deactivateThird(id).catch(() => {})
      try { saveRecords() } catch { /* the original error is the useful one */ }
      notify()
      throw new Error(`无法启用「${record.manifest.name}」：${errorMessage(error)}`)
    }
    notify()
  }

  async function disable(id: string) {
    const record = records.get(id)
    if (!record) throw new Error('没有找到这个插件')
    try {
      await deactivateThird(id)
    } catch (error) {
      errors.set(id, errorMessage(error))
      notify()
      throw new Error(`无法停用「${record.manifest.name}」：${errorMessage(error)}`)
    }
    record.enabled = false
    errors.delete(id)
    try {
      saveRecords()
    } catch (error) {
      notify()
      throw new Error(`无法停用「${record.manifest.name}」：${errorMessage(error)}`)
    }
    notify()
  }

  async function uninstall(id: string) {
    const record = records.get(id)
    if (!record) throw new Error('没有找到这个插件')
    await deactivateThird(id)
    records.delete(id)
    errors.delete(id)
    try {
      saveRecords()
    } catch (error) {
      records.set(id, record)
      if (record.enabled) {
        try {
          await activateThird(record)
        } catch (next) {
          record.enabled = false
          errors.set(id, errorMessage(next))
        }
      }
      notify()
      throw new Error(`无法卸载「${record.manifest.name}」：${errorMessage(error)}`)
    }
    try { storage?.removeItem(packageKey(id)) } catch { /* best effort */ }
    packages.delete(id)
    parsedPackages.delete(id)
    loaded.delete(id)
    revokeAssets(id)
    notify()
  }

  async function updateSettings(id: string, values: Record<string, PluginSettingValue>) {
    const record = records.get(id)
    if (!record) throw new Error('没有找到这个插件')
    const previous = record.settings
    record.settings = normalizeSettingValues(record.manifest.settings, values)
    try {
      saveRecords()
    } catch (error) {
      record.settings = previous
      throw error
    }
    notify()
    if (!record.enabled) return
    try {
      await deactivateThird(id)
      await activateThird(record)
      notify()
    } catch (error) {
      record.enabled = false
      errors.set(id, errorMessage(error))
      try { saveRecords() } catch { /* keep the settings */ }
      notify()
      throw new Error(`设置已保存，但插件重启失败：${errorMessage(error)}`)
    }
  }

  function builtinDescriptor(id: string) {
    const plugin = builtinPlugins.find(item => item.id === id)
    if (!plugin) throw new Error('没有找到这个内置插件')
    return plugin
  }

  async function enableBuiltin(id: string) {
    const plugin = builtinDescriptor(id)
    if (!plugin.runtime) throw new Error('这个内置插件不能单独启用')
    if (builtinFibers.has(id)) return
    try {
      await startBuiltin(plugin)
      builtinEnabled.add(id)
      errors.delete(id)
      saveBuiltins()
    } catch (error) {
      builtinEnabled.delete(id)
      errors.set(id, errorMessage(error))
      await stopBuiltin(id).catch(() => {})
      try { saveBuiltins() } catch { /* the original error is the useful one */ }
      notify()
      throw new Error(`无法启用「${plugin.name}」：${errorMessage(error)}`)
    }
    notify()
  }

  async function disableBuiltin(id: string) {
    const plugin = builtinDescriptor(id)
    if (!plugin.runtime) throw new Error('这个内置插件不能单独停用')
    try {
      await stopBuiltin(id)
    } catch (error) {
      errors.set(id, errorMessage(error))
      notify()
      throw new Error(`无法关闭「${plugin.name}」：${errorMessage(error)}`)
    }
    builtinEnabled.delete(id)
    errors.delete(id)
    try {
      saveBuiltins()
    } catch (error) {
      notify()
      throw new Error(`无法关闭「${plugin.name}」：${errorMessage(error)}`)
    }
    notify()
  }

  async function updateBuiltinSettings(id: string, values: Record<string, PluginSettingValue>) {
    const plugin = builtinDescriptor(id)
    const fields = plugin.settings ?? []
    const next = normalizeSettingValues(fields, values)
    if (id === 'leaf.native.secrets') {
      const owner = next.owner
      if (typeof owner !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(owner)) {
        throw new Error('密钥所有者只能使用 1–80 个字母、数字、点、下划线或短横线')
      }
    }
    builtinValues.set(id, next)
    try {
      saveBuiltins()
    } catch (error) {
      throw error
    }
    if (id === 'leaf.theme.default') applyThemeSettings()
    notify()
    if (!plugin.runtime || !builtinEnabled.has(id)) return
    try {
      await stopBuiltin(id)
      await startBuiltin(plugin)
      notify()
    } catch (error) {
      builtinEnabled.delete(id)
      errors.set(id, errorMessage(error))
      try { saveBuiltins() } catch { /* keep the settings */ }
      notify()
      throw new Error(`设置已保存，但插件重启失败：${errorMessage(error)}`)
    }
  }

  async function restore() {
    if (restoring) return restoring
    restoring = (async () => {
      if (disposed) return
      await hydratePermissions().catch(() => {})
      let changed = false
      for (const plugin of builtinPlugins) {
        if (!plugin.runtime || !builtinEnabled.has(plugin.id)) continue
        try {
          await startBuiltin(plugin)
        } catch (error) {
          builtinEnabled.delete(plugin.id)
          errors.set(plugin.id, errorMessage(error))
          changed = true
        }
      }
      const pending = [...records.values()]
        .filter(record => record.enabled)
        .sort((a, b) => a.installedAt.localeCompare(b.installedAt))
      for (const record of pending) {
        try {
          await activateThird(record)
        } catch (error) {
          record.enabled = false
          errors.set(record.manifest.id, errorMessage(error))
          changed = true
        }
      }
      if (changed) {
        try { saveBuiltins() } catch { /* keep loaded plugins for this session */ }
        try { saveRecords() } catch { /* keep loaded plugins for this session */ }
      }
      notify()
    })().finally(() => { restoring = undefined })
    return restoring
  }

  const service: PluginService = {
    get persistent() { return Boolean(storage) },
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    installFromUrl,
    installFromFile,
    enable,
    disable,
    uninstall,
    updateSettings,
    enableBuiltin,
    disableBuiltin,
    updateBuiltinSettings,
    assetUrl,
  }

  async function dispose() {
    if (disposed) return
    disposed = true
    listeners.clear()
    const pending = [...builtinFibers.values(), ...thirdFibers.values()]
    builtinFibers.clear()
    thirdFibers.clear()
    loaded.clear()
    for (const id of assetUrls.keys()) revokeAssets(id)
    await Promise.all(pending.map(disposeQuietly))
    if (typeof document !== 'undefined') {
      document.documentElement.style.removeProperty('--icon-tone-opacity')
      document.documentElement.style.removeProperty('--accent')
      document.documentElement.style.removeProperty('--accent-foreground')
    }
  }

  void hydratePermissions().catch(() => {})

  return { service, restore, dispose }
}

export interface PluginHostOptions extends PluginManagerOptions {}

export function pluginHostPlugin(ctx: LeafContext, options: PluginHostOptions = {}) {
  const manager = createPluginManager(ctx, options)
  const provide = ctx.provide('plugins', manager.service)
  ctx.effect(() => () => { void manager.dispose() })
  void manager.restore()
  return provide
}
