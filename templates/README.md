# 插件模板

| 模板 | 目录 | 产物 | 用途 |
|---|---|---|---|
| 基础模板 | `plugin-basic/` | `leaf-plugin-basic-0.1.0.zip` | 只使用笔记 + UI 基础能力，用来验证「构建 → 安装 → 启用 → 读写笔记」整条链路 |
| 界面模板 | `plugin-ui/` | `leaf-plugin-ui-kit-0.1.0.zip` | 面向 UI / 主题作者：多位置卡片、样式表资源、主题变量、可选全局强调色 |

两个模板都是**可直接构建成第三方插件 zip** 的独立项目，不是工作区包。构建产物已放在 `第三方插件/构建模板/`，可以先装到 App 里看效果。

## 快速开始

```sh
cd plugin-basic        # 或 plugin-ui
pnpm install
pnpm check
pnpm test
pnpm build             # release/*.zip
```

安装：App → 设置 → 第三方插件 → 从文件安装 → 启用。

完整说明见 [插件构建模板文档](../docs/plugin-templates.md)。

## 约定

- 入口只接收 `(ctx, config)`，必须是打包后的单文件 `index.js`。
- `plugin.json` 的 `id` 不能以 `leaf.` 开头，不能与已安装插件重复。
- 第三方插件共享 JS 环境；只安装可信插件。
- 停用/卸载时通过 `ctx.effect()` 或渲染函数返回的清理函数释放资源。
