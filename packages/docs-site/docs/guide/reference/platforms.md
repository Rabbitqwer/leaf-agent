# 平台与版本

本页列出运行环境、构建工具、设备验证与随包交付的插件版本，便于复现与排障。

## 应用与运行时

| 项 | 值 |
| --- | --- |
| 源码仓库 | [github.com/Rabbitqwer/leaf-agent](https://github.com/Rabbitqwer/leaf-agent) |
| 应用版本 | `1.0.0`（`versionCode 1`） |
| 包名 | `com.leaf.agent` |
| 最低系统 | Android 7.0（API 24） |
| 编译 / 目标 SDK | 35 |
| WebView | Android System WebView；无独立浏览器依赖 |
| Cordis | `4.0.0-rc.15` |
| React / React DOM | `18.3.1` |
| Vite | `6.3.x` |
| Capacitor | `7.4.x`（Core、Android、Keyboard、Filesystem、Share） |
| Shizuku 客户端库 | `13.1.5`；服务端要求 v13+ |
| ML Kit | `play-services-mlkit-text-recognition 19.0.2` + `play-services-mlkit-text-recognition-chinese 16.0.2`（中文/拉丁；模型不内置） |

调试 APK 为 debug 签名，约 5.4 MB。文字识别模型需要在设置中下载（依赖 Google Play 服务与网络）；未下载时屏幕读取只使用无障碍层级。最低安装 Android 7.0；屏幕与虚拟屏功能需要 Shizuku 服务端 v13 或更新。

## 构建环境

| 工具 | 要求 |
| --- | --- |
| Node.js | 20.19+ 或 22.12+（文档站构建使用 24.x 验证） |
| pnpm | 10.0.0（`packageManager` 固定） |
| JDK | 21（Android Gradle 构建） |
| Android SDK | compileSdk 35 |
| Gradle | 随 `packages/app/android` 的 wrapper |

```sh
# Web 资源 + Capacitor 同步 + Android 调试包
cd packages/app
pnpm build
npx cap sync android
cd android && ./gradlew assembleDebug

# 仪器测试
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.leaf.agent.NativePluginsTest
```

Windows 上构建前设置 `JAVA_HOME` 指向 JDK 21。

## 设备验证矩阵

| 项目 | 设备 / 环境 | 结果 |
| --- | --- | --- |
| 编辑器、预览、系统返回、设置动画 | Redmi Note 12 Turbo（23049RAD8C），Android 13 / MIUI 14 | 通过 |
| 音频录制与播放 | 同上 | 通过（WebM/Opus，6 秒录音完整播放） |
| 系统返回逐级导航 | 同上 | 通过：功能/图片/侧边栏/设置/编辑器均不退出应用 |
| Shizuku 授权与物理屏操作 | 同上 | 通过 |
| 虚拟屏与 OCR | 同上 | 通过（微信层级为 0 时 OCR 识别 27 行） |
| 原生仪器测试 | Android 12L 模拟/设备 | `NativePluginsTest` 2 项通过 |
| Keystore 跨重启 / 备份恢复 | — | 未覆盖 |

## 随包插件（示例）

| 插件 | 版本 | 说明 |
| --- | --- | --- |
| 日历服务 | `0.3.0` | 今日卡片 + `ctx.calendar`；不联网。 |
| AI 便利工具 | `0.4.0` | 网关服务/模型下拉 + `ctx.aiTools`；不保存密钥。 |
| Leaf 助手（Agent） | `0.1.0` | 多步任务、笔记/屏幕/虚拟屏工具；依赖 AI 网关。 |
| 基础模板 | `0.1.0` | 最小第三方插件：安装 → 启用 → 写笔记。 |
| 界面模板 | `0.1.0` | 多位置挂载、样式表与主题变量。 |
| 应用使用时长（原生版） | `0.2.4` | `LeafAppTimeTrackerNative` |
| 日期提醒（系统版） | `0.2.2` | `LeafDateReminderNative` |
| 通知统计（原生版） | `0.2.2` | `LeafNotificationCounterNative` |
| 运动健康 | `0.2.7` | `LeafHealthNative`，本机计步 |

> 上表只是测试包与示例插件，不是可安装插件的全部。任何符合包格式的 zip 或公开 GitHub 目录都可以安装，插件数量不受限制。

## 权限一览

| 权限 | 用途 | 授予方式 |
| --- | --- | --- |
| 使用情况访问 | 应用使用时长 | 系统设置 → 特殊权限 |
| 通知使用权 | 通知统计 | 系统设置 → 通知使用权 |
| 日历读写、通知、精确闹钟 | 日期提醒 | 插件内或系统设置 |
| 身体活动 | 计步 | 插件内请求 |
| 悬浮窗 | 虚拟屏预览 | 虚拟屏首次打开时跳转 |
| 麦克风 / 相机 | 录音 / 拍照 | WebView 运行时请求 |
| Shizuku | 屏幕读取与点击 | Shizuku 管理器授权 |

所有权限都由用户手动授予；APK 不会自动授权。

## 文档站

| 项 | 值 |
| --- | --- |
| 框架 | Rspress `2.2.0` |
| 模板 | `basic-theme`（含 `theme/`） |
| 语言 | 中文（`lang: 'zh'`） |
| 开发端口 | `http://localhost:3000/` |
| 构建产物 | `doc_build/` |
| 主题色 | 浅色 `#2b8fbe`，深色 `#74c6f0`，首页背景为蓝色径向渐变 |

```sh
pnpm --filter @leaf-agent/docs-site dev
pnpm --filter @leaf-agent/docs-site build
```

## 兼容性说明

- Windows 与 macOS 均可构建 Web 资源；Android 构建需要本机 Android SDK。
- 明文 HTTP 在 Android WebView 中默认被阻止；局域网模型服务需要 HTTPS 反向代理。
- MIUI 对第三方应用屏蔽累计计步器；运动健康优先读取系统步数 Provider，其次步数计步器，最后用步伐检测实时累计。
- Shizuku 授权是应用级状态，重装应用后需要重新授权；设备重启后需先启动 Shizuku。
