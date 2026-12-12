# LeafNotificationCounterNative（Android 通知监听适配器）

对应 JS 侧 `createCapacitorNotificationSource()`。**目前是已编写的原生实现草案，尚未在 APK 中编译或真机验收。**

## 能力

- `NotificationCaptureService`：系统通知监听服务，读取通知的包名、应用名、标题、正文、时间、是否持续通知，并广播给同应用的 Capacitor 插件。
- `NotificationCounterPlugin`：
  - `checkAccess()`：检查用户是否在系统“通知使用权”中启用了本服务；
  - `openAccessSettings()`：跳转系统通知使用权设置；
  - `load()` / `unload()`：注册与注销广播接收器，通过 `notificationPosted` 事件转发给 JS。
- JS 侧按本地日期 00:00 分界统计，每个应用一条计数，更新当天笔记。

## 集成到宿主 APK（必做）

1. 在 `settings.gradle` 加入 `include ':leaf-notification-counter-native'`。
2. 确认 `build.gradle` 中 Capacitor 版本与宿主一致。
3. 在 `MainActivity.onCreate()` 注册插件：
   ```java
   registerPlugin(com.acme.leafnotificationcounter.NotificationCounterPlugin.class);
   ```
4. Manifest 会合并 `NotificationCaptureService` 声明；不要移除 `BIND_NOTIFICATION_LISTENER_SERVICE` 权限与 intent-filter。
5. JS 侧注入来源：
   ```ts
   import { notificationCounterPlugin, createCapacitorNotificationSource } from '@acme/leaf-notification-counter'
   await loadPlugin(ctx, notificationCounterPlugin, {
     source: createCapacitorNotificationSource(),
     selfPackage: '宿主包名',
   })
   ```
6. 用户点击面板中的“开启通知读取权限”后才调用 `openAccessSettings()`；不要静默请求或诱导。

## 失败与边界

- 未授予通知使用权时不产生任何事件；JS 侧不自动读取通知。
- 应用进程被杀或插件卸载期间的通知不会补录（没有持久化队列）。
- 持续通知默认过滤；同一包名不同 uid（多用户/工作资料）会分别记录到事件，但笔记按包名汇总。
- 通知正文可能含敏感信息；默认只在本地笔记中保留最近一条的摘要（最多 120 字）。

## 尚未验证

- 未执行 `./gradlew assembleDebug`。
- 未真机验证通知事件转发、权限检查、跳转设置、跨天重置、进程重启行为。
- 未验证厂商 ROM 对通知使用权和后台广播的限制。

这些必须在宿主 APK 与 Android 真机上单独验收，JS 测试不能替代。
