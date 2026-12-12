# 插件管理

Leaf-Agent 的功能大多以插件形式提供。内置插件随应用发布；第三方插件从本机 zip 或 GitHub 仓库安装。安装只保存并校验包，**启用后才执行代码**。

## 打开插件管理

设置 →「第三方插件」：

- 列表按安装时间倒序显示插件名称、版本、分类、作者、来源与状态；
- 点击插件主区域打开「简介」：描述、版本、权限提示；
- 点击右侧齿轮打开「设置」：清单声明的字段与插件自定义界面；
- 每行右侧开关控制启用/停用。

内置插件在设置 →「内置插件」中管理，规则不同：由应用外壳加载的插件是锁定的，只有 Shizuku、屏幕桥与密钥存储等运行时插件可以由用户关闭。

## 安装

### 从本机 zip 安装

1. 把插件包传到手机。
2. 「第三方插件 → 安装插件包 → 从文件安装」，选择 `.zip`。
3. 安装完成后插件处于停用状态，手动打开开关。

约束：

- `plugin.json` 必须位于 zip 根目录，或唯一的顶层文件夹内；整个包只能有一个清单；
- `main` 默认 `index.js`，必须是包内 `.js` / `.mjs` 文件，且不能跳出包目录；
- 入口必须已经打包为**单文件**：不能包含相对导入、裸包导入或动态导入；
- 导出可以是 `default`、`plugin`、`apply`，或唯一的函数导出；
- 压缩包不超过 **1.5 MB**；解压后单文件不超过 **4 MB**，总计不超过 **8 MB**；
- 安装记录与插件包保存在本机，不上传任何服务。

### 从 GitHub 安装

可以粘贴：

- 仓库地址：`https://github.com/owner/repo`（默认尝试 `main`、`master`）；
- 目录地址：`https://github.com/owner/repo/tree/<ref>/<目录>`；
- 标签地址：`https://github.com/owner/repo/releases/tag/<tag>`；
- `plugin.json`、入口文件或 `raw.githubusercontent.com` 链接。

宿主从 `raw.githubusercontent.com` 读取清单、入口、`style.css`（存在时）以及 `assets` 中列出的文件。仓库必须是公开的；插件在子目录时请粘贴该目录的 `tree` 链接。`.zip` 直链（`blob`、`releases/download`、`archive`）按包下载。

安装请求只访问用户给出的地址，不会附带本地数据。

## 更新与覆盖

再次安装同一 `id` 会**覆盖更新**：

1. 替换旧包；
2. 保留启用状态；
3. 保留仍然存在的设置项；
4. 新包校验或保存失败时回滚到旧版本。

升级时请保持同一个 `id`；改变 `id` 会被视为另一个插件。

## 启用、停用与卸载

| 操作 | 行为 |
| --- | --- |
| 启用 | 用 `ctx.use()` 创建插件 Fiber，执行入口；失败时开关保持关闭并在行内显示原因。 |
| 停用 | dispose Fiber，释放该插件注册的服务、监听器、计时器、挂载点与样式。 |
| 卸载 | 先停用，再删除本机安装记录与保存的插件包；不会删除笔记。 |
| 修改设置 | 校验并保存设置；插件正在运行时先停用，再按新设置重启。 |

<figure>
  <img src="/images/plugin-lifecycle.svg" alt="插件生命周期：安装校验、默认停用、启用运行、停用或卸载清理" />
  <figcaption>插件数量不限于随包示例：任何符合包格式的 zip 或公开 GitHub 目录都可以安装，界面与能力由插件代码自行注册。</figcaption>
</figure>

## 设置项

`plugin.json` 的 `settings` 最多 **24 项**，类型为：

| 类型 | 说明 |
| --- | --- |
| `text` | 文本输入，可带 `placeholder`。 |
| `number` | 数字输入，支持 `min` / `max` / `step`。 |
| `boolean` | 开关。 |
| `select` | 下拉，选项为 `{ label, value }[]`。 |

`default` 决定初始值。宿主保存并规范化用户输入，插件启用时把设置对象作为**第二个参数**传入；修改设置会重启正在运行的插件。

AI 相关插件可以使用动态下拉：

```json
{ "key": "providerId", "label": "AI 服务", "type": "select", "source": "ai-providers", "default": "" },
{ "key": "model", "label": "默认模型", "type": "select", "source": "ai-models", "dependsOn": "providerId", "default": "" }
```

`source: "ai-providers"` 的选项来自 AI 网关服务列表；`source: "ai-models"` 来自 `dependsOn` 指向服务的模型缓存。切换服务会清空依赖它的模型值，并在模型列表为空时自动请求一次。

## 界面位置

插件可以用 `ctx.ui.registerMount()` 把界面注册到宿主声明的便捷位置：

| 位置 | `name` | 说明 |
| --- | --- | --- |
| 首页顶部 | `home-top` | 标题栏与笔记列表之间。 |
| 功能卡片页 | `plugin-cards` | 首页与图片页之间的独立页面。 |
| 侧边栏底部 | `sidebar-extra` | 侧边栏工作区卡片上方。 |
| 设置页顶部 | `settings-top` | 设置菜单上方。 |
| 插件设置 | `plugin-settings:<插件 id>` | 该插件设置对话框中的自定义区域。 |

这些位置只是便利入口，不是白名单：插件也可以把任意 `HTMLElement` 作为目标，或用 `ctx.effect` 自行管理 DOM。设置 →「界面插槽」只读展示位置、用途与当前占用数，注册始终写在插件代码里。

`plugin-cards` 只用于大卡片；没有插件注册卡片时，「功能」页与底部入口不会出现。

## 权限提示

「简介」对话框会显示宿主自动检测的权限范围：扫描入口与包内文本资源中的能力关键词（例如 `UsageStatsManager`、`CalendarContract`、`LeafHealthNative`）。这只是提示，**不是安全边界**；第三方插件与主程序共享 JS 环境，可以访问工作区数据、网络与原生桥接。只安装可信来源的插件。

## 数据与隐私

- 安装记录、插件包与设置保存在本机；宿主不会上传。
- 插件被停用或卸载时，其 `ctx.effect()` 注册的清理函数会执行；不会删除笔记。
- 从 GitHub 安装只请求用户给出的仓库或文件地址。
- 插件可以读取工作区。若插件会调用外部服务，应在其说明中写清发送的内容与目标。

## 常用原生适配器

APK 内置若干 Capacitor 适配器，覆盖常见第三方插件（使用时长、日期提醒、通知统计、健康计步等）的系统能力需求。它们只是**示例与便利设施**，不等于可安装插件的全部；任何符合包格式的插件都可以通过 `ctx` 接口工作。适配器通过 `globalThis.Capacitor.registerPlugin(name)` 调用。

| 插件 | 能力 | 需要的系统权限 |
| --- | --- | --- |
| `LeafAppTimeTrackerNative` | 真实前台使用时长（`UsageEvents` 聚合，含分段） | 使用情况访问 |
| `LeafDateReminderNative` | 日历写入、精确闹钟 | 日历读写、通知、精确闹钟 |
| `LeafNotificationCounterNative` | 通知计数与本地摘要 | 通知使用权 |
| `LeafHealthNative` | 本机计步（MIUI 步数 Provider / 步数计步器 / 步伐检测） | 身体活动 |

所有权限都由用户在系统设置或插件界面里手动开启；APK 不会自动授权。原生适配器的详细契约见[Android 原生 API](/guide/capabilities/native#第三方插件原生适配器)。

## 测试清单

- [ ] 安装后默认停用；启用后界面出现。
- [ ] 修改设置后插件按新值重建。
- [ ] 停用后卡片、监听器与样式全部消失。
- [ ] 卸载后重新安装，不残留设置或界面。
- [ ] 覆盖安装同一 `id` 后启用状态与兼容设置保留。
- [ ] 插件新建的笔记出现在首页与对应分类中。

插件包结构、清单字段与开发约束见[插件开发指南](/guide/plugins/development)。
