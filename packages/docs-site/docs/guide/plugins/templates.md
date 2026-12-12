# 插件构建模板

`templates/` 下有两个**独立、可构建**的第三方插件项目。它们不依赖 App 仓库的构建系统，复制或下载后只装 Node.js 依赖即可产出可安装的 zip。

| 模板 | 目标读者 | 构建产物 | 已构建好的包 |
|---|---|---|---|
| 基础模板 | 第一次写第三方插件 | `release/basic-0.1.0.zip` | `第三方插件/构建模板/leaf-plugin-basic-0.1.0.zip` |
| 界面模板 | 做 UI、主题、小组件 | `release/ui-kit-0.1.0.zip` | `第三方插件/构建模板/leaf-plugin-ui-kit-0.1.0.zip` |

> 基础模板只使用 App 的基础功能（`ctx.ui` + `ctx.storage`），用来验证构建后的插件能否安装、启用、显示和写入；界面模板不读写数据，只演示挂载位置、公共样式、样式表资源和主题变量。

## 1. 构建基础模板

需要 Node.js 20+、pnpm 10。

```sh
cd templates/plugin-basic
pnpm install
pnpm check     # TypeScript 类型检查
pnpm test      # 用假 ctx 验证入口注册
pnpm build     # 产出 release/basic-0.1.0.zip
```

`build.mjs` 依次做：

1. `esbuild` 把 `src/index.ts` 打成 `dist/index.js`（`format=esm`、`platform=browser`、单文件）。
2. 扫描产物，发现残留 `import` / `require` 就报错。
3. 把 `plugin.json`、`index.js`（存在时还有 `style.css`）压成 zip，写入 `release/`。

安装后默认停用，需在「设置 → 第三方插件」手动启用。首页顶部会出现卡片，显示笔记数量；「新建快速笔记」会通过 `ctx.get('storage')` 调用 `createNote()`。

## 2. 构建界面模板

```sh
cd templates/plugin-ui
pnpm install
pnpm check
pnpm test
pnpm build     # 产出 release/ui-kit-0.1.0.zip
```

启用后首页顶部、侧边栏底部、设置页顶部各出现一张卡片。插件设置支持强调色、圆角、示例文案和全局强调色覆盖。

## 3. 包结构与清单

```text
plugin-xxx/
├── plugin.json     # 安装清单：id、name、version、category、main、settings、assets
├── src/index.ts    # 源码（只用于构建，不进 zip）
├── style.css       # 可选，打包进 zip，由插件自己注入
├── build.mjs       # esbuild + zip
└── release/        # 构建产物
```

zip 根目录必须直接包含 `plugin.json` 和 `main` 指向的文件；不能再套一层文件夹。清单字段与设置项规则见[插件 API 契约](/guide/plugins/api#插件管理ctxplugins)。

入口约束：

- 只导出默认函数（或 `plugin` / `apply` / 唯一函数导出），参数是 `(ctx, config)`。
- 不能 `import` React、`cordis`、`@leaf-agent/core` 或任何裸包；全部依赖必须内联。
- `config` 来自 `plugin.json` 的 `settings`，`select` 是字符串、`number` 是数字、`boolean` 是布尔值。
- 插件包上限 1.5 MB；超过时先检查是否误打包了源码、source map 或 `node_modules`。

## 4. 界面与主题作者速查

| 能力 | 用法 |
|---|---|
| 便捷位置 | `ctx.ui.registerMount('home-top' \| 'plugin-cards' \| 'sidebar-extra' \| 'settings-top' \| 'plugin-settings:<插件 id>', render, options?)` |
| 任意位置 | 传一个 `HTMLElement`；插件负责创建并清理它 |
| 公共样式 | `{ publicStyles: true }`，然后使用 `leaf-ui-card`、`leaf-ui-title`、`leaf-ui-text`、`leaf-ui-row`、`leaf-ui-button`、`leaf-ui-input`、`leaf-ui-select` |
| 完全自定义 | `{ publicStyles: false }`，配合自己的 `style.css` |
| 读取宿主服务 | 用 `ctx.get('storage')` / `ctx.reflect.get('storage')`；直接 `ctx.storage` 未 inject 会抛错 |
| 安装样式表 | `await ctx.plugins.assetUrl(id, 'style.css')` 得到 blob URL，在 `ctx.effect()` 里插入 `<link>` |
| 主题变量 | `--accent`、`--accent-foreground`、`--background`、`--card`、`--foreground`、`--muted`、`--muted-foreground`、`--border`，都是 RGB 三元组，用 `rgb(var(--accent))` |
| 局部主题 | 在容器上设置自己的变量，例如 `--kit-accent: 116 198 240`，避免影响全局 |
| 全局主题 | 覆盖 `:root` 的 `--accent` 等变量；必须在清理函数里恢复原值，默认不要开启 |

位置名只是便利入口，不是白名单。不要把固定 `z-index` 盖到对话框、输入法或安全区外。

## 5. 用构建模板包验证构建结果

「构建模板包」就是上面两个模板的构建产物，放在 `第三方插件/构建模板/`：

- `leaf-plugin-basic-0.1.0.zip`：验证最基本的「安装 → 启用 → UI 显示 → 写笔记 → 停用 → 卸载」。
- `leaf-plugin-ui-kit-0.1.0.zip`：验证多位置挂载、样式表、主题色覆盖与恢复。

验证清单：

- [ ] 从文件安装后默认停用，启用后界面出现卡片。
- [ ] 修改插件设置并保存，界面按新值重建。
- [ ] 停用后卡片、监听器和样式全部消失。
- [ ] 卸载后重新安装，不残留设置或界面。
- [ ] 基础模板新建的笔记出现在首页列表和对应分类中。
- [ ] 界面模板开启「覆盖全局强调色」后按钮变色，关闭后恢复。

## 6. 常见失败

| 现象 | 原因 | 处理 |
|---|---|---|
| 安装失败：清单无效 | `plugin.json` 不在 zip 根目录，或 `id` 不符合 `^[a-z0-9][a-z0-9._-]{0,63}$` | 重新打包，保留 `plugin.json` 在根 |
| 安装失败：id 重复 | 已装过同 `id` 插件 | 卸载旧版，或改 `id` |
| 启用失败：import 未解析 | 产物不是单文件，或运行时导入了裸包 | 用模板的 `build.mjs` 重新打包 |
| 界面不显示 | 位置名没有对应 `DomSlot`，或渲染函数没有挂载节点 | 先用三个便捷位置调试，再试任意 `HTMLElement` |
| 设置不生效 | 读的是旧 `config` | 保存设置后插件会重启；在入口顶部读取并收敛类型 |

更多构建与安装规则见[开发指南](/guide/plugins/development)。
