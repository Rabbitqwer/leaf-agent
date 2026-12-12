import assert from 'node:assert/strict'
import plugin from '../dist/index.js'

let target
let usedOptions
const ctx = {
  ui: {
    registerMount(name, render, options) {
      target = name
      usedOptions = options
      assert.equal(typeof render, 'function')
    },
  },
  effect() {},
  on() {},
}

plugin(ctx, { title: '测试标题', showCreate: false })
assert.equal(target, 'home-top')
assert.deepEqual(usedOptions, { publicStyles: true })
console.log('smoke: ok')
