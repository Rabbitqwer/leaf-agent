# Leaf-Agent 介绍

Leaf-Agent 是一款**插件优先、本地优先**的 Android 笔记应用。正文使用所见即所得富文本编辑，笔记以 Markdown 文件保存在用户选择的工作区；界面、存储、AI 与原生能力都通过 [Cordis](https://cordis.js.org/) 插件提供。应用本身不要求账号，不内置遥测，也不会把笔记上传到 Leaf-Agent 的服务器。

源码、模板与文档都在 GitHub：[Rabbitqwer/leaf-agent](https://github.com/Rabbitqwer/leaf-agent)，项目以 [Apache License 2.0](https://github.com/Rabbitqwer/leaf-agent/blob/main/LICENSE) 开源。调试安装包在 [Releases](https://github.com/Rabbitqwer/leaf-agent/releases) 发布，开发与构建说明见[快速开始](/guide/start/getting-started)。

## 能做什么

| 能力 | 说明 |
| --- | --- |
| 富文本笔记 | 标题、列表、引用、待办、颜色、底色与对齐保存为 HTML；编辑区不会再写入 `**`、`##` 等标记。 |
| 手写 Markdown 兼容 | 旧笔记或手动输入的 Markdown 在预览中照常渲染，图片、待办、颜色与对齐可以混排。 |
| 媒体内嵌 | 拍照、相册图片、手绘 PNG 与录音以 data URL 内嵌正文，离线可用。 |
| 待办 | 段落级勾选框、完成动画与回车续写；预览中可直接勾选。 |
| 工作区 | 应用私有存储或 Android 系统文件夹（SAF）；分类即子文件夹，笔记为 `<标题>.md`。 |
| 插件系统 | 内置插件与第三方 zip / GitHub 插件共用 `ctx` 服务；安装后默认停用，启用才执行。 |
| AI 网关 | 统一管理 OpenAI、Anthropic、Gemini、Ollama、Azure 等服务；插件只选择服务与模型。 |
| 原生能力 | Shizuku 屏幕读取与点击、独立虚拟屏、本机 OCR、Keystore 密钥存储。 |
| 原生适配器 | 常见第三方插件（使用时长、日期提醒、通知统计、健康计步等）所需的 Capacitor 桥接已内置；插件本身可自由安装，数量不限。 |

## 技术架构

Leaf-Agent 是一个 pnpm workspace，核心包如下：

```text
packages/
├─ app/                 React 18 + Vite 6 + Capacitor 7 的宿主与界面
├─ core/                Cordis 内核、UI 挂载、插槽与生命周期
├─ plugin-storage/      笔记存储契约、内存后端与 SQLite 适配器
├─ plugin-ai-gateway/   ctx.aiGateway / ctx.ai
├─ plugin-media/        ctx.media 转写与 OCR
├─ plugin-extensions/   预打包扩展的签名、目录与生命周期
├─ plugin-native/       Shizuku、屏幕、虚拟屏与密钥
├─ plugin-agent/        Agent 助手（工具调用 + 虚拟屏）
├─ plugin-ai-router/    兼容旧插件的 ctx.ai 路由层
└─ docs-site/           本 Rspress 文档站
```

<figure>
  <img src="/images/architecture.svg" alt="Leaf-Agent 架构：React 宿主、Cordis 内核、工作区、AI 服务商与 Android 原生能力" />
  <figcaption>宿主通过 Cordis 服务使用存储、AI、媒体、扩展与原生能力；笔记数据留在工作区，模型请求只发往用户配置的服务商。</figcaption>
</figure>

| 层 | 版本 |
| --- | --- |
| Cordis | `4.0.0-rc.15` |
| React / React DOM | `18.3.1` |
| Vite | `6.3.x` |
| Capacitor | `7.4.x`（Android、Keyboard、Filesystem、Share） |
| TypeScript | 5.x（各包独立配置） |
| 应用版本 | `1.0.0`，`versionCode 1` |
| Android | `minSdk 24`（Android 7.0）、`compileSdk 35`、`targetSdk 35` |
| Shizuku 客户端 | `13.1.5`，需要 Shizuku 服务端 v13 或更新 |

## 插件优先意味着什么

- **能力来自插件**：存储、AI、媒体、扩展与原生桥接都是 Cordis 服务。宿主加载哪个提供者，决定 `ctx` 上有哪些能力。
- **同一入口**：内置插件与第三方插件都实现 `(ctx, config) => void`，用 `ctx.provide()` 注册服务，用 `ctx.effect()` 管理资源。
- **注册写在代码里**：界面通过 `ctx.ui.registerSlot()`（React 节点）或 `ctx.ui.registerMount()`（DOM）注册；设置页的「界面插槽」只读展示位置与占用数，不提供手动注册。
- **生命周期可回滚**：插件停用或卸载时，它在其作用域内注册的服务、监听器、计时器与挂载点会一并释放。

插件的完整运行时、打包与安装约束见[插件开发指南](/guide/plugins/development)与[插件 API 契约](/guide/plugins/api)。

## 数据与隐私

- **笔记留在本机**：工作区位于应用私有目录或用户选择的系统文件夹；不经过 Leaf-Agent 的服务器。
- **AI 请求由用户发起**：只有用户点击测试、或向助手发出指令时，才会把完成任务所需的文本作为工具结果发送给用户在 AI 网关中配置的服务商。API 密钥只保存在本机，`providers()` 从不返回密钥。
- **媒体默认不出端**：OCR 使用本机 ML Kit 模型，虚拟屏画面仅在本机预览；识别出的文字是否随工具结果发送，取决于调用方。
- **插件共享 JS 环境**：第三方插件可以访问工作区数据与网络，宿主不提供运行时沙箱。只安装可信来源的插件。
- **测试数据**：调试 APK 是 debug 签名，只用于本机测试，不应上传应用商店。

## 阅读路线

| 目标 | 从这里开始 |
| --- | --- |
| 安装应用并写第一条笔记 | [快速开始](/guide/start/getting-started) |
| 了解界面、编辑器与返回键行为 | [界面说明](/guide/start/interface) → [编辑器](/guide/start/editor) |
| 安装、启用或编写插件 | [插件管理](/guide/start/plugins) → [插件开发指南](/guide/plugins/development) |
| 查询 `ctx` 方法与类型 | [插件 API 契约](/guide/plugins/api) / [API 总览](/api/) |
| 接入模型服务 | [AI 网关](/guide/start/ai) → [AI 网关 API](/guide/capabilities/ai) |
| 使用 Shizuku、虚拟屏或密钥 | [原生能力](/guide/start/native) → [Android 原生 API](/guide/capabilities/native) |
| 排查问题 | [故障排查](/guide/reference/troubleshooting) |
