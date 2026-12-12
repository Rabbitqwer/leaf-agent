# 示例插件包

这个目录是一个可直接安装的第三方插件：

- `plugin.json`：清单、入口、分类、设置项和资源列表。
- `index.js`：入口模块，必须已打包为单文件（不能相对导入其他文件）。
- `style.css`：通过 `ctx.plugins.assetUrl(id, path)` 取得的资源；`assets` 中已声明。

## 安装

**从 GitHub 安装**

1. 把整个目录提交到公开仓库。
2. 打开 App 的「设置 → 第三方插件」。
3. 粘贴仓库地址，或插件所在子目录的 `tree` 链接。
4. 宿主会直接读取 `plugin.json`、`index.js`、`style.css` 和 `assets` 中列出的文件，不需要 zip。

**从本机安装**

1. 将目录中的文件压缩为 zip；`plugin.json` 可以位于 zip 根目录，也可以位于唯一的顶层文件夹内。
2. 打开 App 的「设置 → 第三方插件」，点击「从文件安装」选择 zip。
3. 安装后默认停用，点击开关手动启用。
4. 点击齿轮可修改提示文字、位置和边框。

仓库根目录的 `templates/hello-plugin.zip` 是已经打好的示例包。

## 放到 App 的界面位置（可选）

示例用的是固定定位。也可以把内容注册到 App 提供的便捷位置，例如首页顶部：

```js
ctx.ui.registerMount('home-top', container => {
  container.classList.add('leaf-ui-card')
  container.textContent = '你好'
}, { publicStyles: true })
```

位置名不是白名单：`registerMount` 也可以接收任意 `HTMLElement`，或用 `ctx.effect` 自行管理 DOM。可放置位置、公共样式和清理约定见[插件开发指南](../../docs/plugin-development.md#63-第三方-ui-放置位置)。

## 发布前检查

- `plugin.json` 位于 zip 根目录或唯一顶层文件夹，且整个包只有一个清单。
- `index.js` 是**单文件**：构建后没有 `import` / `require` 其他模块；依赖库已内联。
- 入口使用 `export default`，只从第二个参数读取设置；`select` 值是字符串，不要当数字用。
- DOM、监听器、计时器都在 `ctx.effect()` 里注册并清理。
- 资源路径相对清单、大小写一致，并已列在 `assets` 中。
- zip 不超过 1.5 MB；不要放入 `src/`、`node_modules/`、锁文件或 source map。
- 安装后默认停用；手动启用，确认效果出现，再停用/卸载确认清理。
