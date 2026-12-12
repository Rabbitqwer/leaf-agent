import { readZip } from './zip.js'

export const PLUGIN_CATEGORIES = ['界面', '存储', '工作区', 'AI', '媒体', '原生', '扩展', '工具', '其他'] as const
export type PluginCategory = typeof PLUGIN_CATEGORIES[number]

export type PluginSettingValue = string | number | boolean

export interface PluginSettingOption {
  readonly label: string
  readonly value: string
}

/**
 * Host-provided option lists. `ai-providers` reads the AI gateway provider
 * list, `ai-models` reads the model list cached for the field in `dependsOn`.
 */
export type PluginSettingOptionSource = 'ai-providers' | 'ai-models'

export interface PluginSettingField {
  readonly key: string
  readonly label: string
  readonly type: 'text' | 'number' | 'boolean' | 'select'
  readonly description?: string
  readonly placeholder?: string
  readonly default: PluginSettingValue
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly options?: readonly PluginSettingOption[]
  readonly source?: PluginSettingOptionSource
  /** Key of the provider select that this model select follows. */
  readonly dependsOn?: string
}

export interface PluginManifest {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly category: PluginCategory
  readonly description: string
  readonly author?: string
  readonly homepage?: string
}

export interface InstalledManifest extends PluginManifest {
  /** Entry module inside the package, relative to plugin.json. */
  readonly main: string
  readonly settings: readonly PluginSettingField[]
}

export interface ParsedPluginPackage {
  readonly manifest: InstalledManifest
  readonly root: string
  /** Full path of the entry module inside the zip. */
  readonly entry: string
  readonly files: ReadonlyMap<string, Uint8Array>
  /** Files relative to plugin.json, excluding plugin.json and the entry. */
  readonly assets: ReadonlyMap<string, Uint8Array>
}

export type PluginSettings = Readonly<Record<string, PluginSettingValue>>

export interface PluginManifestDocument {
  readonly manifest: InstalledManifest
  /** Extra files declared in plugin.json, relative to the manifest. */
  readonly assets: readonly string[]
}

const reservedPrefix = 'leaf.'
const maxSettingsFields = 24
const settingKeyPattern = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/
const categoryAliases: Record<string, PluginCategory> = {
  ui: '界面',
  theme: '界面',
  storage: '存储',
  workspace: '工作区',
  ai: 'AI',
  media: '媒体',
  native: '原生',
  extension: '扩展',
  extensions: '扩展',
  tool: '工具',
  tools: '工具',
  other: '其他',
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 48)
}

function text(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, limit) : undefined
}

function normalizeRelativePath(value: string, label = 'main'): string {
  const source = value.replace(/\\/g, '/')
  if (source.startsWith('/') || /^[a-zA-Z]:/.test(source)) throw new Error(`plugin.json 的 ${label} 不能是绝对路径`)
  const parts: string[] = []
  for (const part of source.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') throw new Error(`plugin.json 的 ${label} 不能跳出插件包`)
    parts.push(part)
  }
  const result = parts.join('/')
  if (!result) throw new Error(`plugin.json 的 ${label} 不能为空`)
  return result
}

export function normalizeSettingFields(raw: unknown): readonly PluginSettingField[] {
  if (raw === undefined) return Object.freeze([])
  if (!Array.isArray(raw)) throw new Error('plugin.json 的 settings 必须是数组')
  if (raw.length > maxSettingsFields) throw new Error(`插件设置项不能超过 ${maxSettingsFields} 个`)
  const keys = new Set<string>()
  const fields: PluginSettingField[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new Error('插件设置项格式不正确')
    const source = item as Record<string, unknown>
    const key = typeof source.key === 'string' ? source.key.trim() : ''
    if (!settingKeyPattern.test(key)) throw new Error(`插件设置 key 无效：${key || '(空)'}`)
    if (keys.has(key)) throw new Error(`插件设置 key 重复：${key}`)
    keys.add(key)
    const type = source.type
    if (type !== 'text' && type !== 'number' && type !== 'boolean' && type !== 'select') {
      throw new Error(`插件设置 ${key} 的 type 无效`)
    }
    const label = text(source.label, 60) ?? key
    const description = text(source.description, 200)
    if (type === 'text') {
      const placeholder = text(source.placeholder, 80)
      const value = typeof source.default === 'string' ? source.default.slice(0, 2000) : ''
      fields.push({ key, label, type, description, placeholder, default: value })
      continue
    }
    if (type === 'boolean') {
      fields.push({ key, label, type, description, default: source.default === true })
      continue
    }
    if (type === 'number') {
      if (source.min !== undefined && (typeof source.min !== 'number' || !Number.isFinite(source.min))) {
        throw new Error(`插件设置 ${key} 的 min 无效`)
      }
      if (source.max !== undefined && (typeof source.max !== 'number' || !Number.isFinite(source.max))) {
        throw new Error(`插件设置 ${key} 的 max 无效`)
      }
      if (source.step !== undefined && (typeof source.step !== 'number' || !Number.isFinite(source.step) || source.step <= 0)) {
        throw new Error(`插件设置 ${key} 的 step 无效`)
      }
      const min = source.min as number | undefined
      const max = source.max as number | undefined
      const step = source.step as number | undefined
      if (min !== undefined && max !== undefined && min > max) throw new Error(`插件设置 ${key} 的 min 不能大于 max`)
      let value = typeof source.default === 'number' && Number.isFinite(source.default) ? source.default : (min ?? 0)
      if (min !== undefined) value = Math.max(min, value)
      if (max !== undefined) value = Math.min(max, value)
      fields.push({ key, label, type, description, default: value, min, max, step })
      continue
    }
    const options: PluginSettingOption[] = []
    if (Array.isArray(source.options)) {
      for (const option of source.options.slice(0, 24)) {
        if (!option || typeof option !== 'object') continue
        const value = text((option as Record<string, unknown>).value, 200)
        if (!value || options.some(existing => existing.value === value)) continue
        const optionLabel = text((option as Record<string, unknown>).label, 60) ?? value
        options.push({ label: optionLabel, value })
      }
    }
    const sourceName = source.source
    if (sourceName !== undefined && sourceName !== 'ai-providers' && sourceName !== 'ai-models') {
      throw new Error(`插件设置 ${key} 的 source 无效`)
    }
    const optionSource = sourceName as PluginSettingOptionSource | undefined
    let dependsOn: string | undefined
    if (optionSource === 'ai-models') {
      const parent = text(source.dependsOn, 64)
      const parentField = parent ? fields.find(field => field.key === parent) : undefined
      if (!parent || parentField?.type !== 'select' || parentField.source !== 'ai-providers') {
        throw new Error(`插件设置 ${key} 的 dependsOn 必须指向之前的 AI 服务选择项`)
      }
      dependsOn = parent
    } else if (source.dependsOn !== undefined) {
      throw new Error(`插件设置 ${key} 只有 source 为 ai-models 时才能使用 dependsOn`)
    }
    if (!optionSource && !options.length) throw new Error(`插件设置 ${key} 至少需要一个选项`)
    const value = optionSource
      ? (typeof source.default === 'string' ? source.default.slice(0, 200) : '')
      : typeof source.default === 'string' && options.some(option => option.value === source.default)
        ? source.default
        : options[0].value
    fields.push({
      key, label, type, description, default: value, options,
      ...(optionSource ? { source: optionSource } : {}),
      ...(dependsOn ? { dependsOn } : {}),
    })
  }
  return Object.freeze(fields)
}

export function defaultSettings(fields: readonly PluginSettingField[]): PluginSettings {
  const values: Record<string, PluginSettingValue> = {}
  for (const field of fields) values[field.key] = field.default
  return Object.freeze(values)
}

export function normalizeSettingValues(fields: readonly PluginSettingField[], raw: unknown): PluginSettings {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const values: Record<string, PluginSettingValue> = {}
  for (const field of fields) {
    const candidate = source[field.key]
    if (field.type === 'text') {
      values[field.key] = typeof candidate === 'string' ? candidate.slice(0, 2000) : field.default
    } else if (field.type === 'boolean') {
      values[field.key] = typeof candidate === 'boolean' ? candidate : field.default
    } else if (field.type === 'number') {
      let value = typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : Number(field.default)
      if (field.min !== undefined) value = Math.max(field.min, value)
      if (field.max !== undefined) value = Math.min(field.max, value)
      values[field.key] = value
    } else {
      values[field.key] = typeof candidate === 'string' && (field.source || field.options?.some(option => option.value === candidate))
        ? candidate.slice(0, 200)
        : field.default
    }
  }
  return Object.freeze(values)
}

function parseManifest(raw: unknown, fallbackName: string, main: string, settings: readonly PluginSettingField[]): InstalledManifest {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const claimedId = typeof source.id === 'string' ? source.id.trim().toLowerCase() : ''
  const id = claimedId || `plugin.${slugify(fallbackName) || Math.random().toString(36).slice(2, 8)}`
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) {
    throw new Error('plugin.json 的 id 只能包含小写字母、数字、点、下划线或短横线')
  }
  if (id.startsWith(reservedPrefix)) throw new Error('第三方插件不能使用 leaf. 开头的保留 id')
  const name = text(source.name, 48) ?? text(fallbackName, 48) ?? '未命名插件'
  const version = text(source.version, 32) ?? '0.1.0'
  const claimedCategory = text(source.category, 20) ?? ''
  const category = (PLUGIN_CATEGORIES as readonly string[]).includes(claimedCategory)
    ? claimedCategory as PluginCategory
    : categoryAliases[claimedCategory.toLowerCase()] ?? '其他'
  const description = text(source.description, 240) ?? ''
  const author = text(source.author, 60)
  const homepage = text(source.homepage, 200)
  return { id, name, version, category, description, author, homepage, main, settings }
}

function normalizeAssetPaths(raw: unknown, main: string): readonly string[] {
  if (raw === undefined) return Object.freeze([])
  if (!Array.isArray(raw)) throw new Error('plugin.json 的 assets 必须是数组')
  const paths: string[] = []
  for (const item of raw.slice(0, 64)) {
    if (typeof item !== 'string' || !item.trim()) continue
    const path = normalizeRelativePath(item.trim(), 'assets')
    if (path === 'plugin.json' || path === main || paths.includes(path)) continue
    paths.push(path)
  }
  return Object.freeze(paths)
}

/** Parse a plugin.json document without a zip container (used by GitHub installs). */
export function parsePluginManifest(content: string, fallbackName: string): PluginManifestDocument {
  let raw: unknown
  try {
    raw = JSON.parse(content.replace(/^﻿/, ''))
  } catch {
    throw new Error('plugin.json 不是有效的 JSON')
  }
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const main = normalizeRelativePath(typeof source.main === 'string' && source.main.trim() ? source.main.trim() : 'index.js')
  if (!/\.(?:js|mjs)$/i.test(main)) throw new Error('plugin.json 的 main 必须是 .js 或 .mjs 文件')
  const settings = normalizeSettingFields(source.settings)
  const manifest = parseManifest(raw, fallbackName, main, settings)
  const assets = normalizeAssetPaths(source.assets, main)
  return { manifest, assets }
}

export async function parsePluginPackage(bytes: Uint8Array, fallbackName: string): Promise<ParsedPluginPackage> {
  const entries = await readZip(bytes)
  const files = new Map<string, Uint8Array>()
  for (const entry of entries) files.set(entry.path, entry.bytes)
  const manifests = entries.filter(entry => entry.path === 'plugin.json' || entry.path.endsWith('/plugin.json'))
  if (!manifests.length) throw new Error('插件包缺少 plugin.json')
  if (manifests.length > 1) throw new Error('插件包中只能有一个 plugin.json')
  const manifestPath = manifests[0].path
  const root = manifestPath.slice(0, -'plugin.json'.length).replace(/\/$/, '')
  const content = new TextDecoder('utf-8', { fatal: false }).decode(manifests[0].bytes)
  const { manifest } = parsePluginManifest(content, fallbackName)
  const main = manifest.main
  const entry = root ? `${root}/${main}` : main
  if (!files.has(entry)) throw new Error(`插件包中缺少入口文件：${main}`)
  const assets = new Map<string, Uint8Array>()
  const prefix = root ? `${root}/` : ''
  for (const file of entries) {
    if (prefix && !file.path.startsWith(prefix)) continue
    if (file.path === manifestPath || file.path === entry) continue
    const relative = prefix ? file.path.slice(prefix.length) : file.path
    if (!relative || relative === 'plugin.json' || relative === main) continue
    assets.set(relative, file.bytes)
  }
  return { manifest, root, entry, files, assets }
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

export function decodeBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}
