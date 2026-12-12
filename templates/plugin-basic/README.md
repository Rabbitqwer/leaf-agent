# Leaf Agent 第三方插件基础模板

这是一个**可以直接构建成第三方插件 zip** 的最小项目，只使用 App 的基础能力：

- `ctx.ui.registerMount('home-top', …)`：在首页顶部显示一张卡片。
- `ctx.get('storage')` 取得笔记服务，调用 `getNotes()` / `createNote()`：读取笔记数量、创建一条快速笔记。
- `plugin.json` 设置：卡片标题、是否显示新建按钮、新建到哪个分类。

不依赖 React、cordis 运行时、网络或原生桥接。

## 1. 构建

需要 Node.js 20+ 和 pnpm 10。

```sh
pnpm install
pnpm check       # TypeScript 类型检查
pnpm test        # 用假 ctx 验证入口注册
pnpm build       # 生成 release/basic-0.1.0.zip
```

> 模板放在 Leaf 仓库内时，pnpm 可能识别到上层 workspace 而不安装本目录依赖。把模板复制到独立目录，或在仓库外解压后再执行上面的命令。

`pnpm build` 做三件事：

1. esbuild 把 `src/index.ts` 打包成 `dist/index.js`（单文件、无 import/require）。
2. 校验产物里不残留 `import` / `require`。
3. 把 `plugin.json`、`index.js`（以及可选的 `style.css`）压成 zip。

也可以直接拿仓库里已构建好的模板包测试：`第三方插件/构建模板/leaf-plugin-basic-0.1.0.zip`。

## 2. 安装到 App

1. App → 设置 → 第三方插件 → 从文件安装，选择生成的 zip。
2. 安装后默认停用，手动启用。
3. 回到首页顶部，应看到「基础模板」卡片和笔记数量；点「新建快速笔记」会创建一条笔记。
4. 在插件齿轮里改标题、关闭按钮、设置分类，保存后立即生效。

## 3. 改成自己的插件

| 要改的内容 | 位置 |
|---|---|
| 插件 id、名称、版本、分类 | `plugin.json` |
| 设置项定义 | `plugin.json` 的 `settings` |
| 界面与行为 | `src/index.ts` |
| 样式 | 使用 `publicStyles: true` 的公共类，或新增 `style.css` 并在入口里用 `ctx.plugins.assetUrl()` 注入 |

注意：

- `plugin.json` 的 `id` 不能以 `leaf.` 开头，安装后不能与已有插件重复。
- 第三方入口只接收 `(ctx, config)`；相对导入、裸包导入、React 都不会被宿主解析，必须先打包。
- Cordis 4 里直接读未 inject 的服务属性（如 `ctx.storage`）会抛 `cannot get property "storage" without inject`。第三方入口用 `ctx.get('storage')` 或 `ctx.reflect.get('storage')` 惰性取服务。
- 插件与主程序共享 JS 环境，能读写工作区数据和网络；只安装你信任的插件。
- 所有监听器、计时器和 DOM 都在返回的清理函数或 `ctx.effect()` 中释放；停用/卸载时宿主会调用它们。
- 高风险操作（删除、覆盖、屏幕点击）应由插件自己确认，不要静默执行。

## 4. 目录结构

```
plugin-basic/
├── plugin.json     # 安装清单与设置
├── src/index.ts    # 插件入口（TypeScript）
├── build.mjs       # esbuild + zip 构建脚本
├── zip.mjs         # 零依赖 zip 写入
├── test/smoke.mjs  # 入口冒烟测试
└── release/        # 构建产物（git 忽略）
```

## 5. 相关文档

- [插件开发指南](../../docs/plugin-development.md)
- [插件 API 契约](../../docs/plugin-api.md)
- [插件构建模板说明](../../docs/plugin-templates.md)
