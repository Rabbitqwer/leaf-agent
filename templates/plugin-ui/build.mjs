import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { zipFiles } from './zip.mjs'

const manifest = JSON.parse(await readFile('plugin.json', 'utf8'))
const packageJson = JSON.parse(await readFile('package.json', 'utf8'))

await rm('dist', { recursive: true, force: true })
await mkdir('dist', { recursive: true })

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2020',
  outfile: 'dist/index.js',
  legalComments: 'none',
})

const code = await readFile('dist/index.js', 'utf8')
if (/^\s*(import|require)\s/m.test(code)) {
  throw new Error('打包结果仍包含 import/require；第三方入口必须是单文件')
}

const files = {
  'plugin.json': await readFile('plugin.json'),
  'index.js': Buffer.from(code),
}
if (existsSync('style.css')) files['style.css'] = await readFile('style.css')

await mkdir('release', { recursive: true })
const short = String(manifest.id).split('.').pop()
const output = `release/${short}-${manifest.version}.zip`
await writeFile(output, zipFiles(files))
console.log(`built ${output}`)
console.log(`  ${manifest.name} ${manifest.version} · ${packageJson.description ?? ''}`)
