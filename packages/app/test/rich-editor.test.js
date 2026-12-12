import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
const globals = {
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
}
const previous = Object.entries(globals).map(([key, value]) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  return [key, descriptor]
})

const vite = await createServer({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true },
  ssr: { external: ['@leaf-agent/core'] },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
const { RichEditor } = await vite.ssrLoadModule('/src/ui-rich-editor.tsx')
const { MarkdownView } = await vite.ssrLoadModule('/src/ui-markdown.tsx')
const { createRoot } = await import('react-dom/client')
const { act, createElement: h } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')

after(async () => {
  await vite.close()
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
})

async function mount(value) {
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const changes = []
  const root = createRoot(host)
  await act(async () => {
    root.render(h(RichEditor, { value, onChange: next => changes.push(next) }))
  })
  return { host, changes, root }
}

test('nested color and highlight wrappers render with balanced DOM', async () => {
  const value = '<span style="color:#d6336c"><span style="color:#b8860b"><mark style="background-color:#ffe58f">文字</mark></span></span>'
  const { host } = await mount(value)
  const editor = host.querySelector('.rich-editor')
  assert.equal(editor.textContent, '文字')
  const colors = editor.querySelectorAll('[data-rich="color"]')
  assert.equal(colors.length, 2)
  assert.equal(colors[0].querySelector('[data-rich="color"]'), colors[1])
  assert.equal(colors[1].querySelector('mark[data-rich="mark"]').textContent, '文字')
})

test('todo prefixes become checkboxes and clicking one serializes an HTML checkbox', async () => {
  const { host, changes } = await mount('- [ ] 买牛奶')
  const editor = host.querySelector('.rich-editor')
  const task = editor.querySelector('button.rich-task')
  assert.ok(task, 'todo widget should render')
  assert.equal(editor.textContent, '买牛奶')
  await act(async () => { task.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(changes.at(-1), '<input type="checkbox" checked disabled> 买牛奶')
  assert.ok(task.classList.contains('done'))
})

test('HTML checkboxes render as todo widgets and serialize back', async () => {
  const { host, changes } = await mount('<input type="checkbox" disabled> 买牛奶')
  const editor = host.querySelector('.rich-editor')
  const task = editor.querySelector('button.rich-task')
  assert.ok(task, 'todo widget should render')
  assert.equal(task.dataset.checked, 'false')
  await act(async () => { task.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(changes.at(-1), '<input type="checkbox" checked disabled> 买牛奶')
})

test('legacy Markdown images still render and keep their source syntax', async () => {
  const value = '前\n\n![图](data:image/png;base64,AAAA)\n\n后'
  const { host, changes } = await mount(value)
  const editor = host.querySelector('.rich-editor')
  const image = editor.querySelector('img.rich-image')
  assert.ok(image, 'image widget should render')
  assert.equal(image.getAttribute('src'), 'data:image/png;base64,AAAA')
  editor.appendChild(dom.window.document.createTextNode('!'))
  await act(async () => { editor.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
  assert.equal(changes.at(-1), `${value}!`)
})

test('HTML images in the body render inline', async () => {
  const value = '<img src="data:image/png;base64,AAAA" alt="拍照">'
  const { host } = await mount(value)
  const editor = host.querySelector('.rich-editor')
  assert.equal(editor.querySelector('img.rich-image')?.getAttribute('alt'), '拍照')
})

test('audio markdown renders a player and can be removed', async () => {
  const value = '<audio controls src="data:audio/webm;codecs=opus;base64,AAAA"></audio>'
  const { host, changes } = await mount(value)
  const editor = host.querySelector('.rich-editor')
  assert.ok(editor.querySelector('.rich-audio audio'), 'audio widget should render')
  await act(async () => {
    editor.querySelector('.rich-audio-remove').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  })
  assert.equal(changes.at(-1), '')
})

test('audio with extra attributes or another order still shows a player', async () => {
  const value = '<audio preload="none" src="data:audio/mp4;base64,AAAA" controls></audio>'
  const { host } = await mount(value)
  const editor = host.querySelector('.rich-editor')
  assert.ok(editor.querySelector('.rich-audio audio'), 'audio player should render')
  assert.equal(editor.textContent.includes('<audio'), false, 'raw tag should not leak as text')
})

test('preview turns task markers inside inline HTML into checkboxes', () => {
  const html = renderToStaticMarkup(h(MarkdownView, {
    content: '<span style="display:block;text-align:center">- [x] 买牛奶</span>',
  }))
  assert.match(html, /role="checkbox"/)
  assert.match(html, /aria-checked="true"/)
})

test('preview renders HTML formatted notes and hand-written Markdown together', () => {
  const html = renderToStaticMarkup(h(MarkdownView, {
    content: '<h2>标题</h2><p><strong>粗</strong> 与 <mark style="background-color:#ffe58f">底色</mark></p><input type="checkbox" checked disabled> 完成\n\n手写 **Markdown**',
  }))
  assert.match(html, /<h2>标题<\/h2>/)
  assert.match(html, /<strong>粗<\/strong>/)
  assert.match(html, /role="checkbox"/)
  assert.match(html, /<strong>Markdown<\/strong>/)
})

test('preview keeps audio, images, colors and alignment visible', () => {
  const html = renderToStaticMarkup(h(MarkdownView, {
    content: '<audio controls src="data:audio/webm;codecs=opus;base64,AAAA"></audio>\n\n'
      + '<img src="data:image/png;base64,AAAA" alt="拍照">\n\n'
      + '<span style="color:#e5484d">红字</span> <mark style="background-color:#ffe58f">底色</mark>\n\n'
      + '<span style="display:block;text-align:center">居中</span>',
  }))
  assert.match(html, /<audio controls="" src="data:audio\/webm;codecs=opus;base64,AAAA">/)
  assert.match(html, /<img src="data:image\/png;base64,AAAA" alt="拍照"/)
  assert.match(html, /style="[^"]*color:\s*#e5484d/)
  assert.match(html, /style="[^"]*background-color:\s*#ffe58f/)
  assert.match(html, /style="[^"]*text-align:\s*center/)
})

test('preview parses Markdown that follows an HTML block without blank lines', () => {
  const html = renderToStaticMarkup(h(MarkdownView, {
    content: '<ul><li>一</li></ul>手写 **加粗**',
  }))
  assert.match(html, /<ul><li>一<\/li><\/ul>/)
  assert.match(html, /<strong>加粗<\/strong>/)
})

test('HTML formatting renders and round-trips without Markdown markers', async () => {
  const value = '<strong>粗</strong> <em>斜</em> <del>删</del> <code>码</code>'
  const { host, changes } = await mount(value)
  const editor = host.querySelector('.rich-editor')
  assert.equal(editor.querySelector('strong')?.textContent, '粗')
  assert.equal(editor.querySelector('em')?.textContent, '斜')
  assert.equal(editor.querySelector('del')?.textContent, '删')
  assert.equal(editor.querySelector('code.rich-code')?.textContent, '码')
  editor.appendChild(dom.window.document.createTextNode('!'))
  await act(async () => { editor.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
  assert.equal(changes.at(-1), `${value}!`)
})

test('headings, lists and quotes render as real block elements', async () => {
  const value = '<h2>标题</h2>\n\n<ul><li>一</li><li>二</li></ul>\n\n<blockquote>引用</blockquote>'
  const { host, changes } = await mount(value)
  const editor = host.querySelector('.rich-editor')
  assert.equal(editor.querySelector('h2')?.textContent, '标题')
  assert.deepEqual([...editor.querySelectorAll('li')].map(node => node.textContent), ['一', '二'])
  assert.equal(editor.querySelector('blockquote')?.textContent, '引用')
  editor.appendChild(dom.window.document.createTextNode('!'))
  await act(async () => { editor.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
  assert.equal(changes.at(-1), `${value}!`)
})

test('hand-written Markdown stays literal in the editor', async () => {
  const { host } = await mount('**粗** 与 `代码`')
  const editor = host.querySelector('.rich-editor')
  assert.equal(editor.textContent, '**粗** 与 `代码`')
  assert.equal(editor.querySelector('strong'), null)
})

test('selection offsets handle carets anchored on the root or an element boundary', async () => {
  const value = '<strong>一</strong>尾'
  const { createRef } = await import('react')
  const ref = createRef()
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(h(RichEditor, { value, ref, onChange: () => {} })) })
  const editor = host.querySelector('.rich-editor')
  const selection = dom.window.getSelection()
  const atRootEnd = dom.window.document.createRange()
  atRootEnd.selectNodeContents(editor)
  atRootEnd.collapse(false)
  selection.removeAllRanges()
  selection.addRange(atRootEnd)
  assert.deepEqual(ref.current.getSelection(), { start: value.length, end: value.length })

  const strong = editor.querySelector('strong')
  const atElementEnd = dom.window.document.createRange()
  atElementEnd.setStart(strong, strong.childNodes.length)
  atElementEnd.collapse(true)
  selection.removeAllRanges()
  selection.addRange(atElementEnd)
  assert.deepEqual(ref.current.getSelection(), { start: 9, end: 9 })
})

test('selection offsets map to source through widgets and wrappers', async () => {
  const value = '<span style="display:block;text-align:center"><span style="color:#d6336c">- [x] 买牛奶</span></span>'
  const { createRef } = await import('react')
  const ref = createRef()
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(h(RichEditor, { value, ref, onChange: () => {} })) })
  const editor = host.querySelector('.rich-editor')
  const walker = dom.window.document.createTreeWalker(editor, 4)
  let node
  while ((node = walker.nextNode())) { if (node.data.includes('买牛奶')) break }
  const range = dom.window.document.createRange()
  range.setStart(node, 0)
  range.setEnd(node, node.data.length)
  const selection = dom.window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  const expected = value.indexOf('买牛奶')
  assert.deepEqual(ref.current.getSelection(), { start: expected, end: expected + 3 })
})
