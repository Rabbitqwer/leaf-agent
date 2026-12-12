# Leaf Agent 插件开发指南

本指南带你完成三个操作：发布一个自定义服务、从另一个插件使用它，以及卸载插件并验证清理。示例面向本项目的 pnpm 工作区。查询方法签名、返回值和宿主接入状态，请使用[插件 API 契约](plugin-api.md)。

需要写 TypeScript 服务代码时，可复制[插件起步模板](../templates/plugin-starter/README.md)；注意它是**工作区包**，不是可直接安装的第三方插件包，发布前必须另行打包（见第 6 节）。跨包依赖、笔记面板、AI 流和卸载清理的完整代码见[开发示例](plugin-examples.md)。

要直接做一个可安装的第三方插件，复制[基础模板](../templates/plugin-basic/README.md)（笔记 + UI）或[界面模板](../templates/plugin-ui/README.md)（主题 / 挂载 / 样式表）。两个模板都自带 esbuild 构建、零依赖 zip 和冒烟测试，构建与验证流程见[插件构建模板](plugin-templates.md)。

## 1. 定义服务并发布类型

假设两个团队约定用 `acmeExport` 将一条笔记转换为 Markdown。双方只需约定输入与返回值，导出插件无需依赖 App、数据库或 Android 权限。将以下内容保存为 `export-plugin.ts`。

```ts
import type { Context } from 'cordis'

export interface MarkdownExport {
  render(note: { title: string; content: string }): string
}

declare module 'cordis' {
  interface Context {
    acmeExport: MarkdownExport
  }
}

export function exportPlugin(ctx: Context) {
  const service: MarkdownExport = {
    render: ({ title, content }) => `# ${title}\n\n${content}`,
  }
  return ctx.provide('acmeExport', service)
}
```

从服务包入口导出类型和插件。消费者依赖该包的类型声明，宿主决定加载哪个提供者。若服务还需要把结果写入手机文件，请将用户选定的文件句柄、写入失败和所需平台入口写入契约。上例只返回字符串。

## 2. 编写消费者并验证加载

将以下文件在同一目录保存为 `consumer.ts`。类型导入让 TypeScript 看到模块扩展，`.inject` 让 Cordis 在运行时跟踪服务依赖。

```ts
import type { Context } from 'cordis'
import type {} from './export-plugin.js'

export function previewPlugin(ctx: Context, publish: (text: string) => void) {
  publish(ctx.acmeExport.render({ title: '周记', content: '完成插件联调。' }))
}

previewPlugin.inject = ['acmeExport']
```

在工作区的 TypeScript 包中，用下面的宿主入口加载两者。示例使用 ESM，相对导入中的 `.js` 指编译后的模块。运行时断言也可以作为两个插件共同维护的消费者测试。

```ts
import assert from 'node:assert/strict'
import { createLeafCore, loadPlugin } from '@leaf-agent/core'
import { exportPlugin } from './export-plugin.js'
import { previewPlugin } from './consumer.js'

const core = createLeafCore()
try {
  const messages: string[] = []
  await loadPlugin(core.ctx, exportPlugin)
  const preview = loadPlugin(core.ctx, previewPlugin, text => messages.push(text))
  await preview
  assert.deepEqual(messages, ['# 周记\n\n完成插件联调。'])
  await preview.dispose()
} finally {
  await core.stop()
}
```

此处先加载提供者，以便立即得到预览结果。宿主也可以先登记消费者，但必需服务缺失时消费者可能仍在等待。要判断功能是否就绪，应检查实际激活状态或使用上例这样的可观察结果。需要单独卸载时，先保存 `loadPlugin()` 返回的句柄，再 `await` 它。

## 3. 在 UI 插件中观察笔记

将以下示例保存为 `note-panel.tsx`，使用 React 自动 JSX 运行时。宿主需先加载 `@leaf-agent/plugin-storage` 的一个提供者。`observeNotes()` 处理初读和更新事件的先后顺序；使用插件自身的 `ctx` 订阅，使监听和插槽都能随插件卸载。

```tsx
import { create } from 'zustand'
import { SIDEBAR_BOTTOM, type LeafContext } from '@leaf-agent/core'
import { observeNotes, type Note } from '@leaf-agent/plugin-storage'

export async function notePanelPlugin(ctx: LeafContext) {
  const useNotes = create<readonly Note[]>(() => [])
  await observeNotes(ctx, notes => useNotes.setState(notes, true)).ready

  function NotePanel() {
    const notes = useNotes()
    return <ul aria-label="笔记列表">
      {notes.map(note => <li key={note.id}>{note.title}</li>)}
    </ul>
  }

  ctx.ui.registerSlot(SIDEBAR_BOTTOM, <NotePanel />)
}

notePanelPlugin.inject = ['storage']
```

独立浏览器宿主可以使用下面的 `.tsx` 入口，页面需包含 `<div id="root"></div>`。在现有 App 中加载面板时，直接复用已有的 Core、存储服务和插槽。

```tsx
import { createLeafCore, loadPlugin, mountLeaf, SIDEBAR_BOTTOM, Slot } from '@leaf-agent/core'
import { storagePlugin } from '@leaf-agent/plugin-storage'
import { notePanelPlugin } from './note-panel.js'

export async function startPanel(container: Element) {
  const core = createLeafCore()
  try {
    await loadPlugin(core.ctx, storagePlugin)
    await core.ctx.storage.createNote({ title: '第一条笔记', content: '' })
    await loadPlugin(core.ctx, notePanelPlugin)
    mountLeaf(core.ctx, container, <Slot name={SIDEBAR_BOTTOM} />)
    return core.stop
  } catch (error) {
    await core.stop()
    throw error
  }
}

const container = document.getElementById('root')
if (!container) throw new Error('页面缺少 root 元素')
const stop = await startPanel(container)
window.addEventListener('pagehide', () => { void stop() }, { once: true })
```

## 4. 管理主题和外部资源

使用创建资源的插件 Context 注册清理函数。下面的主题只覆盖两个颜色变量，卸载后宿主原有样式自然生效。

```ts
import type { LeafContext } from '@leaf-agent/core'

export function paperTheme(ctx: LeafContext) {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = ':root { --background: 248 245 237; --foreground: 38 53 47; }'
    document.head.append(style)
    return () => style.remove()
  })
}
```

其他可用变量包括 `--card`、`--muted`、`--muted-foreground`、`--primary`、`--primary-foreground`、`--border` 和 `--radius`。部分组件仍有硬编码颜色。添加计时器、DOM 监听或网络请求时，按同一方式在清理函数中取消计时器、移除监听或中止请求。

## 5. 验证与交付

在工作区根目录执行：

```sh
pnpm -w test
pnpm -w build
```

- **服务插件**：用独立消费者断言返回值或事件。依赖外部资源时，覆盖失败、卸载清理，以及重新加载后是否重复订阅。可参考[存储契约测试](../packages/plugin-storage/test/storage.test.js)。
- **UI 插件**：在 JSDOM 中挂载实际 `<Slot>`，验证写入后刷新、卸载后条目消失。可参考[生命周期测试](../packages/core/test/lifecycle.test.js)和 [App 测试](../packages/app/test/app.test.js)。
- **Android 插件**：在 JS 与 Native 两端处理异常。分别记录 APK 构建与设备结果，包括权限拒绝、授权、撤回、服务断开和重启。Keystore 或持久化失败应返回错误；不得改用普通存储并报告成功。详见[原生 API](native-api.md)。
- **发布契约**：在服务包 README 列明导入入口、服务名、类型、依赖版本、加载方式、权限、数据去向、失败及卸载行为。社区服务可独立发布。若通过当前扩展管理器分发，还需满足宿主目录、签名和版本匹配条件，详见[扩展管理 API](extensions-api.md)。

## 6. 打包并安装第三方插件

App 的「设置 → 第三方插件」支持两种安装方式：粘贴 GitHub 仓库或插件目录链接，宿主直接读取仓库中的 `plugin.json`、入口和资源文件；或者从本机选择 zip 插件包。安装后默认停用，只有用户手动启用时才执行；停用或卸载会释放它在 Cordis 作用域内注册的 effect。可直接复制[示例插件包](../templates/hello-plugin/README.md)，仓库根目录的 `templates/hello-plugin.zip` 是打好的成品。

一个最小的插件目录包含清单、入口和可选资源：

```
leaf-plugin/
├─ plugin.json
├─ index.js     ← main 指定的入口，必须已打包为单文件
└─ style.css    ← 其他资源，通过 assetUrl 读取
```

```json
{
  "id": "com.example.hello",
  "name": "示例提示",
  "version": "1.0.0",
  "category": "工具",
  "description": "在页面上显示一条提示。",
  "author": "Example",
  "main": "index.js",
  "assets": ["style.css"],
  "settings": [
    { "key": "greeting", "label": "提示文字", "type": "text", "default": "你好" },
    { "key": "position", "label": "显示位置", "type": "select", "default": "top",
      "options": [{ "label": "顶部", "value": "top" }, { "label": "底部", "value": "bottom" }] },
    { "key": "bordered", "label": "显示边框", "type": "boolean", "default": false }
  ]
}
```

```js
export default async function (ctx, config = {}) {
  const href = await ctx.plugins.assetUrl('com.example.hello', 'style.css')

  ctx.effect(() => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    if (href) link.href = href

    const tip = document.createElement('div')
    tip.textContent = config.greeting ?? '你好'
    tip.style.cssText = `position:fixed;left:50%;transform:translateX(-50%);z-index:90;${
      config.position === 'bottom' ? 'bottom:86px' : 'top:70px'};`
    if (config.bordered === true) tip.classList.add('leaf-hello-tip--bordered')

    document.head.append(link)
    document.body.append(tip)
    return () => {
      tip.remove()
      link.remove()
    }
  })
}
```

安装约束与生命周期：

- **GitHub 源码安装**。可以粘贴仓库地址（`https://github.com/owner/repo`，默认尝试 `main`、`master` 分支）、目录地址（`…/tree/<ref>/<目录>`）、标签地址（`…/releases/tag/<tag>`），或 `plugin.json` / 入口文件 / `raw.githubusercontent.com` 链接。宿主直接从 `raw.githubusercontent.com` 读取 `plugin.json`、`main` 入口、`style.css`（存在时）以及 `assets` 中列出的全部文件；仓库必须是公开的。插件在子目录时请粘贴该目录的 `tree` 链接。
- **本机仅接受 zip**。`plugin.json` 必须位于 zip 根目录或唯一的顶层文件夹内，且整个包只能有一个；`main` 为入口路径，默认 `index.js`，必须是 `.js` 或 `.mjs` 且不能跳出包目录。入口必须已打包为单文件，不能相对导入其他文件或裸包；导出可以是 `default`、`plugin`、`apply`，也可以是唯一的函数导出。`.zip` 的 GitHub 直链（`blob`、`releases/download`、`archive`）仍按包下载。
- **设置项**。`settings` 最多 24 项，类型为 `text`、`number`、`boolean` 或 `select`；`default` 决定初始值，数字支持 `min` / `max` / `step`，下拉项使用 `{ label, value }`。宿主保存并规范化用户输入，启用时把设置作为第二个参数传入；修改设置会重启正在运行的插件。
- **资源**。除清单和入口外的文件都可以通过 `await ctx.plugins.assetUrl(id, path)` 读取，返回 `blob:` URL；路径相对于包根目录，不能跳出包目录。GitHub 安装时，`style.css` 会自动获取，其他资源必须列在 `assets` 中（最多 64 项）；zip 安装则包含包内全部文件。插件卸载时这些 URL 会被回收。
- 安装只校验并保存包，不启动插件；启用使用 `ctx.use()`，停用使用对应 Fiber 的 `dispose()`。失败时开关保持关闭，并在插件行内显示原因。
- 安装记录和插件包保存在本机，不上传到任何服务。再次安装同一 `id` 会**覆盖更新**：替换旧包，保留启用状态和仍然存在的设置项；新包校验或保存失败时回滚到旧版本。插件包上限 1.5 MB，解压后单文件上限 4 MB、总计上限 8 MB。
- 第三方插件与主程序共享 JS 环境，可以访问 `ctx`、工作区数据和网络。宿主提供应用级开关，不提供运行时隔离或权限沙箱，只应安装可信来源的插件。

### 6.1 工作区包与第三方插件包不是一回事

`templates/plugin-starter` 这类模板是**工作区服务包**，用于把 TypeScript 源码放进 pnpm workspace，由宿主代码 `import` 后 `loadPlugin()`。它不能直接压成 zip 安装。

| | 工作区服务包 | 第三方插件包（zip / GitHub） |
|---|---|---|
| 组成 | `package.json`、`src/*.ts`、构建后的 `dist/*.js` | `plugin.json` + 已打包的单文件入口 |
| 加载方式 | 宿主 `import` 或 `loadPlugin(ctx, plugin)` | 宿主动态 `import()` 入口模块 |
| 模块解析 | 可相对导入、裸包导入 | **不解析**任何相对导入或裸包导入 |
| 配置来源 | 函数参数，调用方决定 | `plugin.json` 的 `settings`，作为第二个参数传入 |
| UI | 可 `import react`，注册 React 节点 | 不能解析 `react`；可用 `ctx.effect` 管理 DOM/CSS，或另做工作区 UI 插件 |
| Cordis | 可 `import { Context }`、`ctx.use()` | 只能 `import type`；运行时从传入的 `ctx` 取能力 |

### 6.2 从 TypeScript 源码生成可安装包

以 `src/plugin.ts` 为第三方入口，先生成单文件，再和清单一起打包：

```sh
pnpm add -D esbuild
pnpm exec esbuild src/plugin.ts --bundle --format=esm --platform=browser \
  --target=es2020 --minify --outfile=plugin/index.js
```

把 `plugin.json` 放进 `plugin/`，再将 `plugin/` 内的文件压成 zip。入口应保留 `export default`（或 `plugin` / `apply`）。只被工作区使用的插件可以继续用 `loadPlugin`；发布第三方包时，另写一个把 `config` 转成服务选项的薄入口，不要在入口里调用 `createLeafCore()` 或 `loadPlugin()`。

### 6.3 第三方 UI 放置位置

第三方入口不能解析 React，但可以直接注册 DOM。App 提供几个稳定的便捷位置；它们是**便利入口，不是白名单**，插件仍可注册到任意元素或自行管理 DOM。

| 位置 | `name` | 位置说明 |
|---|---|---|
| 首页顶部 | `home-top` | 标题栏与笔记列表之间。 |
| 功能卡片页 | `plugin-cards` | 首页与图片页之间的独立页，用于大卡片；只有至少一个卡片注册时才出现。 |
| 侧边栏底部 | `sidebar-extra` | 侧边栏工作区卡片上方。 |
| 设置页顶部 | `settings-top` | 设置菜单上方。 |
| 插件设置 | `plugin-settings:<插件 id>` | 在「设置 → 第三方插件 / 内置插件」里点击插件齿轮打开的设置对话框中渲染，例如 `plugin-settings:com.acme.my-plugin`。 |

```js
export default function (ctx) {
  ctx.ui.registerMount('home-top', container => {
    container.classList.add('leaf-ui-card')
    const title = document.createElement('strong')
    title.className = 'leaf-ui-title'
    title.textContent = '来自插件'
    container.append(title)
    return () => { /* 清理监听器、计时器等 */ }
  }, { publicStyles: true })
}
```

- 注册写在插件代码里，由 `ctx.effect` 作用域管理；停用/卸载时自动移除，无需在设置页手动操作。
- `registerMount` 的第一个参数也可以是任意 `HTMLElement`：宿主会立即在它里面创建挂载层，卸载时一并移除。
- `options.publicStyles: true` 会启用宿主公共样式，可在内容中使用 `.leaf-ui-card`、`.leaf-ui-title`、`.leaf-ui-text`、`.leaf-ui-row`、`.leaf-ui-button`、`.leaf-ui-input`；不开启时完全由插件自己的 CSS 控制。
- 未知的字符串位置不会报错，但只有宿主渲染了同名位置才会显示；需要完全自定义位置时，传元素或直接用 `ctx.effect` 管理 DOM。
- App 的「设置 → 界面插槽」是只读参考页，列出位置、用途和当前占用数，不提供手动注册。
- `plugin-cards` 只用来放大卡片；没有插件注册卡片时，App 不显示“功能”页和对应底部入口。卡片高度有限，内容较多时请用内部滚动或折叠。
- 点击插件主区域打开「简介」（`plugin.json` 的 `description` 和 App 自动检测的权限范围），点击齿轮打开「设置」（声明字段与 `plugin-settings:<id>` 挂载），两者互不混杂。权限检测扫描入口与包内文本资源里的能力关键词（如 `UsageStatsManager`、`CalendarContract`、`LeafHealthNative`），只作提示，不是安全边界。

### 6.4 发布前检查清单

- [ ] `plugin.json` 在 zip 根目录，或位于唯一的顶层文件夹内。
- [ ] `id` 只含小写字母、数字、点、下划线、短横线，且不以 `leaf.` 开头；升级时保持同一个 `id`。
- [ ] `main` 指向包内存在的 `.js` / `.mjs` 文件，大小写与实际一致。
- [ ] 入口已打包为单文件：没有 `import`、`export ... from`、`require()` 或动态导入其他模块；`import type` 在构建后应消失。
- [ ] 入口只使用传入的 `ctx`，不从 `@leaf-agent/core`、`cordis` 或 React 做运行时导入。
- [ ] 设置值已按类型处理：`select` 是字符串，`number` 是数字，`boolean` 是布尔值；不要拿 `"0"` 和 `0` 直接比较。
- [ ] 需要清理的 DOM、监听器、计时器和请求都放在 `ctx.effect()` 返回的清理函数里；`ctx.provide()` 注册的服务会随插件卸载注销。
- [ ] 硬依赖才用 `inject`。可后到的服务（如 `ctx.ai`）应惰性读取，缺失时给出可读错误；否则用户只会看到“开关已启用但没有效果”。
- [ ] 公开分发的服务名建议使用项目前缀（如 `acmeCalendar`）；若为兼容已有消费者保留通用名（如 `calendar`），请在 README 注明冲突风险与改名方法。
- [ ] UI 注册写在插件入口的 `ctx.ui.registerMount(...)` 里，并由 `ctx.effect` 作用域自动清理；不要要求用户在设置页手动选择位置。
- [ ] 只在需要宿主公共样式时传 `{ publicStyles: true }`，并使用 `.leaf-ui-card` 等公共类；自定义 DOM/固定定位不会被限制。
- [ ] `assets` 里列出的路径都存在且使用相对路径；入口和 `plugin.json` 本身不要列进 `assets`。
- [ ] zip 不超过 1.5 MB，解压后单文件不超过 4 MB、总计不超过 8 MB；不要包含 `node_modules/`、锁文件、测试产物或 source map。
- [ ] 安装后默认停用；手动启用并实际调用一次服务，再测试停用/卸载后的清理。

### 6.5 常见错误

| 现象 | 常见原因 | 修复 |
|---|---|---|
| 安装提示找不到 `plugin.json` | 压缩了整个仓库或 `src/` 目录 | 让清单位于 zip 根目录或唯一顶层文件夹 |
| 安装成功，启用时报 `Failed to resolve module specifier` | 入口里有 `import './x.js'` 或 `import 'cordis'` | 用 esbuild 等打包成单文件 |
| 开关已启用，但消费插件等不到服务 | 声明了 `inject`，而宿主没有加载该服务 | 确认提供方已加载；或改为软依赖并给出明确错误 |
| 设置保存了但不生效 | `select` 字符串没转成数字/枚举，或入口没用第二个参数 | 在入口统一收敛 `config` |
| 安装被拒绝：包过大 | 把 `node_modules/`、`dist/`、源码一起打包 | 只放清单、入口和必要资源 |
| 资源加载失败 | `assets` 未声明、路径大小写不符或越界 | 使用相对清单的路径并逐项声明 |
| 卸载后仍有元素/定时器 | 没有在 `ctx.effect()` 中注册清理 | 把所有副作用收进 effect |
| 与服务提供方类型冲突 | 在插件入口 `import` 了宿主包并 `declare module` | 只 `import type`，运行时用 `ctx` 的结构契约 |

插件清单字段与 `ctx.plugins` 管理接口的完整契约见[插件 API](plugin-api.md#插件管理ctxplugins)。
