import type { Context } from 'cordis'
import { buildSystemPrompt } from './prompt.js'
import { executeTool, serializeToolData, type ScreenCacheEntry, type ScreenNode, type ToolOutcome } from './tools.js'
import type {
  AgentAiService,
  AgentBackends,
  AgentEvent,
  AgentGatewayService,
  AgentMessage,
  AgentPlacement,
  AgentPluginOptions,
  AgentRunOptions,
  AgentScreenService,
  AgentService,
  AgentStatus,
  AgentStorageService,
} from './types.js'
import { registerAgentUi } from './ui.js'

declare module 'cordis' {
  interface Context {
    agent: AgentService
  }
}

interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

interface NormalizedOptions {
  readonly showPanel: boolean
  readonly placement: AgentPlacement
  readonly providerId: string
  readonly model: string
  readonly rounds: number
  readonly confirmWrites: boolean
}

interface AgentAction {
  readonly tool: string
  readonly args: unknown
}

interface Decision {
  readonly plan?: readonly string[]
  readonly action?: AgentAction
  readonly actions?: readonly AgentAction[]
  readonly final?: string
}

const PLACEMENTS: readonly AgentPlacement[] = ['home-top', 'sidebar-extra', 'settings-top', 'none']

function normalizeOptions(options: AgentPluginOptions): NormalizedOptions {
  const source = options as unknown as Record<string, unknown>
  const rawValue = source.rounds ?? source.maxSteps
  const numericRounds = typeof rawValue === 'number'
    ? rawValue
    : typeof rawValue === 'string' && rawValue.trim()
      ? Number(rawValue)
      : 6
  const rawRounds = Number.isFinite(numericRounds) ? numericRounds : 6
  return {
    showPanel: source.showPanel !== false && source.showPanel !== 'false',
    placement: PLACEMENTS.includes(options.placement as AgentPlacement) ? options.placement as AgentPlacement : 'sidebar-extra',
    providerId: typeof options.providerId === 'string' ? options.providerId.trim() : '',
    model: typeof options.model === 'string' ? options.model.trim() : '',
    rounds: Math.min(30, Math.max(1, Math.trunc(rawRounds))),
    confirmWrites: source.confirmWrites !== false && source.confirmWrites !== 'false',
  }
}

/** Collect balanced top-level JSON objects, ignoring braces inside strings. */
function jsonObjects(text: string): string[] {
  const objects: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') {
      if (depth === 0) start = index
      depth++
    } else if (char === '}' && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        objects.push(text.slice(start, index + 1))
        start = -1
      }
    }
  }
  return objects
}

function readDecision(json: string): Decision | undefined {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return undefined
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const plan = Array.isArray(record.plan)
    ? record.plan
        .filter((step): step is string => typeof step === 'string')
        .map(step => step.trim().slice(0, 160))
        .filter(Boolean)
        .slice(0, 8)
    : undefined
  const final = typeof record.final === 'string' ? record.final.trim() : ''
  const readAction = (value: unknown): AgentAction | undefined => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const item = value as Record<string, unknown>
    if (typeof item.tool !== 'string' || !item.tool.trim()) return undefined
    return { tool: item.tool.trim().slice(0, 80), args: item.args ?? {} }
  }
  let action = readAction(record.action)
  if (!action && typeof record.tool === 'string') action = readAction(record)
  const actions = Array.isArray(record.actions)
    ? record.actions.map(readAction).filter((item): item is AgentAction => Boolean(item))
    : undefined
  if (!final && !action && !(actions && actions.length) && !plan) return undefined
  return {
    ...(plan && plan.length ? { plan } : {}),
    ...(action ? { action } : {}),
    ...(actions && actions.length ? { actions } : {}),
    ...(final ? { final } : {}),
  }
}

export function parseAgentDecision(raw: string): Decision | undefined {
  const text = raw.trim()
  if (!text) return undefined
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const source = fence ? fence[1].trim() : text
  // Models sometimes wrap the protocol object in prose or repeat a corrected
  // object. Scan balanced objects and prefer the last usable decision.
  const objects = jsonObjects(source)
  const decisions = objects.map(readDecision)
  for (let index = decisions.length - 1; index >= 0; index--) {
    const decision = decisions[index]
    if (!decision || (!decision.action && !decision.final)) continue
    if (decision.plan) return decision
    for (let earlier = index - 1; earlier >= 0; earlier--) {
      const plan = decisions[earlier]?.plan
      if (plan) return { ...decision, plan }
    }
    return decision
  }
  for (let index = decisions.length - 1; index >= 0; index--) {
    if (decisions[index]?.plan) return decisions[index]
  }
  return undefined
}

function localDate(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message.slice(0, 300)
  return String(error).slice(0, 300)
}

function providerName(gateway: AgentGatewayService | undefined, providerId: string): string {
  if (!gateway) return providerId
  try {
    return gateway.providers().find(provider => provider.id === providerId)?.name ?? providerId
  } catch {
    return providerId
  }
}

export function createAgent(backends: AgentBackends, pluginOptions: AgentPluginOptions = {}): AgentService {
  const options = normalizeOptions(pluginOptions)

  function status(): AgentStatus {
    const gateway = backends.gateway()
    const ai = backends.ai()
    if (!gateway && !ai) {
      return { ready: false, label: '等待 AI 网关', detail: '请先在 设置 → AI 网关 添加并启用一个服务' }
    }
    if (!options.providerId) {
      return { ready: false, label: '需要服务', detail: '请在插件设置中选择 AI 服务' }
    }
    if (gateway) {
      let providers: readonly { id: string; name: string }[]
      try {
        providers = gateway.providers()
      } catch {
        providers = []
      }
      if (!providers.length || !providers.some(provider => provider.id === options.providerId)) {
        return { ready: false, label: '服务不可用', detail: '所选 AI 服务不存在或已被删除，请重新选择' }
      }
    }
    if (!options.model) {
      return { ready: false, label: '需要模型', detail: `已选择「${providerName(gateway, options.providerId)}」，请再选择模型` }
    }
    return {
      ready: true,
      label: '就绪',
      detail: `服务 ${providerName(gateway, options.providerId)} · 模型 ${options.model}`,
    }
  }

  function streamText(messages: readonly ChatMessage[], signal: AbortSignal | undefined): AsyncIterable<string> {
    if (!options.providerId) throw new Error('请先在插件设置中选择 AI 服务')
    if (!options.model) throw new Error('请先在插件设置中选择默认模型')
    const gateway = backends.gateway()
    if (gateway) {
      return gateway.stream({
        providerId: options.providerId,
        model: options.model,
        messages,
        ...(signal ? { signal } : {}),
        temperature: 0.2,
        maxTokens: 2500,
      })
    }
    const ai = backends.ai()
    if (ai) {
      return ai.stream({
        route: options.providerId,
        model: options.model,
        messages,
        ...(signal ? { signal } : {}),
        temperature: 0.2,
        maxTokens: 2500,
      })
    }
    throw new Error('AI 网关尚未就绪，请先在 设置 → AI 网关 启用网关')
  }

  async function* run(command: string, runOptions: AgentRunOptions = {}): AsyncIterable<AgentEvent> {
    const prompt = typeof command === 'string' ? command.trim() : ''
    if (!prompt) {
      yield { type: 'error', message: '请输入要让助手完成的事情' }
      return
    }
    if (prompt.length > 4000) {
      yield { type: 'error', message: '指令过长，请控制在 4000 字以内' }
      return
    }
    const signal = runOptions.signal
    signal?.throwIfAborted()
    const screenCache = new Map<string, ScreenCacheEntry>()
    const virtualCache = new Map<number, readonly ScreenNode[]>()
    const history = (runOptions.history ?? [])
      .filter(message => (message.role === 'user' || message.role === 'assistant') && typeof message.content === 'string')
      .slice(-8)
      .map(message => ({ role: message.role, content: message.content.slice(0, 4000) }))
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: buildSystemPrompt({
          hasScreen: Boolean(backends.screen?.()),
          confirmWrites: options.confirmWrites,
          rounds: options.rounds,
          today: localDate(),
        }),
      },
      ...history,
      { role: 'user', content: prompt },
    ]
    const confirm = runOptions.confirm ?? (async () => false)
    let planShown = false

    for (let round = 0; round < options.rounds; round++) {
      signal?.throwIfAborted()
      yield { type: 'thinking', step: round + 1 }
      let raw = ''
      try {
        for await (const chunk of streamText(messages, signal)) {
          signal?.throwIfAborted()
          raw += chunk
        }
      } catch (error) {
        signal?.throwIfAborted()
        yield { type: 'error', message: `AI 请求失败：${errorText(error)}` }
        return
      }
      signal?.throwIfAborted()
      const decision = parseAgentDecision(raw)
      if (!decision) {
        const fallback = raw.trim()
        const protocolLike = /\{\s*"(?:plan|action|actions|final|tool)"\s*:/.test(fallback)
        if (protocolLike) {
          yield { type: 'error', message: '模型返回的指令不是合法 JSON，已忽略。请重试，或在设置里换一个更擅长 JSON 的模型。' }
        } else if (fallback) {
          yield { type: 'final', text: fallback }
        } else {
          yield { type: 'error', message: '模型没有返回内容' }
        }
        return
      }
      if (decision.plan && !planShown) {
        planShown = true
        yield { type: 'plan', steps: decision.plan }
      }
      if (decision.final) {
        yield { type: 'final', text: decision.final }
        return
      }
      const batch = decision.actions ?? (decision.action ? [decision.action] : [])
      if (!batch.length) {
        messages.push({ role: 'assistant', content: raw.trim() })
        messages.push({
          role: 'user',
          content: '请给出下一步 action 或 actions，或直接输出 {"final":"..."}。只输出一个 JSON 对象。',
        })
        continue
      }
      messages.push({ role: 'assistant', content: raw.trim() })
      for (const action of batch) {
        signal?.throwIfAborted()
        let outcome: ToolOutcome
        try {
          outcome = await executeTool(action.tool, action.args, {
            storage: backends.storage,
            screen: () => backends.screen?.(),
            confirm,
            confirmWrites: options.confirmWrites,
            ...(signal ? { signal } : {}),
            screenCache,
            virtualCache,
          })
        } catch (error) {
          signal?.throwIfAborted()
          outcome = { ok: false, title: '工具执行失败', summary: errorText(error), data: { ok: false, error: errorText(error) } }
        }
        yield {
          type: 'tool',
          tool: action.tool,
          title: outcome.title,
          detail: outcome.summary,
          ok: outcome.ok,
        }
        messages.push({
          role: 'user',
          content: `工具结果（${action.tool}）：
${serializeToolData(outcome.data)}

请根据结果继续。只输出 JSON。`,
        })
      }
    }

    // Rounds are exhausted: ask once more for a summary, without tools.
    yield { type: 'thinking', step: options.rounds + 1 }
    try {
      let raw = ''
      for await (const chunk of streamText(messages, undefined)) raw += chunk
      const decision = parseAgentDecision(raw)
      if (decision?.final) {
        yield { type: 'final', text: decision.final }
        return
      }
    } catch {
      // Fall through to the fixed message.
    }
    yield { type: 'final', text: `已达到最大轮次（${options.rounds} 轮），任务停止。` }
  }
  return { run, status }
}

export const agentPlugin = (ctx: Context, options: AgentPluginOptions = {}) => {
  const normalized = normalizeOptions(options)
  const service = createAgent({
    storage: () => safeService<AgentStorageService>(ctx, 'storage'),
    gateway: () => safeService<AgentGatewayService>(ctx, 'aiGateway'),
    ai: () => safeService<AgentAiService>(ctx, 'ai'),
    screen: () => safeService<AgentScreenService>(ctx, 'screen'),
  }, normalized)
  const provided = ctx.provide('agent', service)
  if (normalized.showPanel && normalized.placement !== 'none') {
    try {
      registerAgentUi(ctx, normalized, service)
    } catch {
      // A missing or partial UI service must not disable the headless agent.
    }
  }
  return provided
}

function safeService<T>(ctx: Context, name: string): T | undefined {
  try {
    return (ctx.reflect as unknown as { get(key: string): unknown }).get(name) as T | undefined
  } catch {
    return undefined
  }
}

export type { AgentEvent, AgentMessage, AgentPluginOptions, AgentService, AgentStatus } from './types.js'
export default agentPlugin
