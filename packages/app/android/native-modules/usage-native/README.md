# Android 原生适配器（0.2.0 版本）

这个目录包含 Android 原生模块源码，**尚未在 APK 中编译，也未做真机验收**。仅把 JS 插件注册进宿主不会安装原生代码，也不会授予任何权限。

## 模块做什么

- `AppTimeTrackerPlugin.java`：Capacitor 插件 `LeafAppTimeTrackerNative`
  - `checkAccess()`：检查使用情况访问权限与通知权限；
  - `openAccessSettings()`：跳转到系统“使用情况访问”设置页（由用户手动开启）；
  - `requestNotifications()`：Android 13+ 申请通知栏权限；
  - `getEvents()`：拉取原生层记录的前台变化事件并清空队列；
  - `startPolling()` / `stopPolling()`：注册/取消 60 秒周期轮询；
  - `notifyThreshold()`：在阈值达到时发系统通知栏提醒。
- `UsagePollReceiver.java`：用 `UsageStatsManager` 查询最近使用的应用；只有发生切换时才写入 `foreground` / `background` 事件，后台运行本身不产生计时。
- `EventStore.java`：把事件队列存入 SharedPreferences，避免 WebView 暂停时丢失前台区间。
- `BootReceiver.java`：设备重启后重新注册轮询。

## 宿主 APK 集成步骤

1. 把 `usage-native` 目录作为 Android Library module 加入宿主工程。
2. 在 `settings.gradle` 中 `include ':usage-native'`，宿主 app 的 `build.gradle` 中 `implementation project(':usage-native')`。
3. 确认 Capacitor Android 版本与本模块一致（当前按 Capacitor 4/5 的 `Plugin` API 编写）。
4. 合并 `AndroidManifest.xml` 中的权限与 receiver 到宿主 manifest。
5. 在 `MainActivity` 的 `onCreate` 中注册插件：`registerPlugin(AppTimeTrackerPlugin.class);`。
6. JS 侧注入来源与通知出口：

```ts
import {
  appTimeTrackerPlugin,
  createCapacitorForegroundSource,
  createCapacitorNotifier,
} from '@acme/leaf-app-time-tracker'

await loadPlugin(ctx, appTimeTrackerPlugin, {
  source: createCapacitorForegroundSource(),
  notifier: createCapacitorNotifier(),
})
```

7. 用户主动安装插件后，在面板中点击“前往开启”跳转到系统设置打开“使用情况访问”；Android 13+ 还需允许通知。插件不会静默开启权限。
8. 权限就绪后调用原生 `startPolling()`；卸载时调用 `stopPolling()`。

## 精度与已知限制

- 轮询间隔为 60 秒，短于 1 分钟的应用切换可能漏计或合并；这是省电与准确性之间的折中。
- Doze / 低电耗模式可能延迟 `AlarmManager` 任务；前台区间按“上一次事件到下一次事件”结算，恢复后仍可补算，但边界会有误差。
- `PACKAGE_USAGE_STATS` 是保护性权限，无法由应用自行授予，必须由用户在系统设置中开启。
- 本模块只记录应用包名、显示名称、前后台状态与切换时间；不读取通知正文或应用内容。
- 通知在锁屏上的显示行为取决于用户系统设置。

## 真机验收清单（未执行）

- [ ] `./gradlew assembleDebug` 编译通过；
- [ ] 首次安装后检查权限状态为未授予，统计不会自动开始；
- [ ] 用户手动开启使用情况访问后，切换应用能产生前台/后台事件；
- [ ] 前台使用 3/5/8 小时分别触发系统通知栏提醒，同一阈值当天不重复；
- [ ] 后台运行本应用时不计入任何被统计应用；
- [ ] 设置“仅统计”和“排除”后统计结果符合预期；
- [ ] 撤回权限后不再产生新事件；
- [ ] 设备重启后轮询自动恢复；
- [ ] Android 13+ 拒绝通知权限时不崩溃，且不影响本地统计。

在上述项目完成之前，不能把本模块当作已经验证可用的系统级能力。
