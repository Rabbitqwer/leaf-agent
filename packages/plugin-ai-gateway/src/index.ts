import type { Context } from 'cordis'
import { AI_PROVIDER_PRESETS } from './presets.js'
import { fetchProviderModels, streamProvider } from './protocols.js'
import type {
  AIGatewayPluginOptions, AIGatewayService, AIGatewayStreamRequest, AIProviderConfig,
  AIProviderInfo, AIService, AIStreamRequest, FetchLike,
} from './types.js'

export { AI_PROTOCOLS } from './types.js'
export { AI_PROVIDER_PRESETS } from './presets.js'
export { fetchProviderModels, normalizeBaseUrl } from './protocols.js'
export type * from './types.js'

export interface AIGatewayHandle {
  readonly gateway: AIGatewayService
  /** Historical ctx.ai surface; `route` is now the provider config id. */
  readonly ai: AIService
  dispose(): void
}

function providerInfo(provider: AIProviderConfig): AIProviderInfo {
  return {
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    models: [...(provider.models ?? [])],
  }
}

function abortReason(message: string): DOMException {
  return new DOMException(message, 'AbortError')
}

function validateRequest(request: AIGatewayStreamRequest | AIStreamRequest): void {
  if (!request || typeof request !== 'object') throw new Error('AI 请求无效')
  if (typeof request.model !== 'string' || !request.model.trim()) throw new Error('请先选择或填写模型')
  if (!Array.isArray(request.messages) || !request.messages.length) throw new Error('对话不能为空')
  for (const message of request.messages) {
    if (!message || (message.role !== 'system' && message.role !== 'user' && message.role !== 'assistant')) {
      throw new Error('AI 消息角色无效')
    }
    if (typeof message.content !== 'string') throw new Error('AI 消息内容无效')
  }
}

export function createAiGateway(options: AIGatewayPluginOptions): AIGatewayHandle {
  const fetcher: FetchLike | undefined = options.fetch ?? globalThis.fetch?.bind(globalThis)
  if (!fetcher) throw new Error('当前环境不支持网络请求')
  const network: FetchLike = fetcher
  const getProviders = options.getProviders ?? (() => [])
  const getDefaultProviderId = options.getDefaultProviderId ?? (() => undefined)
  const subscribe = options.subscribe ?? (() => () => {})
  let disposed = false
  const active = new Set<AbortController>()

  function providers(): AIProviderConfig[] {
    return [...getProviders()]
  }

  function find(providerId: string): AIProviderConfig {
    if (disposed) throw abortReason('AI 网关已停止')
    if (typeof providerId !== 'string' || !providerId.trim()) throw new Error('请先选择 AI 服务')
    const provider = providers().find(item => item.id === providerId)
    if (!provider) throw new Error(`未找到 AI 服务配置：${providerId}`)
    return provider
  }

  const gateway: AIGatewayService = {
    subscribe(listener) {
      if (typeof listener !== 'function') throw new Error('订阅回调无效')
      return subscribe(listener)
    },
    providers() {
      return providers().map(providerInfo)
    },
    provider(providerId) {
      const provider = providers().find(item => item.id === providerId)
      return provider ? providerInfo(provider) : undefined
    },
    async listModels(providerId, listOptions) {
      const provider = find(providerId)
      const controller = new AbortController()
      active.add(controller)
      const caller = listOptions?.signal
      const abort = () => controller.abort(caller?.reason ?? abortReason('获取模型列表已取消'))
      if (caller?.aborted) abort()
      else caller?.addEventListener('abort', abort, { once: true })
      try {
        controller.signal.throwIfAborted()
        return await fetchProviderModels(provider, network, controller.signal)
      } finally {
        caller?.removeEventListener('abort', abort)
        active.delete(controller)
      }
    },
    stream(request) {
      validateRequest(request)
      let consumed = false
      let settled = false
      const controller = new AbortController()
      active.add(controller)
      const caller = request.signal
      const abort = () => controller.abort(caller?.reason ?? abortReason('AI 请求已取消'))
      if (caller?.aborted) abort()
      else caller?.addEventListener('abort', abort, { once: true })

      async function* generate(): AsyncGenerator<string> {
        try {
          controller.signal.throwIfAborted()
          const provider = find(request.providerId)
          yield* streamProvider(provider, {
            messages: request.messages,
            model: request.model,
            route: provider.id,
            signal: controller.signal,
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
            ...(request.maxTokens !== undefined ? { maxTokens: request.maxTokens } : {}),
          }, network)
        } finally {
          settled = true
          caller?.removeEventListener('abort', abort)
          active.delete(controller)
        }
      }

      return {
        [Symbol.asyncIterator]() {
          if (consumed) throw new Error('AI 流只能被消费一次')
          consumed = true
          const iterator = generate()
          return {
            next: () => iterator.next(),
            return: async value => {
              if (!settled) controller.abort(abortReason('AI 流已关闭'))
              return iterator.return(value)
            },
            throw: error => iterator.throw(error),
          }
        },
      }
    },
  }

  const ai: AIService = {
    stream(request: AIStreamRequest) {
      let providerId = typeof request?.route === 'string' ? request.route : ''
      if (!providerId.trim()) {
        const all = providers()
        const preferred = getDefaultProviderId()
        if (typeof preferred === 'string' && all.some(provider => provider.id === preferred)) {
          providerId = preferred
        } else if (all.length === 1) {
          providerId = all[0].id
        }
      }
      return gateway.stream({
        providerId,
        model: request.model,
        messages: request.messages,
        ...(request.signal ? { signal: request.signal } : {}),
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxTokens !== undefined ? { maxTokens: request.maxTokens } : {}),
      })
    },
  }

  return {
    gateway,
    ai,
    dispose() {
      if (disposed) return
      disposed = true
      for (const controller of active) controller.abort(abortReason('AI 网关已停止'))
      active.clear()
    },
  }
}

declare module 'cordis' {
  interface Context {
    ai: AIService
    aiGateway: AIGatewayService
  }
}

/**
 * Provides both `ctx.aiGateway` (provider-aware API) and `ctx.ai` (compatible
 * with the historical router; `route` is the provider config id).
 */
export function aiGatewayPlugin(ctx: Context, options: AIGatewayPluginOptions = { getProviders: () => [] }) {
  const handle = createAiGateway(options)
  ctx.effect(() => () => handle.dispose())
  ctx.provide('aiGateway', handle.gateway)
  return ctx.provide('ai', handle.ai)
}

export default aiGatewayPlugin
