import assert from 'node:assert/strict'
import plugin from '../dist/index.js'

const targets = []
const ctx = {
  ui: {
    registerMount(name, render) {
      targets.push(name)
      assert.equal(typeof render, 'function')
    },
  },
  plugins: {
    async assetUrl() {
      return undefined
    },
  },
  effect() {},
}

await plugin(ctx, { accent: 'pink', radius: 22, previewText: '测试' })
assert.deepEqual(targets, ['home-top', 'sidebar-extra', 'settings-top'])
console.log('smoke: ok')
