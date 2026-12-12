# Android 原生 API

Android 宿主加载 `@leaf-agent/plugin-native` 后可使用 `ctx.shizuku`、`ctx.screen` 和 `ctx.secrets`。Shizuku 授权是应用级状态，所有需要它的原生插件共用；屏幕操作还要求运行中的 Shizuku v13 或更新版本。这些插件均面向可信宿主。当前 Cordis 插件共享同一个 WebView，可以直接调用已注册的 Capacitor 方法。宿主必须控制所加载的代码。

## 加载 Cordis 服务

在 Android 宿主引导代码中加载所需的服务。下面的 `ctx` 是宿主 Cordis 实例。

```ts
import { loadPlugin } from '@leaf-agent/core'
import { shizukuPlugin, screenPlugin, secretsPlugin } from '@leaf-agent/plugin-native'

await loadPlugin(ctx, shizukuPlugin)
await loadPlugin(ctx, screenPlugin)
await loadPlugin(ctx, secretsPlugin, { owner: 'first-party-provider' })
```

### 共享 Shizuku 授权

| 方法 | 成功结果 | 条件 |
|---|---|---|
| `ctx.shizuku.permission()` | `unavailable`、`denied` 或 `granted` | 查询当前应用级授权；未启动 Shizuku、Binder 断开或服务版本过低均返回 `unavailable`。 |
| `ctx.shizuku.requestPermission()` | 相同的权限状态 | 在用户触发授权操作时调用。已有结果时直接返回；拒绝后可在 Shizuku 管理器内重新配置。 |

授权结果由 Shizuku 应用管理，与本应用的其他原生服务共享。`ctx.screen.permission()` 和 `ctx.screen.requestPermission()` 与之等价，保留给只需要屏幕能力的调用者。

### 检查授权并操作屏幕

| 方法 | 成功结果 | 条件 |
|---|---|---|
| `permission()` | `unavailable`、`denied` 或 `granted` | 查询本次可用性；未启动 Shizuku、Binder 断开或服务版本过低均返回 `unavailable`。 |
| `requestPermission()` | 相同的权限状态 | 在用户触发授权操作时调用。已有结果时直接返回。已取消或拒绝的授权可在 Shizuku 管理器内重新配置。 |
| `snapshot()` | `{ id, xml }` | 需已授权，且宿主在前台。`xml` 是 `<screen>`，含带 `id`、`package`、`label`、`bounds`、`clickable` 的 `<node>` 元素。 |
| `tap({ snapshotId, x, y, targetId? })` | `void` | `x`、`y` 是屏幕像素整数。`targetId` 来自该快照。省略它时坐标必须唯一命中一个可点击目标。宿主用 Android 原生弹窗显示应用、标签和坐标并要求确认。 |

```ts
if (await ctx.screen.requestPermission() === 'granted') {
  const snapshot = await ctx.screen.snapshot()
  // The host supplies the coordinates and id selected from snapshot.xml.
  await ctx.screen.tap({ snapshotId: snapshot.id, ...selectedTarget })
}
```

只接受最新快照，一次使用后即作废，最长有效期为 15 秒。确认后，用户服务重新抓取 XML，比对完整层级摘要，接着提交固定参数的系统点击。调用可能以 `UNAVAILABLE`、`PERMISSION_DENIED`、`BUSY`、`INVALID_ARGUMENT`、`STALE_SNAPSHOT`、`USER_CANCELLED` 或 `NATIVE_ERROR` 拒绝。界面变化、命令失败和目标变化可能使后两步失败。每次重试须重新抓取并确认。屏幕方法在 Web 端报告不可用。

用户服务依赖设备提供的 `uiautomator dump` 和 `input`。快照原始层级最多 384 KiB，在 Shizuku 身份的 `/data/local/tmp` 下用权限 `0600` 的随机临时文件暂存，并在操作结束时删除。进程被强制终止时可能留下该文件。桥接只返回带标签的节点并排除标记为密码的节点，其他页面文字仍可能含敏感内容。当前宿主必须持有前台焦点，普通全屏跨应用场景无法一边让其他应用保持前台、一边从本宿主发起原生确认。受保护窗口、变化频繁的界面和设备厂商的系统差异均可能导致请求被拒绝。系统层级抓取和坐标提交是两次操作，仍存在设备界面在两者之间发生变化的时间窗口。

### 虚拟屏

`ctx.screen.virtual` 在 Android + Shizuku 已授权时提供。它创建一块独立的 `VirtualDisplay`，不会镜像物理屏幕：

| 方法 | 成功结果 | 说明 |
|---|---|---|
| `start(options?)` | `{ displayId, width, height, densityDpi }` | 默认 720×1280 / 320；也可请求 1080×1920 / 420 等尺寸。启动成功后宿主自动打开悬浮窗（需悬浮窗权限）。 |
| `stop()` | `void` | 释放虚拟屏并关闭悬浮窗，物理屏不受影响。 |
| `status()` | `{ running, displayId, width, height, packageName }` | `packageName` 读自虚拟屏真实的根任务，不是启动参数。 |
| `frame()` | `{ image, bytes }` | `image` 是 `data:image/jpeg;base64,...`，最宽 720，质量 72%，原生端 100ms 节流。画面静止时仍会返回最近一帧。 |
| `hierarchy()` | `{ id, xml }` | 无障碍 XML；节点含 `id`、`package`、`label`、`bounds`、`clickable`、`class`、`view`、`editable`、`scrollable`。自绘应用可能返回 0 个节点。 |
| `ocr()` | `{ width, height, lines: [{ text, x, y, width, height }] }` | 对虚拟屏最近一帧做本机 OCR，返回文字行与包围框（虚拟屏像素），最多 200 行。静止画面也可识别。模型需要在设置中下载（依赖 Google Play 服务）；未下载时以 `OCR_MODEL_DOWNLOADING` 拒绝，缺少 Google Play 服务时以 `OCR_UNAVAILABLE` 拒绝。 |
| `ocrModel()` | `{ ready, state }` | 检查文字识别模型；首次调用会开始下载。`state` 为 `ready`、`downloading`、`unavailable` 或 `failed`。 |
| `apps()` | `{ packageName, label }[]` | 返回全部已安装且可启动的应用（真机实测 509 个，含微信），不设上限；由调用方自行过滤。 |
| `launch(packageName)` | `void` | 通过 `ActivityOptions.setLaunchDisplayId` 定向启动；启动后核验真实前台。 |
| `tap({ x, y })` / `swipe({ x1, y1, x2, y2, duration? })` | `void` | 坐标是虚拟屏像素；触摸用 `MotionEvent` + 隐藏的 `injectInputEvent`。 |
| `key(key)` | `void` | 只支持 `back`、`enter`、`delete`、`tab`、`escape`；Home、最近任务、电源键被拒绝。 |
| `overlay()` | `void` | 打开（或重新打开）虚拟屏悬浮窗；需要 `SYSTEM_ALERT_WINDOW`，未授予时返回 `OVERLAY_PERMISSION` 并跳转授权页。 |
| `closeOverlay()` | `void` | 只收起悬浮窗，虚拟屏继续运行。 |

按键由系统按输入焦点路由，Android 13 及更早版本不认事件上的 display id；实现会把按键定向注入虚拟屏顶部任务的 uid，避免误伤主屏。Android 13 及更早没有“虚拟屏自己的焦点”，物理键盘/返回键可能被它接收；Android 14+ 会尝试 `OWN_FOCUS | STEAL_TOP_FOCUS_DISABLED`。微信等自绘应用可能不向无障碍树暴露控件，需要在应用内开启无障碍模式。无障碍树为空或可用文字很少时，可用 `ocr()` 兜底：它用 Google ML Kit 中文 + 拉丁文字模型在设备本地识别最近一帧（模型需在设置中下载），按文字行返回中心坐标，调用方可直接 `tap()` 文字中心。OCR 不上传画面，但识别出的文字由调用方决定是否随请求发出。悬浮窗由前台服务 + `TYPE_APPLICATION_OVERLAY` 承载，默认约 150dp 宽、可拖动、轻点映射为虚拟屏点击、拖动映射为滑动；「放大」切换到大尺寸，「停止」停止虚拟屏，「关闭」只收起窗口。

虚拟屏启用触摸与随内容旋转等 display flags；输入注入按屏幕坐标执行；读屏时优先无障碍树，读取不到时用 OCR 兜底。

### 保存提供者凭据

```ts
await ctx.secrets.set('api-key', userProvidedKey)
const configured = await ctx.secrets.has('api-key')
const deleted = await ctx.secrets.remove('api-key')
```

`has` 和 `remove` 返回布尔值。宿主在加载时固定 `owner`，公开方法只接收 `alias`。名称可使用 ASCII 字母、数字、点、下划线和连字符。owner 长度为 1–80 字符，alias 长度为 1–120 字符，值最多 16 KiB UTF-8。Web 环境返回 `UNAVAILABLE`，原生参数不合法时返回 `INVALID_ARGUMENT`，Keystore 或加密持久化错误返回 `SECURE_STORAGE_ERROR`。

密钥由 Android Keystore 持有。AES-256/GCM 为每次写入生成随机 IV，认证数据绑定 owner 和 alias。应用私有 SharedPreferences 只保存密文，Android 备份和迁移规则排除该文件；没有明文存储回退。硬件背书取决于设备。清除应用数据、卸载或密钥丢失时，原密文无法恢复。

owner 是命名空间，可信宿主负责分配和保护该名称。`SecureStorageNativePlugin.readForTrustedHost(owner, alias)` 对同 Java 包的受信原生代码开放，调用方负责用户授权。Cordis、TypeScript 和 Capacitor 方法只暴露存在性、写入和删除。当前没有接入 API Key 的原生模型提供者。

## 第三方插件原生适配器

APK 内置以下 Capacitor 适配器，覆盖常见第三方插件的系统能力需求（示例，可按需扩展）；第三方插件通过 `globalThis.Capacitor.registerPlugin(name)` 调用，宿主本身不读取它们的数据。

| Capacitor 插件 | 方法 | 说明 |
|---|---|---|
| `LeafAppTimeTrackerNative` | `checkAccess()`、`startPolling()`、`stopPolling()`、`queryUsage({ from })` | 使用情况访问；`queryUsage` 按 `UsageEvents` 的 `ACTIVITY_RESUMED/PAUSED` 聚合每个应用的真实前台时长，返回 `apps: [{ packageName, appLabel, totalMs, segments: [[startMs, endMs], …] }]`（`segments` 是该应用在前台的具体时段，最多保留最近 60 段） |
| `LeafDateReminderNative` | `checkPermissions()`、`createCalendarEvent()`、`deleteCalendarEvent()`、`scheduleAlarm()`、`cancelAlarm()`、`openExactAlarmSettings()` | 日历写入与 `AlarmManager` 精确闹钟 |
| `LeafNotificationCounterNative` | `checkAccess()`、`openSettings()`、`subscribe()`、`unsubscribe()` | 通知监听服务；通知内容只在设备本地处理 |
| `LeafHealthNative` | `checkAccess()`、`requestAccess()`、`read()`、`startTracking()`、`stopTracking()` | 本机计步。数据源优先级：① 小米/Redmi 系统的步数 Provider `content://com.miui.providers.steps/item`（声明普通权限 `miui.permission.READ_STEPS`，按本地 0 点过滤当天步行段求和，`source: "miui"`）；② 累计计步器 `TYPE_STEP_COUNTER`；③ ROM 屏蔽计步器（恒为 0）时用步伐检测 `TYPE_STEP_DETECTOR` 实时累计（`tracking: true`，通过 `step` 事件推送）。`read()` 返回 `{ sensorAvailable, steps, distanceMeters, calories, updatedAt, source, counterRaw, detectorEvents, tracking }` |

`LeafHealthNative` 只读取本机步数与传感器，距离与消耗是按步数估算的参考值。小米系统对第三方屏蔽累计计步器，因此优先读系统步数 Provider（包含 App 未运行期间的步数）；系统通常每几分钟汇总一次，刚走的步数可能延迟。没有该 Provider 且计步器被屏蔽时，步伐检测只在 App 进程存活期间累计。睡眠、心率、血氧等需要外部设备或健康平台，未接入时插件显示 `--`，不会生成演示数据。

## 验证结果

| 检查 | 结果 |
|---|---|
| Android Debug APK | JDK 21 下 `./gradlew :app:assembleDebug` 通过。使用 Shizuku API 13.1.5 客户端库，最低安装版本为 Android API 24；屏幕服务要求 Shizuku Server v13 或更新版本。 |
| Android 设备测试 | Android 12L 上运行 `:app:connectedDebugAndroidTest`，`com.leaf.agent.NativePluginsTest` 的两项测试通过。覆盖 Keystore 真正写入、无明文文件、所有者命名空间、Activity 重建后原生解密、删除和无 Shizuku Binder。Activity 重建与设备重启是独立用例。 |
| TypeScript | `pnpm --filter @leaf-agent/plugin-native run build` 通过。两项 Node 测试通过，覆盖 Web 拒绝、Cordis 服务契约和 owner 校验。工作区锁文件已记录 `plugin-native` 的依赖；根目录 `pnpm test` 与 App 生产构建均通过。 |
| Shizuku 授权和屏幕操作 | 已在 Android 13（MIUI 14，Redmi Note 12 Turbo）真机验证授权、层级获取、物理屏点击与确认。 |
| 虚拟屏真机验证 | 同机型通过：独立 display 创建、Settings/Chrome 层级读取、坐标点击、Back 定向注入、真实前台查询；启动后悬浮窗自动出现（约 150dp），直接点按/拖动/返回/关闭/停止均生效，停止后悬浮窗自动消失；微信可启动到虚拟屏，无障碍层数为 0 时 `ocr()` 能识别出 27 行文字并生成可点节点。 |
| 设备重启和恢复 | 尚未测试 Keystore 跨设备重启、密钥丢失或备份恢复。 |

Android 仪器测试可在 `packages/app/android` 用 `./gradlew :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=com.leaf.agent.NativePluginsTest` 复现。另见[插件 API 契约](/guide/plugins/api)。
