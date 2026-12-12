import type { Context } from 'cordis'

export interface AcmeTickerOptions {
  intervalMs?: number
  onTick: (at: Date) => void
}

export interface AcmeTickerService {
  now(): Date
}

declare module 'cordis' {
  interface Context {
    acmeTicker: AcmeTickerService
  }
}

export function acmeTickerPlugin(ctx: Context, options: AcmeTickerOptions) {
  const intervalMs = options.intervalMs ?? 1_000
  if (!Number.isFinite(intervalMs) || intervalMs < 100) {
    throw new RangeError('intervalMs 必须是至少 100ms 的有限数值')
  }

  const service: AcmeTickerService = { now: () => new Date() }
  ctx.provide('acmeTicker', service)

  ctx.effect(() => {
    const timer = setInterval(() => options.onTick(service.now()), intervalMs)
    return () => clearInterval(timer)
  })
}
