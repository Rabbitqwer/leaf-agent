/** Wire protocols supported by the built-in gateway. */
export type AIProtocol = 'openai-chat' | 'openai-responses' | 'anthropic' | 'gemini' | 'ollama' | 'azure-openai'

export const AI_PROTOCOLS: readonly { value: AIProtocol; label: string; hint: string }[] = Object.freeze([
  { value: 'openai-chat', label: 'OpenAI Chat Completions', hint: '兼容 OpenAI / DeepSeek / Kimi / GLM / Qwen / OpenRouter / Groq 等大多数服务商' },
  { value: 'openai-responses', label: 'OpenAI Responses', hint: 'OpenAI Responses API（Codex 原生格式）及兼容端点' },
  { value: 'anthropic', label: 'Anthropic Messages', hint: 'Claude 官方 API 及 Anthropic 兼容中转' },
  { value: 'gemini', label: 'Gemini Native', hint: 'Google Gemini generateContent 原生协议' },
  { value: 'ollama', label: 'Ollama', hint: '本地 Ollama /api/chat 与 /api/tags' },
  { value: 'azure-openai', label: 'Azure OpenAI', hint: 'Azure deployment + api-key 认证' },
])

export interface AIMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

export interface AIProviderConfig {
  readonly id: string
  readonly name: string
  readonly protocol: AIProtocol
  /** Provider base URL, usually ending in /v1. */
  readonly baseUrl: string
  readonly apiKey?: string
  /** Manual model list; used as a fallback when the provider has no discovery endpoint. */
  readonly models?: readonly string[]
  /** Azure OpenAI api-version. */
  readonly apiVersion?: string
}

export interface AIProviderInfo {
  readonly id: string
  readonly name: string
  readonly protocol: AIProtocol
  readonly baseUrl: string
  readonly models: readonly string[]
}

export interface AIStreamRequest {
  readonly messages: readonly AIMessage[]
  readonly model: string
  /** Provider config id. Kept under the historical name `route` for ctx.ai. */
  readonly route: string
  readonly signal?: AbortSignal
  readonly temperature?: number
  readonly maxTokens?: number
}

export interface AIGatewayStreamRequest {
  readonly providerId: string
  readonly model: string
  readonly messages: readonly AIMessage[]
  readonly signal?: AbortSignal
  readonly temperature?: number
  readonly maxTokens?: number
}

export interface AIService {
  stream(request: AIStreamRequest): AsyncIterable<string>
}

export interface AIGatewayService {
  subscribe(listener: () => void): () => void
  providers(): readonly AIProviderInfo[]
  provider(id: string): AIProviderInfo | undefined
  listModels(providerId: string, options?: { signal?: AbortSignal }): Promise<readonly string[]>
  stream(request: AIGatewayStreamRequest): AsyncIterable<string>
}

export interface AIGatewayPluginOptions {
  /** Live provider configs from the host store. Must not be cached at plugin load time. */
  getProviders(): readonly AIProviderConfig[]
  /** Optional host default, used by the compatibility ctx.ai surface when route is empty. */
  getDefaultProviderId?(): string | undefined
  subscribe?(listener: () => void): () => void
  fetch?: typeof globalThis.fetch
}

export type FetchLike = typeof globalThis.fetch

export interface AIProviderPreset {
  readonly id: string
  readonly name: string
  readonly protocol: AIProtocol
  readonly baseUrl: string
  readonly models?: readonly string[]
  readonly note?: string
}
