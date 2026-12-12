import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const stage = path.join(root, '.package')
const zip = path.join(root, 'leaf-plugin-agent-0.1.0.zip')
const delivery = path.resolve(root, '../../第三方插件/真机测试/leaf-plugin-agent-0.1.0.zip')
const forward = value => value.split(path.sep).join('/')

rmSync(stage, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })
for (const file of ['plugin.json', 'index.js', 'README.md']) {
  const source = path.join(root, file)
  if (!existsSync(source)) throw new Error(`Missing ${file}; run build:plugin first`)
  copyFileSync(source, path.join(stage, file))
}
rmSync(zip, { force: true })
const command = `Compress-Archive -Path '${forward(stage)}/*' -DestinationPath '${forward(zip)}' -Force`
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { stdio: 'inherit' })
mkdirSync(path.dirname(delivery), { recursive: true })
copyFileSync(zip, delivery)
rmSync(stage, { recursive: true, force: true })
console.log(`packaged ${zip}`)
console.log(`copied to ${delivery}`)
