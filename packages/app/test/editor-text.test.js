import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true },
  ssr: { external: ['@leaf-agent/core'] },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})

after(async () => { await vite.close() })

const {
  paragraphRange, insertText, insertBlock, applyInline, applyTextStyle, applyAlign, applyBlock,
  toggleTodo, setTaskChecked, breakParagraph, plainText,
} = await vite.ssrLoadModule('/src/editor-text.ts')

test('paragraphRange selects the blank-line separated block around the caret', () => {
  const text = '第一段\n\n第二段第一行\n第二行\n\n第三段'
  assert.deepEqual(paragraphRange(text, 0, 0), { start: 0, end: 3 })
  assert.deepEqual(paragraphRange(text, 6, 6), { start: 5, end: 15 })
  assert.deepEqual(paragraphRange(text, 18, 18), { start: 17, end: 20 })
  assert.deepEqual(paragraphRange(text, 4, 4), { start: 5, end: 15 })
})

test('toggleTodo adds and removes an HTML checkbox on the current paragraph', () => {
  const added = toggleTodo('买牛奶', 0, 0)
  assert.equal(added.text, '<input type="checkbox" disabled> 买牛奶')
  assert.equal(added.start, 33)
  const removed = toggleTodo(added.text, 33, 33)
  assert.equal(removed.text, '买牛奶')
  const middle = toggleTodo('前面\n\n<input type="checkbox" checked disabled> 已完成\n\n后面', 8, 8)
  assert.equal(middle.text, '前面\n\n已完成\n\n后面')
})

test('toggleTodo adds the checkbox on the current line next to a block', () => {
  const text = '<h2>标题</h2>\n正文'
  const next = toggleTodo(text, text.length, text.length)
  assert.equal(next.text, '<h2>标题</h2>\n<input type="checkbox" disabled> 正文')
  const inside = toggleTodo('<ul><li>条目</li></ul>', 8, 8)
  assert.equal(inside.text, '<ul><li><input type="checkbox" disabled> 条目</li></ul>')
})

test('toggleTodo only touches the paragraph under the caret', () => {
  const text = '一\n\n二\n\n三'
  const next = toggleTodo(text, 3, 3)
  assert.equal(next.text, '一\n\n<input type="checkbox" disabled> 二\n\n三')
})

test('applyInline wraps the selection, or the whole paragraph when nothing is selected', () => {
  const text = '今天散步'
  const selected = applyInline(text, 0, 2, 'strong', '文字')
  assert.equal(selected.text, '<strong>今天</strong>散步')
  assert.deepEqual([selected.start, selected.end], [8, 10])

  const paragraph = applyInline(text, 2, 2, 'strong', '文字')
  assert.equal(paragraph.text, '<strong>今天散步</strong>')
  assert.deepEqual([paragraph.start, paragraph.end], [8, 12])

  const empty = applyInline('', 0, 0, 'strong', '文字')
  assert.equal(empty.text, '<strong>文字</strong>')
  assert.deepEqual([empty.start, empty.end], [8, 10])
})

test('selections that include surrounding newlines wrap only the text', () => {
  const text = '\n\n文字段落\n\n'
  const bold = applyInline(text, 0, text.length, 'strong', '文字')
  assert.equal(bold.text, '\n\n<strong>文字段落</strong>\n\n')
  const red = applyTextStyle(text, 0, text.length, 'color', '#e5484d')
  assert.equal(red.text, '\n\n<span style="color:#e5484d">文字段落</span>\n\n')
})

test('applyInline removes the enclosing tag on a second tap', () => {
  const bold = applyInline('<strong>重点</strong>', 8, 10, 'strong', '文字')
  assert.equal(bold.text, '重点')
  assert.deepEqual([bold.start, bold.end], [0, 2])
  const paragraph = applyInline('<strong>重点</strong>', 9, 9, 'strong', '文字')
  assert.equal(paragraph.text, '重点')
})

test('inline emphasis tags stack with each other', () => {
  const italicInsideBold = applyInline('<strong>重点</strong>', 8, 10, 'em', '文字')
  assert.equal(italicInsideBold.text, '<strong><em>重点</em></strong>')
  const boldOff = applyInline(italicInsideBold.text, italicInsideBold.start, italicInsideBold.end, 'strong', '文字')
  assert.equal(boldOff.text, '<em>重点</em>')
})

test('applyTextStyle colors, recolors and clears text', () => {
  const colored = applyTextStyle('重点', 0, 2, 'color', '#e5484d')
  assert.equal(colored.text, '<span style="color:#e5484d">重点</span>')
  const recolored = applyTextStyle(colored.text, colored.start, colored.end, 'color', '#3578a5')
  assert.equal(recolored.text, '<span style="color:#3578a5">重点</span>')
  const cleared = applyTextStyle(recolored.text, recolored.start, recolored.end, 'color', null)
  assert.equal(cleared.text, '重点')
})

test('applyTextStyle highlights with a mark element', () => {
  const result = applyTextStyle('一句', 0, 2, 'highlight', '#ffe58f')
  assert.equal(result.text, '<mark style="background-color:#ffe58f">一句</mark>')
})

test('color wraps inside emphasis without breaking the tag', () => {
  const result = applyTextStyle('<strong>买牛奶</strong>', 8, 11, 'color', '#e5484d')
  assert.equal(result.text, '<strong><span style="color:#e5484d">买牛奶</span></strong>')
})

test('applyAlign centers the current paragraph and unwraps on left', () => {
  const centered = applyAlign('居中段落', 2, 2, 'center')
  assert.equal(centered.text, '<span style="display:block;text-align:center">居中段落</span>')
  const right = applyAlign(centered.text, 0, 0, 'right')
  assert.equal(right.text, '<span style="display:block;text-align:right">居中段落</span>')
  const left = applyAlign(right.text, 0, 0, 'left')
  assert.equal(left.text, '居中段落')
})

test('applyBlock writes headings, quotes and lists as HTML and toggles them off', () => {
  const heading = applyBlock('标题', 0, 0, 'heading')
  assert.equal(heading.text, '<h2>标题</h2>')
  assert.equal(applyBlock(heading.text, 0, 0, 'heading').text, '标题')

  const quote = applyBlock('引用', 0, 0, 'quote')
  assert.equal(quote.text, '<blockquote>引用</blockquote>')
  assert.equal(applyBlock(quote.text, 0, 0, 'quote').text, '引用')

  const bullet = applyBlock('一\n二', 0, 0, 'bullet')
  assert.equal(bullet.text, '<ul><li>一</li><li>二</li></ul>')
  assert.equal(applyBlock(bullet.text, 0, 0, 'bullet').text, '一\n二')

  const ordered = applyBlock('一\n二', 0, 0, 'ordered')
  assert.equal(ordered.text, '<ol><li>一</li><li>二</li></ol>')
})

test('applyBlock switches between formats without keeping the old wrapper', () => {
  const quote = applyBlock('<h2>标题</h2>', 0, 0, 'quote')
  assert.equal(quote.text, '<blockquote>标题</blockquote>')
  const list = applyBlock(quote.text, 0, 0, 'bullet')
  assert.equal(list.text, '<ul><li>标题</li></ul>')
})

test('setTaskChecked flips Markdown markers and HTML checkboxes in document order', () => {
  const content = '<input type="checkbox" disabled> 一\n\n- [x] 二\n\n<input type="checkbox" checked disabled> 三'
  const first = setTaskChecked(content, 0, true)
  assert.match(first, /^<input type="checkbox" checked disabled> 一/)
  const second = setTaskChecked(first, 1, false)
  assert.match(second, /\n- \[ \] 二/)
  const third = setTaskChecked(second, 2, false)
  assert.match(third, /<input type="checkbox" disabled> 三$/)
  assert.equal(setTaskChecked(content, 9, true), content)
})

test('inline formatting inside headings and list items touches only the text', () => {
  const bold = applyInline('<h2>标题</h2>', 5, 5, 'strong', '文字')
  assert.equal(bold.text, '<h2><strong>标题</strong></h2>')
  const color = applyTextStyle('<li>条目</li>', 5, 5, 'color', '#e5484d')
  assert.equal(color.text, '<li><span style="color:#e5484d">条目</span></li>')
})

test('formatting text below an image never wraps the image', () => {
  const text = '<img src="data:image/png;base64,AA" alt="图">\n文字'
  const bold = applyInline(text, text.length, text.length, 'strong', '文字')
  assert.equal(bold.text, '<img src="data:image/png;base64,AA" alt="图">\n<strong>文字</strong>')
  const color = applyTextStyle(text, text.length, text.length, 'color', '#e5484d')
  assert.equal(color.text, '<img src="data:image/png;base64,AA" alt="图">\n<span style="color:#e5484d">文字</span>')
  const centered = applyAlign(text, text.length, text.length, 'center')
  assert.equal(centered.text, '<img src="data:image/png;base64,AA" alt="图">\n<span style="display:block;text-align:center">文字</span>')
})

test('formatting text after a checkbox on the same line keeps the checkbox out', () => {
  const text = '<input type="checkbox" disabled> 买牛奶'
  const bold = applyInline(text, text.length, text.length, 'strong', '文字')
  assert.match(bold.text, /^<input type="checkbox" disabled> <strong>买牛奶<\/strong>$/)
})

test('block formats next to an existing list touch only the current line', () => {
  const text = '<ul><li>一</li></ul>\n标题'
  const heading = applyBlock(text, text.length, text.length, 'heading')
  assert.equal(heading.text, '<ul><li>一</li></ul>\n\n<h2>标题</h2>')
  const bold = applyInline(text, text.length, text.length, 'strong', '文字')
  assert.equal(bold.text, '<ul><li>一</li></ul>\n<strong>标题</strong>')
  const converted = applyBlock('<ul><li>一</li></ul>', 8, 8, 'heading')
  assert.equal(converted.text, '<h2>一</h2>')
})

test('applyBlock leaves the caret inside the new block', () => {
  const heading = applyBlock('标题', 0, 0, 'heading')
  assert.equal(heading.start, 6)
  const list = applyBlock('一', 0, 0, 'bullet')
  assert.equal(list.start, 9)
  const centered = applyAlign('居中', 0, 0, 'center')
  assert.equal(centered.start, centered.text.indexOf('</span>'))
})

test('Enter after a block format continues in the expected place', () => {
  const heading = applyBlock('标题', 0, 0, 'heading')
  const afterHeading = breakParagraph(heading.text, heading.start)
  assert.equal(afterHeading.text, '<h2>标题</h2>\n\n')
  const list = applyBlock('一', 0, 0, 'bullet')
  const afterItem = breakParagraph(list.text, list.start)
  assert.equal(afterItem.text, '<ul><li>一</li><li></li></ul>')
  assert.equal(afterItem.start, 18)
})

test('breakParagraph keeps plain paragraphs and ends block formats on Enter', () => {
  const plain = breakParagraph('ab', 1)
  assert.equal(plain.text, 'a\nb')
  assert.equal(plain.start, 2)

  const heading = breakParagraph('<h2>标题</h2>', 4)
  assert.equal(heading.text, '<h2>标题</h2>\n\n')
  assert.equal(heading.start, heading.text.length)

  const centered = breakParagraph('<span style="display:block;text-align:center">居中</span>', 49)
  assert.equal(centered.text, '<span style="display:block;text-align:center">居中</span>\n\n')
})

test('breakParagraph adds list items and exits an empty item', () => {
  const nextItem = breakParagraph('<ul><li>一</li></ul>', 9)
  assert.equal(nextItem.text, '<ul><li>一</li><li></li></ul>')
  assert.equal(nextItem.start, 18)

  const exited = breakParagraph('<ul><li></li></ul>', 8)
  assert.equal(exited.text, '<ul></ul>\n\n')
  assert.equal(exited.start, exited.text.length)
})

test('insertBlock keeps the block on its own paragraph', () => {
  const text = '前面'
  const next = insertBlock(text, 2, 2, '<img src="data:image/jpeg;base64,AA" alt="图片">')
  assert.equal(next.text, '前面\n\n<img src="data:image/jpeg;base64,AA" alt="图片">')
  const middle = insertBlock('上\n下', 1, 1, '图')
  assert.equal(middle.text, '上\n\n图\n\n下')
  const atStart = insertText('正文', 0, 0, '语音')
  assert.equal(atStart.text, '语音正文')
})

test('plainText strips tags, media and legacy image syntax for summaries', () => {
  const content = '<h2>标题</h2><p>正文</p><img src="data:image/png;base64,AA" alt="图片">![旧图](data:image/png;base64,BB)'
  assert.equal(plainText(content), '标题 正文')
  assert.equal(plainText('- [ ] 买牛奶'), '- [ ] 买牛奶')
})
