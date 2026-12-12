# LeafDateReminderNative（Android 原生适配器）

这是 JS 适配器 `createCapacitorSystemWriter()` 对应的 Android Capacitor 插件源码。**目前是“已编写的原生实现草案”，尚未在真机/APK 中编译和验收。**

## 能力

- `checkPermissions()` / `requestPermissions()`：日历读写、通知（Android 13+）、精确闹钟状态。
- `openExactAlarmSettings()`：精确闹钟属于特殊权限，只能跳转系统设置由用户开启。
- `addCalendarEvent()`：写入系统日历事件，并插入 `METHOD_ALARM` 提醒；description 内含来源（笔记/文件/文本 ID、名称、保存时间、原文摘录）。
- `deleteCalendarEvent()`：按事件 ID 删除。
- `setAlarm()`：用 `AlarmManager` 注册闹钟，到点由 `AlarmReceiver` 发系统通知。
- `cancelAlarm()`：取消闹钟。

## 集成到宿主 APK（必做）

1. 将本目录作为 module 加入宿主 Android 工程 `settings.gradle`：
   `include ':leaf-date-reminder-native'`
2. 确认 `build.gradle` 中 `implementation project(':capacitor-android')` 的版本与宿主一致。
3. 在宿主 `MainActivity.onCreate()` 中注册插件：
   ```java
   registerPlugin(com.acme.leafdatereminder.DateReminderPlugin.class);
   ```
4. 该 module 的 `AndroidManifest.xml` 会合并权限与 `AlarmReceiver`；确认宿主未移除这些权限。
5. JS 侧在加载插件时注入适配器：
   ```ts
   import { dateReminderPlugin, createCapacitorSystemWriter } from '@acme/leaf-date-reminder'
   await loadPlugin(ctx, dateReminderPlugin, { systemWriter: createCapacitorSystemWriter() })
   ```
6. 用户点击面板中的“启用系统日历/闹钟写入”后再调用 `ensurePermissions()`；不要在用户确认前请求权限。

## 失败与降级

- 原生插件未集成 → `isAvailable()` 为 false，插件只做应用内标注。
- 权限被拒 → 返回对应状态，不静默写入。
- 系统写入失败 → 应用内标注仍保留，并发出 `system-write-failed` 事件供界面提示。
- 精确闹钟未授权 → 退化为普通 `RTC_WAKEUP` 闹钟，精度不保证。

## 尚未验证

- 未做过 `./gradlew assembleDebug` 编译验证。
- 未做过真机写入/删除日历事件验证。
- 未做过 AlarmManager 到点通知验证。
- 未做过权限拒绝、撤回、Doze、设备重启后的行为验证。

这些内容需要在宿主 APK 与 Android 真机上单独验收，不能用 TS 测试代替。
