# 快速开始

本页带你完成三件事：在 Android 手机上安装 Leaf-Agent、建立第一个工作区并写一条笔记；如果你要改代码或写插件，最后是仓库的开发环境。

## 1. 安装应用

调试 APK 从 GitHub Releases 下载：[最新版本](https://github.com/Rabbitqwer/leaf-agent/releases/latest)，约 5.4 MB。文字识别模型不随安装包提供，需要时可在设置中下载；没有模型时，屏幕读取只使用无障碍层级。

1. 在手机的浏览器中打开 Releases 页面，下载 `.apk`；也可以先下载到电脑再传到手机。
2. 点开 APK，允许「安装未知来源应用」。
3. 装过 1.9.x 的设备：1.0.0 的 versionCode 比旧版低，系统不允许降级覆盖，需要先备份或导出笔记，再卸载旧版安装。全新安装不受影响。
4. 若提示**签名冲突**，不要直接卸载旧版；先导出或备份笔记，再决定是否卸载。卸载应用会清空应用私有数据。

> 最低支持 Android 7.0（API 24）。屏幕读取与虚拟屏需要 Shizuku 服务端 v13 或更新，客户端库为 13.1.5。

## 2. 建立工作区

首次启动会进入引导页，选择存储方式：

| 方式 | 位置 | 适用 |
| --- | --- | --- |
| 应用存储 | 应用私有目录 | 最简单，其他应用看不到；卸载应用会删除。 |
| 设备存储 | Android 系统文件夹（SAF） | 笔记是普通 `.md` 文件，可用文件管理器或同步工具处理。 |

设备存储会打开系统文件夹选择器：选择一个可写目录 →「使用此文件夹」→ 允许访问。应用会在其中创建以工作区命名的子文件夹。系统会记住授权；授权被撤销时会提示重新选择。

侧边栏底部的工作区卡片显示名称与「N 个文件 · M 个分类」，点击可以新建或切换工作区。

## 3. 写第一条笔记

1. 在「笔记」页点右下角 **+**。
2. 输入标题与正文。编辑状态下底栏出现编辑工具：语音、图片、绘画、待办、文字。
3. 选中一段文字，底栏会直接切换为文字设置（粗体、斜体、删除线、行内代码、标题、列表、引用、颜色、底色、对齐）。
4. 点右上角「预览」查看渲染结果；手写的 Markdown 也会一并渲染。
5. 返回键会先关闭弹层或面板，再逐级返回；只有回到笔记首页才退出应用。

笔记自动保存为 Markdown 文件。详细编辑行为见[编辑器](/guide/start/editor)。

## 4. 安装插件（可选）

1. 打开侧边栏 → 底部齿轮进入「设置」→「第三方插件」。
2. 「从文件安装」选择 zip；或粘贴 GitHub 仓库/目录链接。
3. 安装后插件默认**停用**，在列表中手动打开开关。
4. 点插件主区域查看简介与权限提示；点齿轮编辑设置。

测试包附带三个示例插件：日历（`leaf-plugin-calendar-0.3.0.zip`）、AI 便利工具（`leaf-plugin-ai-tools-0.4.0.zip`）与 Leaf 助手（`leaf-plugin-agent-0.1.0.zip`）。它们只用于演示，不是插件数量上限；任何符合包格式的插件都可以安装。AI 相关插件依赖已启用的 AI 网关，配置方法见[AI 网关](/guide/start/ai)。

## 5. 开发环境

仓库要求：

| 工具 | 版本 |
| --- | --- |
| Node.js | 20.19+ 或 22.12+（本机验证使用 24.x） |
| pnpm | 10.0.0（`packageManager` 字段固定） |
| JDK | 21（仅构建 Android 时需要） |
| Android SDK | compileSdk 35 |

```sh
git clone https://github.com/Rabbitqwer/leaf-agent.git
cd leaf-agent

pnpm install            # 安装全部 workspace 依赖
pnpm dev                # 启动 App 的 Vite 开发服务器
pnpm build              # 构建所有包（含 rspress 文档站）
pnpm test               # 先构建非 app 包，再运行各包测试
```

源码与模板都在 GitHub；仓库不包含构建产物、测试 APK 与本机配置。

构建 Android 调试包：

```sh
cd packages/app
pnpm build
npx cap sync android
cd android && ./gradlew assembleDebug
```

产物在 `packages/app/android/app/build/outputs/apk/debug/app-debug.apk`。Windows 上需把 `JAVA_HOME` 指向 JDK 21。

文档站单独运行：

```sh
pnpm --filter @leaf-agent/docs-site dev     # http://localhost:3000/
pnpm --filter @leaf-agent/docs-site build   # 输出 doc_build/
```

下一步：

- [工作区与文件](/guide/start/workspace)
- [界面说明](/guide/start/interface)
- [编辑器](/guide/start/editor)
- [插件开发指南](/guide/plugins/development)
