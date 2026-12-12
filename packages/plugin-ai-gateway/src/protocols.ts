import { readLines, readSse } from './sse.js'
import type { AIProviderConfig, AIStreamRequest, FetchLike } from './types.js'

const DEFAULT_MAX_TOKENS = 4096
const MAX_MODELS = 500

function privateHost(host: string): boolean {
  const value = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (value === 'localhost' || value === '127.0.0.1' || value === '::1' || value === '10.0.2.2') return true
  if (/^10\./.test(value) || /^192\.168\./.test(value)) return true
  return /^172\.(1[6-9]|2\d|3[01])\./.test(value)
}

export function normalizeBaseUrl(raw: string): string {
  let url: URL
  try { url = new URL(raw.trim()) } catch { throw new Error('AI 服务地址无效') }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('AI 服务地址必须使用 HTTP 或 HTTPS')
  if (url.username || url.password || url.search || url.hash) throw new Error('AI 服务地址不能包含账号、查询参数或片段')
  if (url.protocol === 'http:' && !privateHost(url.hostname)) {
    throw new Error('明文 HTTP 只允许本机或局域网地址；公网服务请使用 HTTPS')
  }
  return url.toString().replace(/\/+$/, '')
}

function join(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

function apiVersion(provider: AIProviderConfig): string {
  return provider.apiVersion?.trim() || '2024-10-21'
}

function headers(provider: AIProviderConfig, accept: string): Record<string, string> {
  const result: Record<string, string> = { 'Content-Type': 'application/json', Accept: accept }
  const key = provider.apiKey?.trim()
  if (provider.protocol === 'anthropic') {
    result['anthropic-version'] = '2023-06-01'
    result['anthropic-dangerous-direct-browser-access'] = 'true'
    if (key) result['x-api-key'] = key
  } else if (provider.protocol === 'gemini') {
    if (key) result['x-goog-api-key'] = key
  } else if (provider.protocol === 'azure-openai') {
    if (key) result['api-key'] = key
  } else if (key) {
    result.Authorization = `Bearer ${key}`
  }
  return result
}

async function open(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  label: string,
): Promise<Response> {
  let response: Response
  try {
    response = await fetcher(url, {
      ...init,
      signal,
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
  } catch {
    signal.throwIfAborted()
    throw new Error(`${label} 请求失败`)
  }
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {})
    throw new Error(`${label} 请求失败 (HTTP ${response.status})`)
  }
  return response
}

function parseJson(data: string): unknown {
  try { return JSON.parse(data) } catch { throw new Error('AI 服务返回了无效 JSON') }
}

function textDelta(content: unknown): string[] {
  if (typeof content === 'string') return content ? [content] : []
  if (!Array.isArray(content)) return []
  const parts: string[] = []
  for (const part of content) {
    const text = (part as { text?: unknown })?.text
    if (typeof text === 'string' && text) parts.push(text)
  }
  return parts
}

async function* openAiChat(provider: AIProviderConfig, request: AIStreamRequest, fetcher: FetchLike): AsyncGenerator<string> {
  const url = join(normalizeBaseUrl(provider.baseUrl), 'chat/completions')
  const body: Record<string, unknown> = {
    model: request.model,
    stream: true,
    messages: request.messages.map(message => ({ role: message.role, content: message.content })),
  }
  if (request.temperature !== undefined) body.temperature = request.temperature
  if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens
  const signal = request.signal ?? new AbortController().signal
  const response = await open(fetcher, url, {
    method: 'POST',
    headers: headers(provider, 'text/event-stream'),
    body: JSON.stringify(body),
  }, signal, provider.name)
  for await (const frame of readSse(response.body!, signal)) {
    if (frame.data === '[DONE]') return
    const chunk = parseJson(frame.data) as {
      error?: unknown
      choices?: { delta?: { content?: unknown }; finish_reason?: unknown }[]
    }
    if (!chunk || typeof chunk !== 'object') continue
    if (chunk.error) throw new Error(`${provider.name} 返回了错误`)
    const choice = chunk.choices?.[0]
    for (const part of textDelta(choice?.delta?.content)) yield part
    if (typeof choice?.finish_reason === 'string' && choice.finish_reason) return
  }
}

async function* openAiResponses(provider: AIProviderConfig, request: AIStreamRequest, fetcher: FetchLike): AsyncGenerator<string> {
  const url = join(normalizeBaseUrl(provider.baseUrl), 'responses')
  const system = request.messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
  const body: Record<string, unknown> = {
    model: request.model,
    stream: true,
    input: request.messages.filter(message => message.role !== 'system')
      .map(message => ({ role: message.role, content: message.content })),
  }
  if (system) body.instructions = system
  if (request.temperature !== undefined) body.temperature = request.temperature
  if (request.maxTokens !== undefined) body.max_output_tokens = request.maxTokens
  const signal = request.signal ?? new AbortController().signal
  const response = await open(fetcher, url, {
    method: 'POST',
    headers: headers(provider, 'text/event-stream'),
    body: JSON.stringify(body),
  }, signal, provider.name)
  for await (const frame of readSse(response.body!, signal)) {
    if (frame.data === '[DONE]') return
    const data = parseJson(frame.data) as {
      type?: string
      delta?: unknown
      error?: { message?: unknown }
      response?: { error?: { message?: unknown } }
    }
    const type = frame.event ?? data?.type
    if (type === 'response.output_text.delta' && typeof data.delta === 'string' && data.delta) {
      yield data.delta
    } else if (type === 'response.completed') {
      return
    } else if (type === 'response.failed' || type === 'error' || data?.error || data?.response?.error) {
      throw new Error(`${provider.name} 返回了错误`)
    }
  }
}

async function* anthropic(provider: AIProviderConfig, request: AIStreamRequest, fetcher: FetchLike): AsyncGenerator<string> {
  const url = join(normalizeBaseUrl(provider.baseUrl), 'messages')
  const system = request.messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
  const messages = request.messages.filter(message => message.role !== 'system')
    .map(message => ({ role: message.role, content: message.content }))
  if (!messages.length) throw new Error('对话至少需要一条用户消息')
  const body: Record<string, unknown> = {
    model: request.model,
    stream: true,
    max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
    messages,
  }
  if (system) body.system = system
  if (request.temperature !== undefined) body.temperature = request.temperature
  const signal = request.signal ?? new AbortController().signal
  const response = await open(fetcher, url, {
    method: 'POST',
    headers: headers(provider, 'text/event-stream'),
    body: JSON.stringify(body),
  }, signal, provider.name)
  for await (const frame of readSse(response.body!, signal)) {
    if (frame.event === 'ping') continue
    const data = parseJson(frame.data) as {
      type?: string
      delta?: { type?: string; text?: unknown }
      error?: { message?: unknown }
    }
    const type = frame.event ?? data?.type
    if (type === 'content_block_delta' && data?.delta?.type === 'text_delta' && typeof data.delta.text === 'string' && data.delta.text) {
      yield data.delta.text
    } else if (type === 'message_stop') {
      return
    } else if (type === 'error' || data?.error) {
      throw new Error(`${provider.name} 返回了错误`)
    }
  }
}

async function* gemini(provider: AIProviderConfig, request: AIStreamRequest, fetcher: FetchLike): AsyncGenerator<string> {
  const base = normalizeBaseUrl(provider.baseUrl)
  const model = request.model.replace(/^models\//, '')
  const url = `${join(base, `models/${encodeURIComponent(model)}:streamGenerateContent`)}?alt=sse`
  const system = request.messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
  const contents = request.messages.filter(message => message.role !== 'system')
    .map(message => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    }))
  if (!contents.length) throw new Error('对话至少需要一条用户消息')
  const body: Record<string, unknown> = { contents }
  if (system) body.systemInstruction = { parts: [{ text: system }] }
  if (request.temperature !== undefined || request.maxTokens !== undefined) {
    body.generationConfig = {
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.maxTokens !== undefined ? { maxOutputTokens: request.maxTokens } : {}),
    }
  }
  const signal = request.signal ?? new AbortController().signal
  const response = await open(fetcher, url, {
    method: 'POST',
    headers: headers(provider, 'text/event-stream'),
    body: JSON.stringify(body),
  }, signal, provider.name)
  for await (const frame of readSse(response.body!, signal)) {
    if (frame.data === '[DONE]') return
    const data = parseJson(frame.data) as {
      promptFeedback?: { blockReason?: unknown }
      candidates?: { content?: { parts?: { text?: unknown; thought?: unknown }[] }; finishReason?: unknown }[]
      error?: unknown
    }
    if (data?.error) throw new Error(`${provider.name} 返回了错误`)
    if (data?.promptFeedback?.blockReason) throw new Error(`${provider.name} 拒绝了该请求`)
    const candidate = data?.candidates?.[0]
    for (const part of candidate?.content?.parts ?? []) {
      if (part?.thought === true) continue
      if (typeof part?.text === 'string' && part.text) yield part.text
    }
    if (typeof candidate?.finishReason === 'string' && candidate.finishReason) return
  }
}

async function* ollama(provider: AIProviderConfig, request: AIStreamRequest, fetcher: FetchLike): AsyncGenerator<string> {
  const url = join(normalizeBaseUrl(provider.baseUrl), 'api/chat')
  const body: Record<string, unknown> = {
    model: request.model,
    stream: true,
    messages: request.messages.map(message => ({ role: message.role, content: message.content })),
  }
  if (request.temperature !== undefined || request.maxTokens !== undefined) {
    body.options = {
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.maxTokens !== undefined ? { num_predict: request.maxTokens } : {}),
    }
  }
  const signal = request.signal ?? new AbortController().signal
  const response = await open(fetcher, url, {
    method: 'POST',
    headers: headers(provider, 'application/x-ndjson'),
    body: JSON.stringify(body),
  }, signal, provider.name)
  for await (const line of readLines(response.body!, signal)) {
    const data = parseJson(line) as { message?: { content?: unknown }; done?: unknown; error?: unknown }
    if (data?.error) throw new Error(`${provider.name} 返回了错误`)
    if (typeof data?.message?.content === 'string' && data.message.content) yield data.message.content
    if (data?.done === true) return
  }
}

async function* azure(provider: AIProviderConfig, request: AIStreamRequest, fetcher: FetchLike): AsyncGenerator<string> {
  const base = normalizeBaseUrl(provider.baseUrl)
  const root = base.endsWith('/openai') ? base : `${base}/openai`
  const url = `${root}/deployments/${encodeURIComponent(request.model)}/chat/completions?api-version=${encodeURIComponent(apiVersion(provider))}`
  const body: Record<string, unknown> = {
    stream: true,
    messages: request.messages.map(message => ({ role: message.role, content: message.content })),
  }
  if (request.temperature !== undefined) body.temperature = request.temperature
  if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens
  const signal = request.signal ?? new AbortController().signal
  const response = await open(fetcher, url, {
    method: 'POST',
    headers: headers(provider, 'text/event-stream'),
    body: JSON.stringify(body),
  }, signal, provider.name)
  for await (const frame of readSse(response.body!, signal)) {
    if (frame.data === '[DONE]') return
    const chunk = parseJson(frame.data) as {
      error?: unknown
      choices?: { delta?: { content?: unknown }; finish_reason?: unknown }[]
    }
    if (!chunk || typeof chunk !== 'object') continue
    if (chunk.error) throw new Error(`${provider.name} 返回了错误`)
    const choice = chunk.choices?.[0]
    for (const part of textDelta(choice?.delta?.content)) yield part
    if (typeof choice?.finish_reason === 'string' && choice.finish_reason) return
  }
}

export async function* streamProvider(
  provider: AIProviderConfig,
  request: AIStreamRequest,
  fetcher: FetchLike,
): AsyncGenerator<string> {
  if (!request.model.trim()) throw new Error('请先选择或填写模型')
  if (!request.messages.length) throw new Error('对话不能为空')
  switch (provider.protocol) {
    case 'openai-chat': yield* openAiChat(provider, request, fetcher); return
    case 'openai-responses': yield* openAiResponses(provider, request, fetcher); return
    case 'anthropic': yield* anthropic(provider, request, fetcher); return
    case 'gemini': yield* gemini(provider, request, fetcher); return
    case 'ollama': yield* ollama(provider, request, fetcher); return
    case 'azure-openai': yield* azure(provider, request, fetcher); return
    default: throw new Error('不支持的 AI 协议')
  }
}

function cleanModels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const value = item.trim().replace(/^models\//, '')
    if (!value || value.length > 200 || result.includes(value)) continue
    result.push(value)
    if (result.length >= MAX_MODELS) break
  }
  return result
}

async function getJson(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  label: string,
): Promise<unknown> {
  let response: Response
  try {
    response = await fetcher(url, {
      ...init,
      signal,
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
  } catch {
    signal.throwIfAborted()
    throw new Error(`${label} 获取模型列表失败`)
  }
  if (!response.ok) throw new Error(`${label} 获取模型列表失败 (HTTP ${response.status})`)
  try { return await response.json() } catch { throw new Error(`${label} 返回了无效的模型列表`) }
}

async function remoteModels(provider: AIProviderConfig, fetcher: FetchLike, signal: AbortSignal): Promise<string[]> {
  const base = normalizeBaseUrl(provider.baseUrl)
  if (provider.protocol === 'ollama') {
    const data = await getJson(fetcher, join(base, 'api/tags'), {
      headers: headers(provider, 'application/json'),
    }, signal, provider.name) as { models?: { name?: unknown }[] }
    return cleanModels((data?.models ?? []).map(model => model?.name))
  }
  if (provider.protocol === 'anthropic') {
    const result: string[] = []
    let after: string | undefined
    for (let page = 0; page < 5; page++) {
      const query = new URLSearchParams({ limit: '1000' })
      if (after) query.set('after_id', after)
      const data = await getJson(fetcher, `${join(base, 'models')}?${query}`, {
        headers: headers(provider, 'application/json'),
      }, signal, provider.name) as { data?: { id?: unknown }[]; has_more?: unknown; last_id?: unknown }
      result.push(...cleanModels((data?.data ?? []).map(item => item?.id)))
      if (data?.has_more !== true || typeof data.last_id !== 'string' || !data.last_id) break
      after = data.last_id
    }
    return cleanModels(result)
  }
  if (provider.protocol === 'gemini') {
    const result: string[] = []
    let pageToken: string | undefined
    for (let page = 0; page < 5; page++) {
      const query = new URLSearchParams({ pageSize: '1000' })
      if (pageToken) query.set('pageToken', pageToken)
      const data = await getJson(fetcher, `${join(base, 'models')}?${query}`, {
        headers: headers(provider, 'application/json'),
      }, signal, provider.name) as {
        models?: { name?: unknown; supportedGenerationMethods?: unknown }[]
        nextPageToken?: unknown
      }
      for (const model of data?.models ?? []) {
        const methods = model?.supportedGenerationMethods
        if (Array.isArray(methods) && !methods.includes('generateContent')) continue
        result.push(...cleanModels([model?.name]))
      }
      if (typeof data?.nextPageToken !== 'string' || !data.nextPageToken) break
      pageToken = data.nextPageToken
    }
    return cleanModels(result)
  }
  if (provider.protocol === 'azure-openai') {
    const root = base.endsWith('/openai') ? base : `${base}/openai`
    const data = await getJson(fetcher, `${root}/models?api-version=${encodeURIComponent(apiVersion(provider))}`, {
      headers: headers(provider, 'application/json'),
    }, signal, provider.name) as { data?: { id?: unknown }[] }
    return cleanModels((data?.data ?? []).map(item => item?.id))
  }
  const data = await getJson(fetcher, join(base, 'models'), {
    headers: headers(provider, 'application/json'),
  }, signal, provider.name) as { data?: { id?: unknown }[] }
  return cleanModels((data?.data ?? []).map(item => item?.id))
}

export async function fetchProviderModels(
  provider: AIProviderConfig,
  fetcher: FetchLike,
  signal: AbortSignal,
): Promise<readonly string[]> {
  const manual = cleanModels(provider.models ?? [])
  try {
    const remote = await remoteModels(provider, fetcher, signal)
    return cleanModels([...remote, ...manual])
  } catch (error) {
    if (manual.length) return manual
    throw error
  }
}
