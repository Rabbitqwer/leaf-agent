# 插件 API 契约

本文供服务提供者、消费者和宿主集成者查阅。第一次编写插件，请从[开发指南](/guide/plugins/development)的最小示例开始。下文的“必须”表示兼容实现需要满足的条件；“建议”表示不影响兼容性的实践。包导出某个接口，不表示默认 App 已加载它，更不表示设备已授予权限。

## 服务注册与生命周期

内置插件和第三方插件使用相同入口。社区作者可以自行命名、发布和组合服务，不需要修改 Core，也不需要登记为官方 API。建议采用项目前缀（例如 `acmeExport`）。要替换已有服务，宿主应在同一作用域选择一个兼容提供者；兼容性包括返回值、事件、失败和卸载行为，而不只是方法名相同。

| 调用方 | 入口 | 契约 |
|---|---|---|
| 宿主 | `createLeafCore()` | 从 `@leaf-agent/core` 导入，返回 `{ ctx, stop }`。`await stop()` 释放整个内核；重复停止不应重复清理。 |
| 宿主 | `loadPlugin(ctx, plugin, ...args)` | 直接返回 Cordis `ctx.use()` 的句柄。保留句柄以便 `await handle.dispose()`。`await handle` 不等同于确认插件在线；缺少必需依赖时，消费者可以仍在等待。 |
| 提供者 | `ctx.provide(name, service)` | 注册运行时服务。TypeScript 的 `declare module 'cordis'` 只声明类型，不会创建服务实例。 |
| 消费者 | `plugin.inject = ['服务名']` | 声明必需的服务。需要消费者立即工作时，宿主应先加载提供者。 |
| 资源所有者 | `ctx.effect(setup)` | 在当前插件作用域创建资源；`setup` 返回清理函数。监听器、连接和计时器应由创建它们的一方释放。 |

## UI 与主题

`@leaf-agent/core` 导出 `CordisProvider`、`useCordis`、`mountLeaf`、`Slot`、`DomSlot` 和 `SIDEBAR_BOTTOM`。`mountLeaf(ctx, container, content)` 创建带 Provider 的 React root，返回清理函数；`useCordis()` 在 Provider 外调用会抛错。

UI 有两条注册通道：

- `registerSlot(name, content)` 接收 React 节点，适合工作区 UI 插件。
- `registerMount(target, render, options?)` 接收 DOM 渲染函数，适合第三方 zip 插件。`target` 可以是宿主声明的位置名，也可以是任意 `HTMLElement`；宿主不限制注册位置。渲染函数拿到一个新容器，返回清理函数。

| `ctx.ui` 方法 | 返回值 | 行为 |
|---|---|---|
| `registerSlot(name, content)` | `() => void` | 注册一个 React 节点；可提前取消。插件卸载时自动移除自己的条目。 |
| `getSlot(name)` | `readonly SlotEntry[]` | 返回包含 `id: number` 和 `content: ReactNode` 的条目；无条目时返回稳定的空数组。 |
| `registerMount(target, render, options?)` | `() => void` | 注册 DOM 界面。`target` 是位置名或 `HTMLElement`；`render(container)` 可返回清理函数。插件卸载时自动移除。 |
| `getMounts(name)` | `readonly UIMountEntry[]` | 返回该位置的 DOM 条目；无条目时返回稳定的空数组。 |
| `placements` | `readonly UIPlacement[]` | 宿主声明的便捷位置快照；不是白名单。 |
| `registerPlacement(placement)` | `() => void` | **宿主专用**：声明一个位置。第三方插件应只读 `placements`。 |
| `subscribe(listener)` | `() => void` | 监听整个注册表。回调无参数；收到通知后重新读取所需插槽。 |

App 提供以下便捷位置，便于插件把界面放到稳定、无需自己定位的位置：

| 位置 | `name` | 说明 |
|---|---|---|
| 首页顶部 | `home-top` | 标题栏与笔记列表之间。 |
| 功能卡片页 | `plugin-cards` | 首页与图片页之间的独立“功能”页，用来放大卡片。只有至少一个插件注册了卡片时该页和底部导航入口才出现；没有卡片时整页不渲染。 |
| 侧边栏底部 | `sidebar-extra` | 侧边栏工作区卡片上方。 |
| 设置页顶部 | `settings-top` | 设置菜单上方。 |
| 插件设置 | `plugin-settings:<插件 id>` | 在「设置 → 第三方插件 / 内置插件」里点击插件右侧齿轮打开的设置对话框中渲染。`<插件 id>` 写成插件自己的 manifest id，例如 `plugin-settings:com.acme.my-plugin`；宿主每次都渲染同名 `DomSlot`，插件只需注册挂载。 |

这些位置只是便利入口：把未声明的字符串传给 `registerMount` 不会报错，但只有宿主实际渲染同名 `DomSlot` 时才会出现；插件也可以直接传一个 `HTMLElement`，或用 `ctx.effect` 自行管理任意 DOM。App 的「设置 → 界面插槽」会只读列出上述位置、用途和当前占用数，注册仍完全写在插件代码里。

`plugin-cards` 适合内容较多的“今日概览”类卡片；卡片高度由宿主限制，内容超出时请用内部滚动或折叠。普通设置项继续用 `plugin.json` 的 `settings` 声明；需要自定义界面（权限按钮、列表、开关组）时注册 `plugin-settings:<插件 id>`，它只在该插件的设置对话框里渲染。点击插件主区域打开的「简介」对话框显示 `plugin.json` 的 `description`（作者简介）和宿主自动检测的权限范围——检测依据是入口与文本资源中出现的能力关键词，属于提示，不是安全边界。

`options.publicStyles: true` 会给挂载外层加上 `leaf-ui-public` 类，启用宿主提供的公共样式。可在内容中使用 `.leaf-ui-card`、`.leaf-ui-title`、`.leaf-ui-text`、`.leaf-ui-row`、`.leaf-ui-button`、`.leaf-ui-input`、`.leaf-ui-select` 等类；`leaf-ui-public` 作用域内的原生 `<select>` 也会获得统一的圆角、主题色箭头、悬停与聚焦样式；不使用公共样式时，插件完全自己控制 CSS。

```js
export default function (ctx) {
  // 便捷位置 + 可选公共样式
  ctx.ui.registerMount('home-top', container => {
    container.classList.add('leaf-ui-card')
    const title = document.createElement('strong')
    title.className = 'leaf-ui-title'
    title.textContent = '来自插件'
    container.append(title)
    return () => { /* 清理监听器、计时器等 */ }
  }, { publicStyles: true })

  // 任意位置：插件自己选目标元素，宿主负责挂载/清理
  const target = document.createElement('div')
  target.style.cssText = 'position:fixed;left:12px;bottom:96px;z-index:20'
  document.body.append(target)
  ctx.effect(() => () => target.remove())
  ctx.ui.registerMount(target, container => {
    container.textContent = '任意位置'
  })
}
```

注册插槽内容不会创建挂载点。默认 App 渲染 `SIDEBAR_BOTTOM` 以及上述 DOM 位置。主题插件通过 effect 安装和移除样式表，没有独立的主题服务。

### 样式表与主题变量

`plugin.json` 的 `assets` 可以声明包内资源，`style.css` 会被宿主作为资源保存；插件需要自己用 `ctx.plugins.assetUrl(id, 'style.css')` 取得 `blob:` URL，并在 `ctx.effect()` 里插入 `<link>`，卸载时移除。`assetUrl` 只返回包内文件，路径越界或文件不存在时返回 `undefined`。

宿主主题变量都是 **RGB 三元组**，用法是 `rgb(var(--accent))`：

| 变量 | 用途 |
|---|---|
| `--accent` / `--accent-foreground` | 强调色与强调色上的文字 |
| `--background` / `--card` | 页面与卡片背景 |
| `--foreground` / `--muted-foreground` | 正文与次要文字 |
| `--muted` / `--border` | 弱背景与边框 |

主题插件可以覆盖 `:root` 上的变量，但这会影响整个 App；必须在清理函数里恢复原值，默认不要开启。更稳妥的做法是在自己的容器上设置局部变量（如 `--kit-accent`），只作用于插件界面。完整示例见[插件构建模板](/guide/plugins/templates)。

## 笔记存储：`ctx.storage`

**依赖：** 消费插件声明 `inject = ['storage']`。从 `@leaf-agent/plugin-storage` 导入 `Note`、`NewNote`、`NoteUpdate` 和 `StorageService` 类型。第三方 zip 入口不能可靠地声明 `inject`，应使用 `ctx.get('storage')` 或 `ctx.reflect.get('storage')` 惰性取值；直接访问 `ctx.storage` 在 Cordis 4 会抛出 `cannot get property "storage" without inject`。`Note` 的 `id`、`title`、`content`、`createdAt`、`updatedAt` 都是只读字符串；默认生成 ISO 时间。新建必须提供标题和正文，更新可仅提供其中一项。

| 方法 | 返回值 | 成功与未找到的区别 |
|---|---|---|
| `getNotes()` | `Promise<readonly Note[]>` | 全量只读快照，无记录时为空数组。 |
| `getNote(id)` | `Promise<Note \| undefined>` | 未找到返回 `undefined`。 |
| `createNote({ title, content })` | `Promise<Note>` | 返回新记录；ID 冲突时报错，不覆盖原记录。 |
| `updateNote(id, update)` | `Promise<Note \| undefined>` | 返回更新后的记录；未找到返回 `undefined`。 |
| `deleteNote(id)` | `Promise<boolean>` | 删除成功返回 `true`；未找到返回 `false`，不发通知。 |

成功写入后发出 `notes:updated`，参数为全量只读快照。推荐使用包导出的 `observeNotes(ctx, listener)`：它先订阅再读取初值，迟到的初读不会覆盖较新的事件。返回的 `ready` 表示初读完成，失败时拒绝并清理监听；`dispose()` 可提前停止观察。

**后端选择：** 默认 App 不加载本包的默认后端；工作区插件把笔记保存为 `<标题>.md` 文件，分类是子文件夹，元数据与历史版本在 `.leaf/` 内。包内的 `storagePlugin` 仍提供内存后端。`sqliteStoragePlugin(ctx, { database, createId?, now? })` 使用宿主打开的数据库；连接的关闭也由宿主负责。适配器实现 `execute(sql)`、`query(sql, values?)`、`run(sql, values?)`，不得为 `execute` 或 `run` 隐式嵌套事务。提交后才能通知；失败不得回退到内存并报告成功。文件数据库已做包级关库重开验证，Android 驱动未验收。

## 插件管理：`ctx.plugins`

App 打开工作区后，`pluginHostPlugin` 作为普通 Cordis 插件提供 `ctx.plugins`。内置插件随应用提供，其中屏幕桥和密钥存储可以由用户单独启用或关闭；第三方插件可以从 GitHub 仓库直接读取源码文件，或从本机 zip 包安装，安装后默认停用，只有用户启用才执行。宿主停止时会停用该会话内启动的全部内置运行时插件和第三方插件。包格式与安装步骤见[开发指南第 6 节](/guide/plugins/development#6-打包并安装第三方插件)。

| 方法或属性 | 行为 |
|---|---|
| `snapshot(): PluginSnapshot` | 返回 `{ revision, builtins, installed }`。`builtins` 包含全部内置插件及其实时状态；`installed` 按安装时间倒序。没有变化时返回同一对象。 |
| `subscribe(listener): () => void` | 订阅安装、启用、停用、卸载、设置保存和启动失败。回调无参数，收到通知后重新读取 `snapshot()`。 |
| `installFromUrl(url): Promise<InstalledPluginInfo>` | 安装 GitHub 仓库、插件目录或 `.zip` 包；同一 `id` 同样覆盖更新。GitHub 地址会解析出 `owner` / 仓库 / 分支 / 目录，直接读取 `plugin.json`、`main`、`style.css` 和清单 `assets` 中列出的文件；仓库地址默认尝试 `main`、`master`。`.zip` 直链（包括 `releases/download`、`archive`）仍按包下载。仅支持 HTTPS；非 GitHub 地址必须以 `.zip` 结尾。 |
| `installFromFile(file): Promise<InstalledPluginInfo>` | 读取用户选择的 `.zip` 文件。扩展名不符、超过 1.5 MB 或清单无效时拒绝；`id` 已存在时覆盖更新（保留启用状态与兼容的设置，失败回滚）。 |
| `enable(id)` / `disable(id)` / `uninstall(id)` | 分别创建 Fiber、dispose Fiber 并删除本机记录。`enable` 失败时保持停用，并把原因写入 `snapshot()` 的 `error`；`uninstall` 同时删除保存的插件包。 |
| `updateSettings(id, values)` | 校验并保存第三方插件的设置值；插件正在运行时先停用再按新设置重启。重启失败时插件变为停用。 |
| `enableBuiltin(id)` / `disableBuiltin(id)` | 启动或关闭支持运行时控制的内置插件（目前为 `leaf.native.shizuku`、`leaf.native.screen` 与 `leaf.native.secrets`）。其他内置插件由应用外壳加载，调用会报错。 |
| `updateBuiltinSettings(id, values)` | 校验并保存内置插件设置。主题设置立即生效；运行时插件正在运行时按新设置重启。 |
| `assetUrl(id, path): Promise<string \| undefined>` | 返回插件包内非入口文件的 `blob:` URL，路径相对包根目录；文件不存在或路径越界时返回 `undefined`。卸载或宿主停止时回收。 |
| `persistent` | 本机是否能持久化安装记录与设置。为 `false` 时只在该会话有效。 |

`snapshot()` 的条目形状：

- `builtins`：`PluginManifest` 加上 `status`（`active` / `on-demand` / `available` / `config`）、`locked`（是否属于应用外壳、不能关闭）、`runtime?`（`gateway` / `shizuku` / `screen` / `secrets`）、`settings?`，以及实时状态 `enabled`、`active`、`error?` 和当前 `values`。
- `installed`：`manifest`（含 `main` 与 `settings` 字段定义）、`source`（`github` / `file`）、`sourceUrl?`、`installedAt`、`enabled`（用户意图）、`active`（Fiber 已加载）、`error?` 和当前 `settings` 值。

插件清单字段为 `id`、`name`、`version`、`category`、`description`、`main`、`settings`，可选 `assets`、`author`、`homepage`。`id` 必须匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`，第三方 `id` 不能使用 `leaf.` 保留前缀。`main` 默认 `index.js`，必须是包内的 `.js` / `.mjs` 文件。`assets` 是相对清单的资源路径数组（最多 64 项），GitHub 安装时会被逐个读取；`style.css` 无论是否列出都会尝试获取。`settings` 最多 24 项，每项包含 `key`、`label`、`type`（`text` / `number` / `boolean` / `select`）、`default`，可选 `description`、`placeholder`，数字支持 `min` / `max` / `step`，下拉支持 `options: { label, value }[]`，或使用 `source: "ai-providers"` / `source: "ai-models"`（模型项需 `dependsOn` 指向同表单的服务项）引用 AI 网关的动态列表；动态下拉不校验静态 `options`，具体见 [AI 网关 API](/guide/capabilities/ai#第三方插件设置)。`category` 接受 `界面`、`存储`、`工作区`、`AI`、`媒体`、`原生`、`扩展`、`工具`、`其他`；无法识别时归入 `其他`。

安装时宿主会动态导入一次以校验导出，启用时复用该模块实例；停用后丢弃模块缓存，再次启用会重新求值。插件导出可以是 `default`、`plugin`、`apply`，也可以是唯一的函数导出。入口模块必须已打包为单文件，相对导入和裸包导入不会由宿主解析。清单声明了设置项时，宿主把规范化后的设置对象作为第二个参数传入；否则传入 `undefined`。

第三方插件与主程序共享 JS 环境，可访问工作区数据、网络和原生桥接能力。`enabled`、安装来源和内置/第三方分类不是权限边界，也不提供运行时隔离。宿主不会把安装记录、插件代码或设置上传到外部服务；从 GitHub 安装时只会请求用户给出的仓库或文件地址，不会附带本地数据。

第三方入口的模块边界：宿主只执行入口文件，不解析相对导入、裸包导入或动态导入。`@leaf-agent/core`、`cordis`、React 等只能做 `import type`；运行时能力从传入的 `ctx` 获取。清单设置值已经过规范化，但仍应把 `select` 当作字符串、`number` 当作数字处理，并在入口统一收敛为自己的选项类型。`inject` 只用于硬依赖；允许后到的服务应在调用时惰性读取并给出可读错误。`ctx.provide()` 的服务名没有命名空间隔离，建议使用项目前缀（如 `acmeCalendar`），避免与宿主或其它插件冲突。

## 按需加载的服务

| 服务及详细契约 | 消费入口 | 前提与失败行为 |
|---|---|---|
| [AI 网关](/guide/capabilities/ai) | `ctx.aiGateway.stream({ providerId, model, messages, signal? }): AsyncIterable<string>`，兼容 `ctx.ai.stream({ messages, model, route, signal? })` | 宿主配置服务商、协议与密钥。插件选择网关中的服务与模型，按顺序追加增量文本；`ctx.ai` 的 `route` 是服务 id，失败不会自动切换服务。 |
| [媒体识别](/guide/capabilities/media) | `ctx.media.transcribe(audioRef, options?)`、`ctx.media.ocr(imageRef, options?)` 均返回 `Promise<string>` | 使用宿主为所选文件签发的 `{ id }`，支持 `signal`。HTTP 上传须按文件和目标授权；本地引擎不可用不是上传许可。 |
| [扩展管理](/guide/capabilities/extensions) | `ctx.extensions.install(bundleRef)`、`update(id, bundleRef)`、`uninstall(id)` 均返回 `Promise<void>` | 宿主解析用户选择的引用，校验签名、摘要和目录匹配后加载预打包组件。候选激活失败时保留旧版本；不会执行传入的 JS 字节。 |

这三类服务有包级测试。模拟模型响应不代表已连通真实模型；媒体包测试不代表 Android 引擎可用；扩展安装测试不代表支持任意远程脚本。

## Android 原生桥接

`@leaf-agent/plugin-native` 导出三个 Cordis 插件函数，不直接导出 Capacitor 桥接对象。宿主调用 `loadPlugin(ctx, shizukuPlugin)`、`loadPlugin(ctx, screenPlugin)` 或 `loadPlugin(ctx, secretsPlugin, { owner })` 后才能使用对应服务。默认 App 不加载这些插件，可在「设置 → 内置插件」中按需启用。平台条件和错误码见 [Android 原生 API](/guide/capabilities/native)。

| 加载后的调用 | 返回值与限制 |
|---|---|
| `ctx.shizuku.permission()`、`ctx.shizuku.requestPermission()` | Promise 解析为 `unavailable`、`denied` 或 `granted` 字符串。授权为应用级状态，与其他原生插件共享。 |
| `ctx.screen.permission()`、`ctx.screen.requestPermission()` | Promise 解析为 `unavailable`、`denied` 或 `granted` 字符串。查询不代替用户授权。 |
| `ctx.screen.snapshot()` | `Promise<{ id: string; xml: string }>`；读取需授权，屏幕数据不默认出端。 |
| `ctx.screen.tap({ snapshotId, x, y, targetId? })` | `Promise<void>`；需确认目标并复验快照。拒绝、撤权或快照过期时停止，不重试旧坐标。 |
| `ctx.secrets.has(alias)`、`ctx.secrets.remove(alias)` | 均返回 `Promise<boolean>`。`owner` 在加载时固定，是命名空间，不是身份认证。 |
| `ctx.secrets.set(alias, value)` | `Promise<void>`；Keystore 或写入失败时拒绝，不降级明文。WebView 没有读取明文的公共方法。 |

插件共享 JS 环境。签名、用户选择和未来的市场审核都不提供运行时隔离。新增原生代码需要在 APK 中集成；注册 JS 服务不会安装原生代码或授予权限。JS 与 Native 两端必须处理桥接异常。Android 设备行为需单独验收，不能用 TypeScript 编译或模拟测试代替。

## 契约变更

变更官方公共契约时，先记录调用者、签名、权限、失败及清理行为，再提交实现与消费者测试；不兼容变更还须说明迁移方法。独立社区服务由作者在自己的包内维护同类说明，无需修改本文。
