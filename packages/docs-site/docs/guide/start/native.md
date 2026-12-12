# 原生能力

Leaf-Agent 的少数能力直接调用 Android 原生接口：屏幕读取、虚拟屏、本机 OCR、密钥存储，以及四款第三方原生适配器。所有权限都由用户手动授予，APK 不会自动授权。

## Shizuku 授权

屏幕相关功能依赖 [Shizuku](https://shizuku.rikka.app/) 服务端 v13 或更新版本；客户端库为 13.1.5。

1. 安装 Shizuku 管理器并启动服务（无线调试或 root）；
2. 在 Shizuku 管理器中给 Leaf Agent 授权；
3. 回到 App：设置 →「Shizuku 授权」会自动重新检查，也可以点「重新检查」。

状态含义：

| 状态 | 含义 |
| --- | --- |
| 不可用 | Shizuku 未运行、版本低于 v13，或 Binder 已断开。 |
| 未授权 | Shizuku 正在运行，但本应用没有授权。 |
| 已授权 | 可以使用原生屏幕能力。 |

重装应用后授权绑定会变化，需要在 Shizuku 管理器中关闭再重新打开。设备重启后先启动 Shizuku。

## 屏幕读取与点击

在设置 →「内置插件」中启用屏幕桥后：

- **快照**：返回当前屏幕的 XML 层级，节点带 `id`、`package`、`label`、`bounds`、`clickable`；密码节点被排除。
- **点击**：必须来自最新快照，一次使用后作废，最长有效 15 秒；原生弹窗会显示应用、标签与坐标并要求确认。
- **失败码**：`UNAVAILABLE`、`PERMISSION_DENIED`、`BUSY`、`INVALID_ARGUMENT`、`STALE_SNAPSHOT`、`USER_CANCELLED`、`NATIVE_ERROR`。
- 快照最多 384 KiB，暂存在 Shizuku 身份的 `/data/local/tmp`（权限 0600），操作结束后删除；进程被强杀时可能残留。
- 宿主必须持有前台焦点；普通全屏跨应用场景无法一边让其他应用保持前台、一边由本宿主发起确认。

## 虚拟屏

虚拟屏创建一块独立的 `VirtualDisplay`，不镜像物理屏幕，适合让助手在不打断主屏的情况下操作其他应用。

| 能力 | 说明 |
| --- | --- |
| 尺寸 | 默认 720×1280 / 320dpi，可请求 1080×1920 / 420 等。 |
| 画面 | `frame()` 返回 JPEG data URL，最宽 720、质量 72%，原生端 100ms 节流。 |
| 读取 | 无障碍 XML；自绘应用可能返回 0 个节点，此时用本机 OCR 兜底（最多 200 行）。文字识别模型需要在 Shizuku 授权页下载（依赖 Google Play 服务与网络）；未下载时只使用无障碍层级。 |
| 操作 | `tap` / `swipe` 使用虚拟屏像素坐标；`key` 只支持 back、enter、delete、tab、escape。 |
| 应用 | `apps()` 返回全部可启动应用（真机实测 509 个，含微信）；`launch()` 定向启动并核验真实前台。 |
| 悬浮窗 | 约 150dp 宽，可拖动；需要悬浮窗权限。 |

- Home、最近任务与电源键会作用于整台手机，因此被禁用。
- Android 13 及更早版本按键按系统焦点路由，实现会把 Back 定向注入虚拟屏顶部任务，避免误伤主屏；Android 14+ 会尝试让虚拟屏拥有自己的焦点。
- 微信等自绘应用需要在应用内开启无障碍模式，否则层级为空。
- 画面只在本机预览，不上传；识别出的文字由调用方决定是否随请求发出。

虚拟屏启用触摸与随内容旋转等 display flags；输入注入按屏幕坐标执行；读屏时优先无障碍树，读取不到时用 OCR 兜底。

## 密钥存储

- 密钥由 Android Keystore 持有；AES-256/GCM 为每次写入生成随机 IV，认证数据绑定 owner 与 alias。
- 应用私有 SharedPreferences 只保存密文，备份与迁移规则排除该文件；没有明文回退。
- 清除应用数据、卸载或密钥丢失后，原密文无法恢复。
- Cordis / TypeScript / Capacitor 接口只暴露存在性、写入与删除，WebView 没有读取明文的公共方法。

## 常用原生适配器

APK 内置若干 Capacitor 适配器，作为常见第三方插件接入系统能力的示例；插件本身不受数量限制，可按标准包格式自由安装。适配器通过 `globalThis.Capacitor.registerPlugin(name)` 调用：

| Capacitor 插件 | 方法 | 说明 |
| --- | --- | --- |
| `LeafAppTimeTrackerNative` | `checkAccess`、`startPolling`、`stopPolling`、`queryUsage({ from })` | 按 `UsageEvents` 的 `ACTIVITY_RESUMED/PAUSED` 聚合真实前台时长；`segments` 保留最近 60 段。 |
| `LeafDateReminderNative` | `checkPermissions`、`createCalendarEvent`、`deleteCalendarEvent`、`scheduleAlarm`、`cancelAlarm`、`openExactAlarmSettings` | 日历写入与 `AlarmManager` 精确闹钟。 |
| `LeafNotificationCounterNative` | `checkAccess`、`openSettings`、`subscribe`、`unsubscribe` | 通知监听；内容只在设备本地处理。 |
| `LeafHealthNative` | `checkAccess`、`requestAccess`、`read`、`startTracking`、`stopTracking` | 本机计步，见下。 |

### 权限入口

| 权限 | 路径 |
| --- | --- |
| 使用情况访问 | 设置 → 应用 → 特殊权限 → 使用情况访问 → Leaf Agent |
| 通知使用权 | 设置 → 通知与控制中心 → 通知使用权 → Leaf 通知统计 |
| 精确闹钟 | 日期提醒插件内点「开启精确闹钟」，或系统设置 → 应用 → 特殊权限 → 闹钟和提醒 |
| 悬浮窗 | 虚拟屏首次打开悬浮窗时跳转授权页 |
| 身体活动 | 运动健康插件内请求 |

### 运动健康（计步）

数据源优先级：

1. 小米/Redmi 系统步数 Provider `content://com.miui.providers.steps/item`（权限 `miui.permission.READ_STEPS`），按本地 0 点过滤当天步行段求和，`source: "miui"`；
2. 累计计步器 `TYPE_STEP_COUNTER`；
3. ROM 屏蔽计步器（恒为 0）时，用步伐检测 `TYPE_STEP_DETECTOR` 实时累计（`tracking: true`）。

`read()` 返回 `{ sensorAvailable, steps, distanceMeters, calories, updatedAt, source, counterRaw, detectorEvents, tracking }`。距离与消耗是按步数估算的参考值；睡眠、心率、血氧没有数据源时显示 `--`，不会伪造。MIUI 通常每几分钟汇总一次系统步数，刚走的步数可能延迟；步伐检测只在 App 进程存活期间累计。

## 验证情况

| 检查 | 结果 |
| --- | --- |
| Android Debug APK | JDK 21 下 `assembleDebug` 通过；最低 Android 7.0（API 24）。 |
| 原生仪器测试 | Android 12L 上 `NativePluginsTest` 两项通过：Keystore 写入、无明文文件、命名空间、Activity 重建后解密、删除、无 Shizuku Binder。 |
| Shizuku 屏幕 | Android 13（MIUI 14，Redmi Note 12 Turbo）验证授权、层级、点击与确认。 |
| 虚拟屏 | 同机型验证独立 display、Settings/Chrome 层级、坐标点击、Back 注入、真实前台、悬浮窗与 OCR。 |
| 未覆盖 | Keystore 跨设备重启、密钥丢失与备份恢复。 |

编程接口与错误码见[Android 原生 API](/guide/capabilities/native)。
