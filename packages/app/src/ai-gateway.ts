import {
  AI_PROTOCOLS, fetchProviderModels, normalizeBaseUrl,
  type AIProtocol, type AIProviderConfig,
} from '@leaf-agent/plugin-ai-gateway'

export const AI_GATEWAY_STORAGE_KEY = 'leaf-agent:ai-gateway:v1'
const legacyBuiltinKey = 'leaf-agent:plugins:builtins:v1'
const maxProviders = 40
const maxModels = 500
const maxKeyLength = 4096

export interface AIGatewayProviderView {
  readonly id: string
  readonly name: string
  readonly protocol: AIProtocol
  readonly baseUrl: string
  readonly apiVersion?: string
  readonly hasApiKey: boolean
  readonly models: readonly string[]
  readonly modelsUpdatedAt?: string
}

export interface AIGatewaySnapshot {
  readonly revision: number
  readonly providers: readonly AIGatewayProviderView[]
  readonly defaultProviderId: string
}

export interface AIGatewayProviderInput {
  readonly id?: string
  readonly name: string
  readonly protocol: AIProtocol
  readonly baseUrl: string
  /** undefined keeps the stored key, null clears it, a string replaces it. */
  readonly apiKey?: string | null
  readonly apiVersion?: string
  readonly models?: readonly string[]
}

export interface AIGatewayStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

interface SavedProvider {
  id: string
  name: string
  protocol: AIProtocol
  baseUrl: string
  apiKey: string
  apiVersion: string
  models: string[]
  modelsUpdatedAt: string
}

interface SavedState {
  version: 1
  defaultProviderId: string
  providers: SavedProvider[]
}

export interface AIGatewayStore {
  snapshot(): AIGatewaySnapshot
  subscribe(listener: () => void): () => void
  configs(): readonly AIProviderConfig[]
  providerOptions(): readonly { label: string; value: string }[]
  modelOptions(providerId: string): readonly { label: string; value: string }[]
  saveProvider(input: AIGatewayProviderInput): string
  removeProvider(id: string): void
  setDefaultProvider(id: string): void
  setModels(id: string, models: readonly string[]): void
  /** Query the provider's model endpoint and replace the cached list. */
  refreshModels(id: string, signal?: AbortSignal): Promise<readonly string[]>
  /** Exposed for tests and host-side diagnostics; never render this in plugin UI. */
  secret(id: string): string | undefined
}

function defaultStorage(): AIGatewayStorage | undefined {
  try { return globalThis.localStorage } catch { return undefined }
}

function cleanModels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const value = item.trim()
    if (!value || value.length > 200 || result.includes(value)) continue
    result.push(value)
    if (result.length >= maxModels) break
  }
  return result
}

function isProtocol(value: unknown): value is AIProtocol {
  return typeof value === 'string' && AI_PROTOCOLS.some(item => item.value === value)
}

function providerId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return `ai-${crypto.randomUUID()}`
  } catch { /* fall through */ }
  return `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function normalizeSaved(raw: unknown): SavedProvider | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const source = raw as Record<string, unknown>
  const id = typeof source.id === 'string' ? source.id.trim() : ''
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) return undefined
  const name = typeof source.name === 'string' ? source.name.trim().slice(0, 60) : ''
  if (!name) return undefined
  if (!isProtocol(source.protocol)) return undefined
  let baseUrl: string
  try { baseUrl = normalizeBaseUrl(typeof source.baseUrl === 'string' ? source.baseUrl : '') } catch { return undefined }
  const apiKey = typeof source.apiKey === 'string' ? source.apiKey.trim().slice(0, maxKeyLength) : ''
  const apiVersion = typeof source.apiVersion === 'string' ? source.apiVersion.trim().slice(0, 40) : ''
  return {
    id, name, protocol: source.protocol, baseUrl, apiKey, apiVersion,
    models: cleanModels(source.models),
    modelsUpdatedAt: typeof source.modelsUpdatedAt === 'string' ? source.modelsUpdatedAt.slice(0, 40) : '',
  }
}

function readState(storage: AIGatewayStorage | undefined): SavedState {
  const empty: SavedState = { version: 1, defaultProviderId: '', providers: [] }
  if (!storage) return empty
  try {
    const raw = storage.getItem(AI_GATEWAY_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { defaultProviderId?: unknown; providers?: unknown }
      const providers: SavedProvider[] = []
      for (const item of Array.isArray(parsed.providers) ? parsed.providers : []) {
        const provider = normalizeSaved(item)
        if (!provider || providers.some(existing => existing.id === provider.id)) continue
        providers.push(provider)
        if (providers.length >= maxProviders) break
      }
      const requested = typeof parsed.defaultProviderId === 'string' ? parsed.defaultProviderId : ''
      const defaultProviderId = providers.some(provider => provider.id === requested)
        ? requested
        : providers[0]?.id ?? ''
      return { version: 1, defaultProviderId, providers }
    }
    // One-time convenience: carry over the old built-in route URLs if any.
    const legacyRaw = storage.getItem(legacyBuiltinKey)
    if (!legacyRaw) return empty
    const legacy = JSON.parse(legacyRaw) as { values?: Record<string, unknown> }
    const values = legacy.values?.['leaf.ai.router']
    if (!values || typeof values !== 'object') return empty
    const source = values as Record<string, unknown>
    const providers: SavedProvider[] = []
    for (const [label, key] of [['本地服务', 'localBaseUrl'], ['云端服务', 'cloudBaseUrl']] as const) {
      const rawUrl = typeof source[key] === 'string' ? source[key].trim() : ''
      if (!rawUrl) continue
      let baseUrl: string
      try { baseUrl = normalizeBaseUrl(rawUrl) } catch { continue }
      providers.push({
        id: providerId(), name: label, protocol: 'openai-chat', baseUrl,
        apiKey: '', apiVersion: '', models: [], modelsUpdatedAt: '',
      })
    }
    return { version: 1, defaultProviderId: providers[0]?.id ?? '', providers }
  } catch {
    return empty
  }
}

function toConfig(provider: SavedProvider): AIProviderConfig {
  return {
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    ...(provider.apiKey ? { apiKey: provider.apiKey } : {}),
    ...(provider.apiVersion ? { apiVersion: provider.apiVersion } : {}),
    models: [...provider.models],
  }
}

function toView(provider: SavedProvider): AIGatewayProviderView {
  return {
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    ...(provider.apiVersion ? { apiVersion: provider.apiVersion } : {}),
    hasApiKey: Boolean(provider.apiKey),
    models: [...provider.models],
    ...(provider.modelsUpdatedAt ? { modelsUpdatedAt: provider.modelsUpdatedAt } : {}),
  }
}

export function createAIGatewayStore(
  storage: AIGatewayStorage | undefined = defaultStorage(),
  fetcher: typeof globalThis.fetch = globalThis.fetch,
): AIGatewayStore {
  let state = readState(storage)
  let revision = 0
  const listeners = new Set<() => void>()
  let snapshot: AIGatewaySnapshot = buildSnapshot()

  function buildSnapshot(): AIGatewaySnapshot {
    return {
      revision,
      providers: state.providers.map(toView),
      defaultProviderId: state.defaultProviderId,
    }
  }

  function persist() {
    if (!storage) return
    try {
      storage.setItem(AI_GATEWAY_STORAGE_KEY, JSON.stringify(state))
    } catch {
      /* storage full or unavailable: keep the in-memory configuration */
    }
  }

  function notify() {
    revision += 1
    snapshot = buildSnapshot()
    persist()
    for (const listener of [...listeners]) {
      try { listener() } catch { /* a bad subscriber must not break the store */ }
    }
  }

  function find(id: string): SavedProvider {
    const provider = state.providers.find(item => item.id === id)
    if (!provider) throw new Error('未找到 AI 服务配置')
    return provider
  }

  return {
    snapshot: () => snapshot,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    configs() {
      return state.providers.map(toConfig)
    },
    providerOptions() {
      return state.providers.map(provider => ({ label: provider.name, value: provider.id }))
    },
    modelOptions(providerId) {
      const provider = state.providers.find(item => item.id === providerId)
      return (provider?.models ?? []).map(model => ({ label: model, value: model }))
    },
    saveProvider(input) {
      const name = typeof input?.name === 'string' ? input.name.trim().slice(0, 60) : ''
      if (!name) throw new Error('请填写服务名称')
      if (!isProtocol(input.protocol)) throw new Error('请选择 AI 协议')
      const baseUrl = normalizeBaseUrl(typeof input.baseUrl === 'string' ? input.baseUrl : '')
      const apiVersion = typeof input.apiVersion === 'string' ? input.apiVersion.trim().slice(0, 40) : ''
      const existing = input.id ? state.providers.find(item => item.id === input.id) : undefined
      if (input.id && !existing) throw new Error('未找到要修改的 AI 服务')
      if (!existing && state.providers.length >= maxProviders) throw new Error(`AI 服务不能超过 ${maxProviders} 个`)
      const models = input.models !== undefined
        ? cleanModels(input.models)
        : existing && existing.protocol === input.protocol && existing.baseUrl === baseUrl
          ? [...existing.models]
          : []
      let apiKey = existing?.apiKey ?? ''
      if (input.apiKey === null) apiKey = ''
      else if (typeof input.apiKey === 'string') apiKey = input.apiKey.trim().slice(0, maxKeyLength)
      const next: SavedProvider = {
        id: existing?.id ?? providerId(),
        name, protocol: input.protocol, baseUrl, apiKey, apiVersion, models,
        modelsUpdatedAt: existing && existing.baseUrl === baseUrl && existing.protocol === input.protocol
          ? existing.modelsUpdatedAt
          : '',
      }
      if (existing) state.providers = state.providers.map(item => item.id === existing.id ? next : item)
      else state.providers = [...state.providers, next]
      if (!state.providers.some(provider => provider.id === state.defaultProviderId)) {
        state.defaultProviderId = state.providers[0]?.id ?? ''
      }
      notify()
      return next.id
    },
    removeProvider(id) {
      if (!state.providers.some(provider => provider.id === id)) return
      state.providers = state.providers.filter(provider => provider.id !== id)
      if (state.defaultProviderId === id) state.defaultProviderId = state.providers[0]?.id ?? ''
      notify()
    },
    setDefaultProvider(id) {
      if (id && !state.providers.some(provider => provider.id === id)) throw new Error('未找到 AI 服务配置')
      if (state.defaultProviderId === id) return
      state.defaultProviderId = id
      notify()
    },
    setModels(id, models) {
      const provider = find(id)
      const next = cleanModels(models)
      if (provider.models.length === next.length && provider.models.every((value, index) => value === next[index])) return
      provider.models = next
      provider.modelsUpdatedAt = new Date().toISOString()
      notify()
    },
    async refreshModels(id, signal) {
      const provider = find(id)
      // Drop the cached fallback so a connection test cannot succeed offline.
      const remote = await fetchProviderModels({ ...toConfig(provider), models: [] }, fetcher, signal ?? new AbortController().signal)
      // Keep manually entered models when a compatible service exposes no list.
      if (remote.length) this.setModels(id, remote)
      return remote
    },
    secret(id) {
      return state.providers.find(provider => provider.id === id)?.apiKey || undefined
    },
  }
}

export const aiGateway = createAIGatewayStore()
