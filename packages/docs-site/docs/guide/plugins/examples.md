# 开发示例

本文提供可复制的插件起步代码。示例中的第三方服务名使用 `acme*` 前缀，避免占用宿主服务名。包是否安装、宿主是否加载服务、设备是否授予权限是不同条件；请先阅读[插件 API 契约](/guide/plugins/api)和[开发指南](/guide/plugins/development)。

> 示例 1–4 是 **pnpm 工作区插件**（可 `import`、可注册 React 节点）；示例 5 是可直接打包的**第三方 DOM 入口**。要发布成 App 可安装的 zip / GitHub 插件，入口必须打包为单文件并附带 `plugin.json`，不能保留相对导入或裸包导入；见[开发指南第 6 节](/guide/plugins/development#6-打包并安装第三方插件)。

## 示例 1：发布可组合的服务

此插件提供一个纯 TypeScript Markdown 渲染服务，不访问宿主文件系统，也不需要 Android 权限。`@acme/leaf-markdown` 和 `@acme/leaf-preview` 是本例要创建的工作区包名。分别复制 `templates/plugin-starter/` 到 `packages/leaf-markdown` 和 `packages/leaf-preview`，修改 `package.json` 的 `name`，以对应代码替换 `src/index.ts`。消费者在 `dependencies` 中声明 `"@acme/leaf-markdown": "workspace:*"`，宿主以 `workspace:*` 依赖两个示例包及 Core。在根目录执行 `pnpm install`，再执行 `pnpm -r --filter @acme/leaf-preview... run build`。宿主入口使用支持顶层 await 的 ESM。提供者和消费者分别放在各自的包中，并将服务类型作为提供者包的公开导出。

```ts
// src/index.ts
import type { Context } from 'cordis'

export interface AcmeMarkdownService {
  render(input: { title: string; body: string }): string
}

declare module 'cordis' {
  interface Context {
    acmeMarkdown: AcmeMarkdownService
  }
}

export function acmeMarkdownPlugin(ctx: Context) {
  const service: AcmeMarkdownService = {
    render: ({ title, body }) => `# ${title}\n\n${body}`,
  }

  return ctx.provide('acmeMarkdown', service)
}
```

消费者包安装类型提供者作为依赖，并使用运行时 `.inject`：

```ts
// src/index.ts
import type { Context } from 'cordis'
import type {} from '@acme/leaf-markdown'

export function acmePreviewPlugin(ctx: Context, onPreview: (text: string) => void) {
  onPreview(ctx.acmeMarkdown.render({ title: '今天', body: '完成插件联调。' }))
}

acmePreviewPlugin.inject = ['acmeMarkdown']
```

宿主先加载提供者，再加载消费者；准备单独卸载消费者时保留返回句柄：

```ts
import { createLeafCore, loadPlugin } from '@leaf-agent/core'
import { acmeMarkdownPlugin } from '@acme/leaf-markdown'
import { acmePreviewPlugin } from '@acme/leaf-preview'

const core = createLeafCore()
const outputs: string[] = []
try {
  await loadPlugin(core.ctx, acmeMarkdownPlugin)
  const preview = loadPlugin(core.ctx, acmePreviewPlugin, text => outputs.push(text))
  await preview
  if (outputs[0] !== '# 今天\n\n完成插件联调。') throw new Error('预览结果不匹配')
  await preview.dispose()
} finally {
  await core.stop()
}
```

如果服务初始化依赖异步资源，应让插件初始化等待必要准备工作，并在失败时拒绝；用 `ctx.effect()` 注册对应清理。不要假设 `await handle` 一定代表必需依赖已就绪。

## 示例 2：订阅笔记并注册 UI 插槽

该面板使用官方存储服务和 `SIDEBAR_BOTTOM` 插槽。它只展示标题，不把笔记上传到网络。宿主必须已经加载存储提供者并挂载该插槽。

```tsx
import { create } from 'zustand'
import { SIDEBAR_BOTTOM, type LeafContext } from '@leaf-agent/core'
import { observeNotes, type Note } from '@leaf-agent/plugin-storage'

export function noteListPlugin(ctx: LeafContext) {
  const useNotes = create<readonly Note[]>(() => [])
  const observation = observeNotes(ctx, notes => useNotes.setState(notes, true))

  function NoteList() {
    const notes = useNotes()
    return <ul aria-label="笔记">
      {notes.map(note => <li key={note.id}>{note.title || '无标题'}</li>)}
    </ul>
  }

  ctx.ui.registerSlot(SIDEBAR_BOTTOM, <NoteList />)
  return observation.ready
}

noteListPlugin.inject = ['storage']
```

`observeNotes()` 将观察者绑定到插件 Context；插件卸载时会清理观察。若面板要进行网络或文件操作，应另行定义用户授权、取消、错误和卸载语义，不能把展示笔记误当作上传授权。

## 示例 3：消费 AI 增量文本

`ctx.aiGateway` 由 AI 网关插件提供。调用者明确选择服务与模型，流式消费时应支持取消，并在插件卸载或用户取消时中止请求。下面的插件把结果交给调用方，不写入笔记，也不自动切换到其他服务。旧接口 `ctx.ai.stream({ route: providerId, ... })` 仍然可用。

```ts
import type { Context } from 'cordis'
import type {} from '@leaf-agent/plugin-ai-gateway'

export function aiSummaryPlugin(
  ctx: Context,
  input: { text: string; providerId: string; model: string; signal: AbortSignal; onDelta: (delta: string) => void },
) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const cleanup = ctx.effect(() => {
    input.signal.addEventListener('abort', cancel, { once: true })
    if (input.signal.aborted) cancel()
    return () => {
      input.signal.removeEventListener('abort', cancel)
      cancel()
    }
  })
  return (async () => {
    try {
      for await (const delta of ctx.aiGateway.stream({
        providerId: input.providerId,
        model: input.model,
        messages: [{ role: 'user', content: input.text }],
        signal: controller.signal,
      })) {
        if (!controller.signal.aborted) input.onDelta(delta)
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error
    } finally {
      cleanup()
    }
  })()
}

aiSummaryPlugin.inject = ['aiGateway']
```

示例假定 `providerId` 指向 AI 网关里已配置的服务。调用方传入服务支持的 `model` 和自己的 `AbortController.signal`，用户点击取消时调用该控制器的 `abort()`。取消后保留已收到的文本；请求失败应展示失败，不得静默改走其他服务。参见 [AI 网关 API](/guide/capabilities/ai)。

## 示例 4：带选项与资源清理的插件骨架

此模板展示同步初始化、用户配置和 `ctx.effect()` 清理。将 `acmeTicker` 改为自己带前缀的唯一服务名；若不提供服务，删除 `ctx.provide()` 与相应类型扩展即可。

```ts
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
```

此示例只创建进程内计时器。涉及 DOM、网络、原生桥接或持久化时，遵循相同资源所有权原则，并处理失败与取消。

## 示例 5：把第三方 DOM 界面注册到 App 位置

第三方 zip 入口不能 `import react`，但可以用 `ctx.ui.registerMount` 注册普通 DOM。下面的插件把一个卡片放到首页顶部，并选用宿主公共样式；位置名只是便捷入口，不是白名单。

```js
// index.js（已打包为单文件）
export default function (ctx) {
  ctx.ui.registerMount('home-top', container => {
    container.classList.add('leaf-ui-card')

    const title = document.createElement('strong')
    title.className = 'leaf-ui-title'
    title.textContent = '来自插件'

    const text = document.createElement('span')
    text.className = 'leaf-ui-text'
    text.textContent = '这段界面由插件代码注册，停用后自动移除。'

    container.append(title, text)
    return () => { /* 移除监听器、计时器等 */ }
  }, { publicStyles: true })
}
```

也可以把任意元素作为目标：`ctx.ui.registerMount(element, render)`。宿主会在元素内创建挂载层并在插件卸载时移除；如果需要完全自定义位置，仍可用 `ctx.effect` 直接管理 DOM。注册只写在插件代码里，App 的「设置 → 界面插槽」仅只读展示位置与占用数。

## 服务契约模板

新服务的类型、行为和测试应共同定义，而不是只声明一个方法名。复制以下清单到自己的包 README，并替换方括号内容：

```markdown
# [服务包名称]

- 包导入入口：[包名/导出路径]
- Cordis 服务名：[唯一名称，例如 acmeSearch]
- 提供插件：[插件导出名及配置]
- 消费依赖：`inject = ['[服务名]']`
- 服务类型：[公开 TypeScript 类型]
- 初始化前提：[其他服务、用户操作或平台条件]
- 权限与数据范围：[读取/写入什么数据，数据是否离开设备]
- 成功结果：[返回值、事件及顺序]
- 失败行为：[拒绝、错误类型/可观察错误；是否可能部分完成]
- 取消行为：[AbortSignal、取消时机与资源释放]
- 卸载行为：[监听、计时器、连接、插槽等如何清理]
- 持久化与重启：[保存位置及生命周期]
- 测试：[成功、失败、取消、卸载与重新加载用例]
```

## 工作区插件目录模板

复制 `templates/plugin-starter/` 到工作区的 `packages/` 下，即可从示例 4 开始开发。构建和测试命令见[插件构建模板](/guide/plugins/templates)。

> 这是 pnpm 工作区包的目录结构，**不是** App 可直接安装的 zip 结构。第三方插件包需要 `plugin.json` + 打包后的单文件 `index.js`，目录里不能依赖 `src/` 的相对导入；见[开发指南第 6 节](/guide/plugins/development#6-打包并安装第三方插件)。

```text
my-leaf-plugin/
├── package.json
├── tsconfig.json
├── README.md
├── src/
│   ├── index.ts       # 公开类型、服务声明、插件入口
│   └── service.ts     # 可选：独立服务实现
└── test/
    └── plugin.test.js # 宿主加载后的行为与清理验证
```

至少测试消费者可观察到的成功结果、缺少依赖或后端失败、卸载后的资源清理，以及重新加载是否产生重复监听。涉及 Android 的行为还须记录 APK 构建和设备验证结果；模拟测试不能替代设备验收。更多约束见[Android 原生 API](/guide/capabilities/native)。

## 第三方基础模板：笔记卡片

`templates/plugin-basic/` 是可直接安装的第三方插件项目，演示最小闭环：

```ts
export default function basicTemplatePlugin(ctx, config = {}) {
  const storage = () => ctx.get('storage') ?? ctx.reflect.get('storage')
  ctx.ui.registerMount('home-top', container => {
    container.classList.add('leaf-ui-card')
    const count = document.createElement('span')
    count.className = 'leaf-ui-text'
    const create = document.createElement('button')
    create.className = 'leaf-ui-button'
    create.textContent = '新建快速笔记'
    create.onclick = async () => {
      await storage()?.createNote({ title: '快速笔记', content: '' })
      count.textContent = `当前共有 ${(await storage()?.getNotes()).length} 条笔记`
    }
    container.append(count, create)
    return () => { create.onclick = null }
  }, { publicStyles: true })
}
```

完整源码还包括设置项（标题、是否显示按钮、分类）、`notes:updated` 订阅与清理，以及 `build.mjs` 的 esbuild + zip 流程。构建后的包在 `第三方插件/构建模板/leaf-plugin-basic-0.1.0.zip`。

## 第三方界面模板：多位置与主题变量

`templates/plugin-ui/` 演示 UI / 主题作者常用的三种能力：

```ts
const href = await ctx.plugins.assetUrl('com.example.ui-kit', 'style.css')
ctx.effect(() => {
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = href
  document.head.append(link)
  return () => link.remove()
})

for (const placement of ['home-top', 'plugin-cards', 'sidebar-extra', 'settings-top']) {
  ctx.ui.registerMount(placement, container => {
    container.className = 'leaf-kit-card'
    container.style.setProperty('--kit-accent', '116 198 240')
    container.textContent = '界面模板'
  })
}
```

宿主主题变量是 RGB 三元组（`rgb(var(--accent))`）；局部主题优先使用插件自己的变量，覆盖全局 `--accent` 时必须恢复原值。完整源码、样式表和验证清单见[插件构建模板](/guide/plugins/templates)与 `templates/plugin-ui/`。
