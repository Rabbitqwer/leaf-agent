import type { Context } from 'cordis'
import { readChatStream } from './sse.js'

export type AIRoute = 'local' | 'cloud'
export type AIMessageRole = 'system' | 'user' | 'assistant'

export interface AIMessage {
  readonly role: AIMessageRole
  readonly content: string
}

export interface AIStreamRequest {
  readonly messages: readonly AIMessage[]
  readonly model: string
  readonly route: AIRoute
  readonly signal?: AbortSignal
}

export interface AIService {
  stream(request: AIStreamRequest): AsyncIterable<string>
}

export interface AIEndpointConfig {
  /** OpenAI-compatible API base URL, e.g. http://127.0.0.1:11434/v1. */
  readonly baseUrl: string
  readonly credentialAlias?: string
}

export interface AICredentialRequest {
  readonly alias: string
  readonly route: AIRoute
  readonly model: string
  readonly signal: AbortSignal
}

/** Trusted host callback: return a key only after checking authorization. */
export type AICredentialResolver = (request: AICredentialRequest) => Promise<string | undefined>

export interface AIRouterOptions {
  readonly local?: AIEndpointConfig
  readonly cloud?: AIEndpointConfig
  readonly resolveCredential?: AICredentialResolver
  readonly fetch?: typeof globalThis.fetch
}

declare module 'cordis' {
  interface Context {
    ai: AIService
  }
}

function endpoint(config: AIEndpointConfig | undefined, route: AIRoute) {
  if (!config) return undefined
  let url: URL
  try {
    url = new URL(config.baseUrl)
  } catch {
    throw new Error(`Invalid AI base URL for ${route} route`)
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const localHttp = route === 'local' && url.protocol === 'http:' && (!config.credentialAlias || loopback)
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password || url.search || url.hash) {
    throw new Error(`Invalid AI base URL for ${route} route`)
  }
  if (config.credentialAlias !== undefined && !config.credentialAlias.trim()) {
    throw new Error(`Invalid AI credential alias for ${route} route`)
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`
  return { url: url.toString(), alias: config.credentialAlias }
}

function abortError(message: string) {
  return new DOMException(message, 'AbortError')
}

function cancelBody(body: ReadableStream<Uint8Array> | null) {
  if (body) void body.cancel().catch(() => {})
}

// Stop waiting even if an injected dependency doesn't honor the signal. Its
// eventual rejection is handled; fetch results arriving late are closed below.
function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) {
      signal.removeEventListener('abort', abort)
      abort()
    }
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export function aiRouterPlugin(ctx: Context, options: AIRouterOptions = {}) {
  const endpoints = { local: endpoint(options.local, 'local'), cloud: endpoint(options.cloud, 'cloud') }
  const resolveCredential = options.resolveCredential
  const fetcher = options.fetch ?? globalThis.fetch?.bind(globalThis)
  if (!fetcher) throw new Error('Fetch is not available')
  let disposed = false
  const active = new Set<() => void>()

  const service: AIService = {
    stream(request) {
      let consumed = false
      const controller = new AbortController()
      const { signal } = controller

      async function* generate(): AsyncGenerator<string> {
        if (disposed) throw abortError('AI router has been disposed')
        const { route, model, messages, signal: callerSignal } = request
        if (route !== 'local' && route !== 'cloud') throw new Error('Invalid AI route')
        const target = endpoints[route]
        if (!target) throw new Error(`AI ${route} route is not configured`)
        if (typeof model !== 'string' || !model.trim() || !Array.isArray(messages)) {
          throw new Error('Invalid AI stream request')
        }
        const body = JSON.stringify({ model, stream: true, messages: messages.map(message => {
          const { role, content } = message ?? {}
          if ((role !== 'system' && role !== 'user' && role !== 'assistant') || typeof content !== 'string') {
            throw new Error('Invalid AI message')
          }
          return { role, content }
        }) })
        const abort = () => controller.abort(abortError('AI stream was cancelled'))
        const stop = () => controller.abort(abortError('AI router has been disposed'))
        const cleanup = () => {
          active.delete(stop)
          callerSignal?.removeEventListener('abort', abort)
        }
        active.add(stop)
        signal.addEventListener('abort', cleanup, { once: true })
        callerSignal?.addEventListener('abort', abort, { once: true })
        if (callerSignal?.aborted) abort()
        try {
          signal.throwIfAborted()
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          }
          if (target.alias !== undefined) {
            if (!resolveCredential) throw new Error('AI credential resolver is not configured')
            let token: string | undefined
            try {
              token = await abortable(resolveCredential({ alias: target.alias, route, model, signal }), signal)
            } catch {
              signal.throwIfAborted()
              throw new Error('AI credential could not be resolved')
            }
            signal.throwIfAborted()
            if (typeof token !== 'string' || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
              throw new Error('AI credential unavailable or invalid')
            }
            headers.Authorization = `Bearer ${token}`
          }

          let response: Response
          try {
            response = await abortable(fetcher(target.url, {
              method: 'POST', headers, body, signal,
              redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
            }).then(result => {
              if (signal.aborted) cancelBody(result.body)
              return result
            }), signal)
          } catch {
            signal.throwIfAborted()
            throw new Error('AI request failed')
          }
          if (signal.aborted) {
            cancelBody(response.body)
            signal.throwIfAborted()
          }
          if (!response.ok || !response.body || !/^text\/event-stream(?:\s*;|\s*$)/i.test(response.headers.get('content-type') ?? '')) {
            cancelBody(response.body)
            if (!response.ok) throw new Error(`AI request failed (HTTP ${response.status})`)
            throw new Error('AI response is not an SSE stream')
          }
          yield* readChatStream(response.body, signal)
        } finally {
          signal.removeEventListener('abort', cleanup)
          cleanup()
        }
      }

      return {
        [Symbol.asyncIterator]() {
          if (consumed) throw new Error('AI stream can only be consumed once')
          consumed = true
          const iterator = generate()
          return {
            next: () => iterator.next(),
            return: () => {
              controller.abort(abortError('AI stream was closed'))
              return iterator.return(undefined)
            },
          }
        },
      }
    },
  }

  ctx.effect(() => () => {
    disposed = true
    for (const stop of active) stop()
  })
  return ctx.provide('ai', service)
}

export default aiRouterPlugin
