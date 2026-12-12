# API 总览

Leaf-Agent 的编程接口以 Cordis 服务组织。宿主创建内核并加载插件；插件通过传入的 `ctx` 注册服务、界面与资源清理。本页给出可用服务、加载前提与详细契约的入口。

## 最小宿主

```ts
import { createLeafCore, loadPlugin } from '@leaf-agent/core'

const core = createLeafCore()
try {
  await loadPlugin(core.ctx, myPlugin, options)
} finally {
  await core.stop()
}
```

`createLeafCore()` 返回 `{ ctx, stop }`；`loadPlugin()` 返回 Cordis `ctx.use()` 的句柄，可保存后 `await handle.dispose()` 单独卸载。

## 内核与 UI 导出

| 导出 | 用途 |
| --- | --- |
| `createLeafCore()` | 创建 Cordis 内核与 `stop()`。 |
| `loadPlugin(ctx, plugin, ...args)` | 加载插件并返回句柄。 |
| `mountLeaf(ctx, container, content)` | 创建带 Provider 的 React root，返回清理函数。 |
| `CordisProvider` / `useCordis` | 在 React 中访问 `ctx`；Provider 外调用会抛错。 |
| `Slot` / `DomSlot` / `SIDEBAR_BOTTOM` | 渲染具名插槽；`SIDEBAR_BOTTOM` 是侧边栏底部 React 插槽名。 |

UI 注册的完整方法见[插件 API · UI 与主题](/guide/plugins/api#ui-与主题)。

## 服务一览

| 服务 | 提供包 | 加载前提 | 详细契约 |
| --- | --- | --- | --- |
| `ctx.ui` | `@leaf-agent/core` | 内核启动 | [UI 与主题](/guide/plugins/api#ui-与主题) |
| `ctx.storage` | `@leaf-agent/plugin-storage`（App 使用工作区后端） | 工作区打开 | [笔记存储](/guide/plugins/api#笔记存储ctxstorage) |
| `ctx.plugins` | App 的 `pluginHostPlugin` | 打开工作区 | [插件管理](/guide/plugins/api#插件管理ctxplugins) |
| `ctx.aiGateway` / `ctx.ai` | `@leaf-agent/plugin-ai-gateway` | 网关启用 | [AI 网关 API](/guide/capabilities/ai) |
| `ctx.media` | `@leaf-agent/plugin-media` | 宿主配置后端 | [媒体插件 API](/guide/capabilities/media) |
| `ctx.extensions` | `@leaf-agent/plugin-extensions` | 宿主配置信任根与目录 | [扩展管理 API](/guide/capabilities/extensions) |
| `ctx.shizuku` | `@leaf-agent/plugin-native` | Android + 加载插件 | [Android 原生 API](/guide/capabilities/native) |
| `ctx.screen` / `ctx.screen.virtual` | `@leaf-agent/plugin-native` | Android + Shizuku 授权 | [Android 原生 API](/guide/capabilities/native) |
| `ctx.secrets` | `@leaf-agent/plugin-native` | Android + 加载插件 | [Android 原生 API](/guide/capabilities/native) |
| `ctx.agent` | `packages/plugin-agent` | 网关就绪 + 助手插件启用 | [Agent 模式](/guide/capabilities/ai#agent-模式) |

包导出某个服务不等于默认 App 已加载它，也不等于设备已授予权限。内置运行时插件（Shizuku、屏幕、密钥）由用户在「设置 → 内置插件」中启用。

## 服务速查

### `ctx.storage`

```ts
const notes = await ctx.storage.getNotes()
const note = await ctx.storage.createNote({ title: '标题', content: '<p>正文</p>' })
await ctx.storage.updateNote(note.id, { content: '<p>更新</p>' })
await ctx.storage.deleteNote(note.id)
```

第三方 zip 入口不能可靠声明 `inject`，请用 `ctx.get('storage')` 或 `ctx.reflect.get('storage')` 惰性取值。

### `ctx.ui`

```ts
ctx.ui.registerSlot('侧边栏插槽名', <Panel />)          // React 节点
ctx.ui.registerMount('home-top', container => {        // DOM
  container.textContent = '来自插件'
  return () => { /* 清理 */ }
}, { publicStyles: true })
```

### `ctx.plugins`

```ts
const snapshot = ctx.plugins.snapshot()
const href = await ctx.plugins.assetUrl('com.example.hello', 'style.css')
await ctx.plugins.enable('com.example.hello')
```

### `ctx.aiGateway`

```ts
for await (const delta of ctx.aiGateway.stream({
  providerId: 'ollama-home',
  model: 'qwen2.5:7b',
  messages: [{ role: 'user', content: '你好' }],
  signal,
})) process.stdout.write(delta)
```

### `ctx.screen`

```ts
const status = await ctx.screen.permission()   // unavailable | denied | granted
const snapshot = await ctx.screen.snapshot()   // { id, xml }
await ctx.screen.virtual.start({ width: 720, height: 1280, densityDpi: 320 })
const frame = await ctx.screen.virtual.frame() // { image, bytes }
```

### `ctx.secrets`

```ts
await ctx.secrets.set('api-key', value)
const configured = await ctx.secrets.has('api-key')
await ctx.secrets.remove('api-key')
```

## 生命周期与资源

| 规则 | 说明 |
| --- | --- |
| `ctx.effect(setup)` | 注册可回滚资源；`setup` 返回清理函数。 |
| `ctx.provide(name, service)` | 注册服务；插件卸载时注销。 |
| `.inject` | 声明硬依赖；服务缺失时消费者等待，不会立即执行。 |
| 停用 | dispose Fiber，释放插槽、挂载、监听器、计时器与样式。 |
| 卸载 | 先停用，再删除本机插件包；不删除笔记。 |

## 错误约定

- 存储：未找到返回 `undefined` / `false`，ID 冲突抛错。
- AI：`AbortError` 表示取消或网关卸载；HTTP 错误消息只含服务名与状态。
- 媒体：`MediaError.code` 为 `unavailable`、`invalid-ref`、`unsupported-format`、`permission-denied`、`invalid-response`、`disposed`。
- 原生：屏幕调用返回 `UNAVAILABLE`、`PERMISSION_DENIED`、`BUSY`、`INVALID_ARGUMENT`、`STALE_SNAPSHOT`、`USER_CANCELLED`、`NATIVE_ERROR`；密钥返回 `SECURE_STORAGE_ERROR` 等。
- 扩展：签名、目录、摘要、兼容性或初始化失败时拒绝，且保留旧版本。

## 契约模板

发布服务时，在 README 中写清：导入入口、服务名、类型、依赖版本、加载方式、权限与数据范围、成功结果、失败行为、取消语义、卸载清理、持久化与测试。可直接复制[开发示例](/guide/plugins/examples#服务契约模板)中的模板。

## 下一步

- [插件开发指南](/guide/plugins/development)
- [插件 API 契约](/guide/plugins/api)
- [AI 网关 API](/guide/capabilities/ai)
- [Android 原生 API](/guide/capabilities/native)
- [数据格式参考](/guide/reference/data-format)
