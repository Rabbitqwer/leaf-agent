# Leaf Agent 工作区插件开发模板

这个模板可以独立构建一个 TypeScript 服务插件。示例每隔指定时间调用 `onTick`，其他插件可以通过 `ctx.acmeTicker.now()` 读取时间。

> **这不是可直接安装的第三方插件包。** 它是工作区 TypeScript 服务包：入口通过相对导入组织代码，依赖 `cordis`，示例还要求调用方传入 `onTick` 函数。App「设置 → 第三方插件」只接受 `plugin.json` + 已打包的单文件入口；直接压缩本目录会安装失败。要发布 zip，请按文末“发布为第三方插件包”操作。

## 第一次构建

1. 安装 Node.js 24（验证版本为 24.10.0）。如果还没有 pnpm，运行 `npm install -g pnpm@10.0.0`。用 `node -v` 和 `pnpm -v` 检查版本。
2. 将 ZIP 解压到独立目录，在含 `package.json` 的目录打开终端。
3. 运行下面两条命令。首次安装需要联网下载依赖。TypeScript 随项目安装，本例无需 Android SDK、JDK 或模拟器。

```sh
pnpm install
pnpm test
```

测试会编译插件、从包入口加载它、等待首次回调，再卸载并检查回调计数保持不变。看到 `pass 1`、`fail 0` 表示通过。只编译时运行 `pnpm build`，输出为 `dist/index.js` 和 `dist/index.d.ts`。

## 改成自己的插件

编辑 `src/index.ts` 实现服务，在 `test/plugin.test.js` 增加行为断言。更换包名时，同时修改 `package.json` 的 `name` 和测试中的包导入。更换服务名时，同时更新 Cordis 类型声明、`ctx.provide()` 和消费者的 `inject`。订阅与计时器在插件自身的 `ctx.effect()` 里注册并清理。

## 在 Leaf Agent 宿主中联调

把源码复制到 Leaf Agent 工作区的 `packages/leaf-ticker`，在宿主包的 `dependencies` 中加入 `"@acme/leaf-ticker": "workspace:*"`。从工作区根目录执行 `pnpm install` 和 `pnpm --filter @acme/leaf-ticker build`。在已创建 `core` 的宿主初始化代码中加载插件：

```ts
import { loadPlugin } from '@leaf-agent/core'
import { acmeTickerPlugin } from '@acme/leaf-ticker'

const ticker = loadPlugin(core.ctx, acmeTickerPlugin, {
  intervalMs: 1000,
  onTick: at => console.log(at.toISOString()),
})
await ticker
// 在宿主需要移除这个插件时调用：
// await ticker.dispose()
```

`intervalMs` 默认为 1000，必须是至少 100 的有限数值，单位为毫秒。测试使用进程内的 Cordis 宿主。需要 Leaf Agent 笔记、UI 等能力的插件，应在提供对应服务的 Leaf Agent 宿主中联调。

## 发布为第三方插件包

第三方入口与工作区插件入口的写法不同：

- 入口只接收 `(ctx, config)`，不能调用 `createLeafCore()` / `loadPlugin()`，也不能在运行时导入 `@leaf-agent/core`、`cordis` 或 React。
- 所有代码和依赖必须内联进一个 `.js` 文件；构建后不能残留 `import` / `require`。
- `config` 来自 `plugin.json` 的 `settings`：`select` 是字符串，`number` 是数字，`boolean` 是布尔值。需要时在入口统一转换。
- 工作区版本可以继续要求 `onTick` 这类函数参数；第三方版本需要改用可在宿主内自行完成的行为，或把配置限制为清单支持的标量类型。

示例构建命令（先 `pnpm add -D esbuild`）：

```sh
pnpm exec esbuild src/plugin.ts --bundle --format=esm --platform=browser \
  --target=es2020 --minify --outfile=plugin/index.js
```

在 `plugin/` 中放入 `plugin.json` 和 `index.js`，再把 `plugin/` 内的文件压成 zip。清单最小示例：

```json
{
  "id": "com.example.ticker",
  "name": "示例计时器",
  "version": "0.1.0",
  "category": "工具",
  "description": "提供 acmeTicker 服务。",
  "main": "index.js",
  "settings": [
    { "key": "intervalMs", "label": "间隔（毫秒）", "type": "number", "default": 1000, "min": 100, "step": 100 }
  ]
}
```

发布前确认：`plugin.json` 在 zip 根目录或唯一顶层文件夹；`main` 指向真实存在的单文件；入口 `export default`；zip 不超过 1.5 MB；不包含 `src/`、`node_modules/`、锁文件或 source map。安装到 App 后默认停用，手动启用并实际调用一次服务，再测试停用/卸载清理。

第三方入口不能 `import react`。需要 UI 时，用 `ctx.ui.registerMount('home-top', container => { … }, { publicStyles: true })` 注册 DOM，位置也可以是任意 `HTMLElement`；详见[开发指南 6.3](../../docs/plugin-development.md#63-第三方-ui-放置位置)。
