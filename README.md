<div align="center">
  <img src="packages/docs-site/docs/public/leaf-agent-icon.svg" width="96" height="96" alt="Leaf-Agent" />
  <h1>Leaf-Agent</h1>
  <p>插件优先、本地优先的 Android 富文本笔记应用</p>
  <p>
    <a href="https://github.com/Rabbitqwer/leaf-agent/releases/latest">下载调试包</a> ·
    <a href="packages/docs-site/docs/guide/start/introduction.md">使用文档</a> ·
    <a href="packages/docs-site/docs/guide/plugins/development.md">插件开发</a>
  </p>
</div>

Leaf-Agent 是运行在 Android 上的插件化笔记应用。正文使用所见即所得富文本编辑，笔记以 Markdown 文件保存在用户选择的工作区；界面、存储、AI 与原生能力都通过 [Cordis](https://cordis.js.org/) 插件提供。应用不要求账号，不内置遥测，也不会把笔记上传到任何 Leaf-Agent 服务器。

<table>
  <tr>
    <td><img src="packages/docs-site/docs/public/images/screen-notes.png" width="260" alt="笔记列表" /></td>
    <td><img src="packages/docs-site/docs/public/images/screen-editor.png" width="260" alt="编辑器" /></td>
  </tr>
  <tr>
    <td align="center">笔记列表：分类、搜索与卡片网格</td>
    <td align="center">编辑器：待办、引用、高亮与内嵌图片</td>
  </tr>
</table>

## 特性

- **插件优先**：内置与第三方插件使用同一套 `(ctx, config)` 入口，通过 `ctx.provide`、`ctx.ui.registerSlot` / `registerMount` 注册服务与界面；停用即释放。
- **富文本正文**：标题、列表、引用、待办、颜色、底色与对齐保存为 HTML 子集；预览同时兼容手写 Markdown。
- **本地优先**：工作区可放在应用存储或用户选择的设备文件夹；图片、语音内嵌在笔记中，离线可用。
- **待办与媒体**：清单直接勾选；录音最长 5 分钟（WebM/Opus），图片自动缩放到最长边 1400px 并以 JPEG 内嵌。
- **可安装插件包**：支持本机 zip 与公开 GitHub 目录安装，包格式校验后才启用；插件数量不限。
- **AI 网关**：统一管理 OpenAI、Anthropic、Gemini、Ollama、Azure 等服务商与模型，插件只选择服务，不各自保存地址。
- **原生能力**：通过 Shizuku（v13+）读取屏幕、点击与虚拟屏；本机 ML Kit OCR 兜底；密钥由 Android Keystore 保存。
- **可导出**：单条笔记可导出为 PNG 长图、PDF 或 Markdown。

## 架构

Cordis 微内核 + React 宿主，全部业务能力以插件形式挂载：

```
packages/
├── app/               React 18 + Vite 6 + Capacitor 7 的宿主与界面
├── core/              Cordis 内核、UI 插槽、挂载点与生命周期
├── plugin-storage/    笔记存储契约、目录后端与 SQLite 适配器
├── plugin-ai-gateway/ ctx.aiGateway / ctx.ai
├── plugin-media/      ctx.media 图片 OCR 与录音转写
├── plugin-extensions/ 第三方包签名、目录与插件打包
├── plugin-native/     Shizuku、屏幕、虚拟屏与 Android Keystore
├── plugin-agent/      助手（工具调用与虚拟屏流程）
├── plugin-ai-router/  兼容旧接口的 ctx.ai 路由层
└── docs-site/         Rspress 文档站
```

应用提供 `home-top`、`plugin-cards`、`sidebar-extra`、`settings-top`、`plugin-settings:<id>` 等便捷挂载位置；这些位置只是便利入口，插件也可以把任意 `HTMLElement` 作为目标。

## 开发

要求：Node.js 20.19+ 或 22.12+、pnpm 10、JDK 21（仅构建 Android 时需要）、Android SDK compileSdk 35。

```sh
git clone https://github.com/Rabbitqwer/leaf-agent.git
cd leaf-agent

pnpm install        # 安装全部 workspace 依赖
pnpm dev            # 启动 App 的 Vite 开发服务器
pnpm test           # 构建非 app 包并运行各包测试
```

文档站：

```sh
pnpm --filter @leaf-agent/docs-site dev     # http://localhost:3000/
pnpm --filter @leaf-agent/docs-site build   # 输出 packages/docs-site/doc_build/
```

## 构建 Android 调试包

```sh
cd packages/app
pnpm build
npx cap sync android
cd android && ./gradlew assembleDebug
```

产物位于 `packages/app/android/app/build/outputs/apk/debug/app-debug.apk`。Windows 上需把 `JAVA_HOME` 指向 JDK 21。最低支持 Android 7.0（API 24）。

## 插件开发

- 第三方插件包：`plugin.json` + 已打包为单文件的入口（默认 `index.js`），zip 不超过 1.5 MB。
- 服务与界面契约：[插件 API](packages/docs-site/docs/guide/plugins/api.md)
- 从零开始：[插件开发指南](packages/docs-site/docs/guide/plugins/development.md)
- 可复制模板：`templates/plugin-basic`（笔记 + UI）与 `templates/plugin-ui`（主题 / 挂载 / 样式表）

## 隐私与权限

- 笔记、媒体与插件包只保存在本机工作区；应用没有账号体系，也不含遥测。
- AI 请求只发送到用户自行配置的服务商；密钥保存在本机，不经过 Leaf-Agent 服务器。
- 屏幕读取、通知统计、日历、计步等系统权限都由用户在系统设置或插件界面中手动授予，APK 不会自动授权。
- 第三方插件与主程序共享 JS 环境，请只安装可信来源的插件。

## 许可

Leaf-Agent 以 [Apache License 2.0](LICENSE) 发布。第三方组件与许可声明见 [licenses/THIRD_PARTY_NOTICES.md](licenses/THIRD_PARTY_NOTICES.md)。
