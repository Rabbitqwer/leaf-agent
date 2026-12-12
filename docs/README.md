# Leaf Agent 文档

| 文档 | 内容 |
|---|---|
| [插件开发指南](plugin-development.md) | 从零发布服务、消费者、打包第三方插件 |
| [插件 API 契约](plugin-api.md) | `ctx.ui`、`ctx.storage`、`ctx.plugins`、原生桥接的正式契约 |
| [插件构建模板](plugin-templates.md) | 基础模板 / 界面模板的构建、产物、安装验证与主题速查 |
| [开发示例](plugin-examples.md) | 跨包依赖、笔记面板、AI 流、第三方模板完整代码 |
| [AI 网关 API](ai-api.md) | 服务商协议、`ctx.aiGateway` / `ctx.ai`、动态设置与 Agent 模式 |
| [媒体识别 API](media-api.md) | `ctx.media.transcribe` / `ocr` |
| [扩展管理 API](extensions-api.md) | `ctx.extensions.install/update/uninstall` |
| [Android 原生 API](native-api.md) | Shizuku、屏幕、虚拟屏（含 OCR）与密钥存储 |

可构建的项目：

- [`templates/plugin-basic`](../templates/plugin-basic/README.md)：笔记 + UI 基础包。
- [`templates/plugin-ui`](../templates/plugin-ui/README.md)：UI / 主题包。
- [`templates/plugin-starter`](../templates/plugin-starter/README.md)：工作区 TypeScript 服务包（不是第三方 zip）。

已构建好的测试包在 [`第三方插件/构建模板`](../第三方插件/构建模板/README.md)。
