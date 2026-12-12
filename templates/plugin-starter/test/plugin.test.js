import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Context } from 'cordis'
import { acmeTickerPlugin } from '@acme/leaf-ticker'

test('卸载插件后停止计时', { timeout: 3000 }, async () => {
  const ctx = new Context()
  try {
    let count = 0
    const first = Promise.withResolvers()
    const handle = ctx.use(acmeTickerPlugin, {
      intervalMs: 100,
      onTick(at) {
        count++
        first.resolve(at)
      },
    })
    await handle
    assert.ok(ctx.acmeTicker.now() instanceof Date)
    assert.ok(await first.promise instanceof Date)
    await handle.dispose()
    const countAtUnload = count
    await delay(220)
    assert.equal(count, countAtUnload)
  } finally {
    await ctx.fiber.dispose()
  }
})
