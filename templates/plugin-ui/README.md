# Leaf Agent 界面 / 主题模板

这是一个**可以直接构建成第三方插件 zip** 的界面模板，面向想给 App 做 UI、主题或小组件的作者。它只做界面，不读写笔记、不调用网络或原生能力。

演示内容：

- 在 `home-top`、`sidebar-extra`、`settings-top` 三个便捷位置注册卡片。
- 用 `ctx.plugins.assetUrl(PLUGIN_ID, 'style.css')` 安装插件包内样式表。
- 用 CSS 变量 `--kit-accent` / `--kit-radius` 做局部主题。
- 可选的全局强调色覆盖（`--accent`），停用时恢复原值。
- 设置项：强调色、圆角、示例文案、是否覆盖全局主题色。

## 1. 构建

需要 Node.js 20+ 和 pnpm 10。

```sh
pnpm install
pnpm check       # TypeScript 类型检查
pnpm test        # 用假 ctx 验证三个位置都注册了
pnpm build       # 生成 release/ui-kit-0.1.0.zip
```

仓库里已构建好的模板包：`第三方插件/构建模板/leaf-plugin-ui-kit-0.1.0.zip`。

## 2. 安装与查看

1. App → 设置 → 第三方插件 → 从文件安装，选择 zip。
2. 手动启用「界面模板」。
3. 首页顶部、侧边栏底部、设置页顶部应出现三张卡片。
4. 插件齿轮里换颜色/圆角/文案，保存后立即重建界面。
5. 打开「覆盖全局强调色」，App 的按钮和选中态会使用新颜色；关掉或卸载会恢复。

## 3. 主题作者须知

- 宿主主题变量是 **RGB 三元组**，用法是 `rgb(var(--accent))`，不要写成十六进制。
- 常用变量：`--accent`、`--accent-foreground`、`--background`、`--card`、`--foreground`、`--muted`、`--muted-foreground`、`--border`。
- 公共样式类（`leaf-ui-card`、`leaf-ui-title`、`leaf-ui-text`、`leaf-ui-row`、`leaf-ui-button`、`leaf-ui-input`、`leaf-ui-select`）只在 `publicStyles: true` 时启用；本模板故意用 `publicStyles: false`，展示完全自定义 CSS。
- 覆盖 `:root` / `--accent` 会影响整个 App，默认关闭；务必在清理函数里恢复原值。
- `registerMount` 的 `target` 可以是位置名，也可以是任意 `HTMLElement`；位置名只是便利入口，不是白名单。
- 不要用固定 `z-index` 覆盖对话框或输入法；悬浮元素建议放在安全区内，并尊重 `env(safe-area-inset-*)`。
- 插件卸载时宿主会移除注册的挂载点；渲染函数返回的清理函数、`ctx.effect()` 负责监听器、样式表和全局变量。

## 4. 目录结构

```
plugin-ui/
├── plugin.json     # 清单与设置（assets 声明 style.css）
├── src/index.ts    # 入口：安装样式、可选全局色、三处挂载
├── style.css       # 打包进 zip 的样式表
├── build.mjs       # esbuild + zip
├── zip.mjs         # 零依赖 zip 写入
└── test/smoke.mjs
```

## 5. 相关文档

- [插件 API：UI 与主题](../../docs/plugin-api.md#ui-与主题)
- [插件构建模板说明](../../docs/plugin-templates.md)
- [开发指南](../../docs/plugin-development.md)
