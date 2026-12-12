# Leaf 助手（Agent）

把自然语言变成对 Leaf-Agent 的操作。插件通过 App 内置的 AI 网关（`ctx.aiGateway` / `ctx.ai`）运行一个多步执行循环，调用笔记存储（`ctx.storage`）和可选的屏幕服务（`ctx.screen`），并在删除、覆盖正文、屏幕点击前弹出确认。

## 安装

1. 先在「设置 → AI 网关」添加一个服务与模型，并启用网关。
2. 在「设置 → 第三方插件」安装 `leaf-plugin-agent-0.1.0.zip`，启用「AI 助手（Agent）」。
3. 打开插件设置，选择 AI 服务与默认模型。入口默认在侧边栏底部，也可以改到首页顶部或设置页顶部。
4. 打开助手，输入例如「找出上周的周报并总结」「记一下明天交周报」「把标题改成发布会记录」。

## 它能做什么

- 搜索、列出、读取、创建、修改、删除笔记。
- 列出和新建分类。
- 在屏幕服务可用且已授权时，读取当前屏幕并向一个可点击节点发送点击（仍会经过确认）。
- 在 Android + Shizuku 可用时，按需创建一块独立的虚拟屏，后台启动应用、读取界面（无障碍树 + 本机 OCR）、点击、滑动和发送导航按键。
- 多步任务：按「轮次」推进。模型先给出计划；每一轮里可以调用任意多个工具（`action` 单个，或 `actions` 批量），结果会回传给模型，直到给出最终答复或用完配置的轮次。
- 会话内保留最近 6 轮上下文；关闭面板后清空。

它不能访问文件系统、Shell、任意网络或剪贴板。使用哪个模型、哪个服务商由用户在 AI 网关里决定；为了完成任务，必要的笔记正文与屏幕节点文本会作为工具结果发送给这个服务商，不会发送到其它服务。

## 虚拟屏（独立后台屏幕）

`screen.virtual*` 使用一块与物理屏幕互不镜像的虚拟显示，适合“在后台打开另一个应用”的任务：

- `screen.virtualStart` / `virtualStop` / `virtualStatus`
- `screen.virtualApps` / `virtualLaunch`
- `screen.virtualHierarchy` / `virtualTap` / `virtualSwipe` / `virtualKey`

关键行为：

- 按需启动：助手在任务需要用到其它应用时直接调用 `screen.virtualStart`，不需要用户先手动启动，助手对话窗口里也不再显示虚拟屏面板。虚拟屏创建成功后，宿主会自动在用户当前屏幕上弹出一个小型悬浮窗（约 150dp 宽，可拖动，可「放大」）实时显示虚拟屏。
- 悬浮窗支持直接触摸：轻点映射为虚拟屏点击，拖动映射为滑动；「返回」定向发送 Back（不影响主屏），「关闭」只收起悬浮窗，「停止」停止虚拟屏并关闭悬浮窗。虚拟屏停止或 Shizuku 断开时悬浮窗会自动消失。
- 启动走 `ActivityTaskManager.startActivityAsUser` + `ActivityOptions.setLaunchDisplayId`，并带 `MULTIPLE_TASK`；系统仍把任务放回主屏时用 `am start --display` 兜底，启动后读取真实的根任务，只有目标应用确实在虚拟屏前台才报告成功。
- 按键只允许 `back` / `enter` / `delete` / `tab` / `escape`。Home、最近任务、电源键会作用于整台手机，已禁用。Back 通过隐藏的定向注入接口发给虚拟屏顶部任务的 uid，不会误伤主屏应用。
- Android 13 及更早版本没有“虚拟屏自己的焦点”：虚拟屏上的应用会成为系统最上层焦点屏，物理键盘/返回键可能被它接收。Android 14+ 会尝试 `OWN_FOCUS | STEAL_TOP_FOCUS_DISABLED`，让主屏保持独立焦点。触摸按坐标定向，不受影响。
- 微信等自绘应用默认不向无障碍树暴露控件。`virtualHierarchy` 会先读无障碍树；树为空或文字很少时，宿主会自动调用本机 OCR（Google ML Kit 中文 + 拉丁模型）识别当前画面，把可见文字行作为 `ocr-` 开头的可点击节点返回，助手可以直接点文字中心。若 OCR 也读不到，助手不会盲点，会如实报告。
- 在微信里也可以开启「我 → 设置 → 通用 → 无障碍」，让系统无障碍树直接可用；OCR 是不依赖应用配合的兜底。
- 虚拟屏画面只保存在本机用于悬浮窗预览，OCR 也在设备本地运行；但无障碍节点或 OCR 识别出的文字会作为工具结果发送给所选模型服务商。

## 安全边界

- 模型只能从固定工具表里选择，参数按类型与长度校验；模型不能指定任意路径或 URL。
- 删除、覆盖已有正文和屏幕点击默认需要用户点击「允许」。关闭「确认高风险操作」后仍只应在用户明确要求时执行。
- 工具结果与模型输出都用 `textContent` 渲染，不作为 HTML 执行。
- API 密钥由 AI 网关保存，插件只传 `providerId`，不会读取或显示密钥。
- 插件与主程序共享 JS 环境。只安装可信插件。

## 设置

| 键 | 类型 | 说明 |
| --- | --- | --- |
| `showPanel` | boolean | 关闭后只提供 `ctx.agent` 服务，不注册界面。 |
| `placement` | select | `home-top` / `sidebar-extra` / `settings-top` / `none`。 |
| `providerId` | select | 来自 AI 网关的服务 id。 |
| `model` | select | 依赖 `providerId` 的模型列表。 |
| `rounds` | number | 一次任务最多进行多少轮模型思考（1–30，默认 6）；每轮内工具调用次数不设上限，可用 `actions` 批量执行。旧配置里的 `maxSteps` 会作为回退值读取。 |
| `confirmWrites` | boolean | 是否确认删除、覆盖和点击。 |

## 插件服务

启用后，其他插件可以调用：

```ts
for await (const event of ctx.agent.run('找出周报并总结', {
  signal,
  history: [{ role: 'user', content: '之前的问题' }, { role: 'assistant', content: '之前的回答' }],
  confirm: async request => window.confirm(`${request.title}\n${request.detail}`),
})) {
  if (event.type === 'final') console.log(event.text)
  if (event.type === 'error') console.error(event.message)
}
```

`run` 返回 `thinking | plan | tool | final | error` 事件。没有提供 `confirm` 时，高风险工具会被拒绝，而不是静默执行。

## 开发

```bash
pnpm --filter @acme/leaf-agent build
pnpm --filter @acme/leaf-agent test
pnpm --filter @acme/leaf-agent build:plugin
```

`build:plugin` 生成单文件 `index.js`，与 `plugin.json` 一起压缩即可安装。第三方入口不依赖 React，只使用宿主提供的 DOM 容器。
