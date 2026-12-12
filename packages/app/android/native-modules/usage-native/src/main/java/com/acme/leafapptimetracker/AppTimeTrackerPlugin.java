package com.acme.leafapptimetracker;

import android.Manifest;
import android.app.AlarmManager;
import android.app.AppOpsManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Build;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/**
 * Capacitor 插件：LeafAppTimeTrackerNative
 * 通过系统“使用情况访问权限”读取前台应用变化，并在阈值达到时发系统通知栏提醒。
 * 注意：本模块必须随宿主 APK 一起编译；仅注册 JS 服务不会安装原生代码或授予权限。
 */
@CapacitorPlugin(name = "LeafAppTimeTrackerNative", permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class AppTimeTrackerPlugin extends Plugin {
    private static final String CHANNEL_ID = "leaf_app_time_limits";
    private static final long POLL_INTERVAL_MS = 60_000L;

    private boolean usageAccessGranted() {
        try {
            Context context = getContext();
            AppOpsManager appOps = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return false;
            int mode;
            if (Build.VERSION.SDK_INT >= 29) {
                mode = appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                        Process.myUid(), context.getPackageName());
            } else {
                //noinspection deprecation
                mode = appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                        Process.myUid(), context.getPackageName());
            }
            if (mode == AppOpsManager.MODE_DEFAULT) {
                return ActivityCompat.checkSelfPermission(context, Manifest.permission.PACKAGE_USAGE_STATS)
                        == PackageManager.PERMISSION_GRANTED;
            }
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean notificationsGranted() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject permissionResult() {
        JSObject result = new JSObject();
        result.put("usageStats", usageAccessGranted());
        result.put("notifications", notificationsGranted());
        result.put("appPackage", getContext().getPackageName());
        return result;
    }

    @PluginMethod
    public void checkAccess(PluginCall call) {
        call.resolve(permissionResult());
    }

    @PluginMethod
    public void openAccessSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Throwable error) {
            call.reject("OPEN_SETTINGS_FAILED", error.getMessage());
        }
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || notificationsGranted()) {
            call.resolve(permissionResult());
            return;
        }
        requestPermissionForAlias("notifications", call, "onNotificationsPermission");
    }

    @PermissionCallback
    private void onNotificationsPermission(PluginCall call) {
        call.resolve(permissionResult());
    }

    /** Aggregate foreground time from UsageEvents for an exact local-day window. */
    @PluginMethod
    public void queryUsage(PluginCall call) {
        if (!usageAccessGranted()) {
            call.reject("USAGE_ACCESS_DENIED", "用户尚未在系统设置中开启使用情况访问权限");
            return;
        }
        long to = System.currentTimeMillis();
        Long from = call.getLong("from");
        long start = from == null ? to - 24L * 60L * 60L * 1000L : from;
        if (start >= to) {
            call.reject("INVALID_ARGUMENT", "开始时间必须早于当前时间");
            return;
        }
        try {
            UsageStatsManager usage = (UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
            if (usage == null) {
                call.reject("UNAVAILABLE", "系统使用情况服务不可用");
                return;
            }
            Map<String, Long> totals = new HashMap<>();
            Map<String, java.util.List<long[]>> segments = new HashMap<>();
            String last = null;
            long lastAt = start;
            UsageEvents events = usage.queryEvents(start, to);
            UsageEvents.Event event = new UsageEvents.Event();
            while (events != null && events.hasNextEvent()) {
                events.getNextEvent(event);
                int type = event.getEventType();
                String pkg = event.getPackageName();
                long at = event.getTimeStamp();
                boolean opened = type == UsageEvents.Event.ACTIVITY_RESUMED
                        || type == UsageEvents.Event.MOVE_TO_FOREGROUND;
                boolean closed = type == UsageEvents.Event.ACTIVITY_PAUSED
                        || type == UsageEvents.Event.MOVE_TO_BACKGROUND;
                boolean screenOff = type == UsageEvents.Event.SCREEN_NON_INTERACTIVE
                        || type == UsageEvents.Event.DEVICE_SHUTDOWN
                        || type == UsageEvents.Event.KEYGUARD_SHOWN;
                if (opened && pkg != null) {
                    if (last != null) close(totals, segments, last, lastAt, at);
                    last = pkg;
                    lastAt = at;
                } else if (closed && last != null && pkg != null && pkg.equals(last)) {
                    close(totals, segments, last, lastAt, at);
                    last = null;
                    lastAt = at;
                } else if (screenOff && last != null) {
                    close(totals, segments, last, lastAt, at);
                    last = null;
                    lastAt = at;
                }
            }
            if (last != null) close(totals, segments, last, lastAt, to);

            JSONArray apps = new JSONArray();
            for (Map.Entry<String, Long> entry : totals.entrySet()) {
                long total = Math.max(0L, entry.getValue());
                if (total < 1000L) continue;
                JSONObject app = new JSONObject();
                app.put("packageName", entry.getKey());
                app.put("appLabel", UsagePollReceiver.appLabel(getContext(), entry.getKey()));
                app.put("totalMs", total);
                java.util.List<long[]> list = segments.get(entry.getKey());
                if (list != null && !list.isEmpty()) {
                    JSONArray spans = new JSONArray();
                    int begin = Math.max(0, list.size() - 60);
                    for (int index = begin; index < list.size(); index++) {
                        long[] span = list.get(index);
                        JSONArray pair = new JSONArray();
                        pair.put(span[0]);
                        pair.put(span[1]);
                        spans.put(pair);
                    }
                    app.put("segments", spans);
                }
                apps.put(app);
            }
            JSObject result = new JSObject();
            result.put("apps", apps);
            call.resolve(result);
        } catch (Throwable error) {
            call.reject("QUERY_FAILED", error.getMessage());
        }
    }

    private static void close(
            Map<String, Long> totals,
            Map<String, java.util.List<long[]>> segments,
            String packageName,
            long start,
            long end) {
        if (end <= start) return;
        Long previous = totals.get(packageName);
        totals.put(packageName, (previous == null ? 0L : previous) + (end - start));
        java.util.List<long[]> list = segments.get(packageName);
        if (list == null) {
            list = new java.util.ArrayList<>();
            segments.put(packageName, list);
        }
        list.add(new long[] { start, end });
    }

    @PluginMethod
    public void getEvents(PluginCall call) {
        JSObject result = new JSObject();
        result.put("events", EventStore.drain(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void startPolling(PluginCall call) {
        if (!usageAccessGranted()) {
            call.reject("USAGE_ACCESS_DENIED", "用户尚未在系统设置中开启使用情况访问权限");
            return;
        }
        EventStore.setPollingEnabled(getContext(), true);
        UsagePollReceiver.pollNow(getContext());
        schedulePolling(getContext());
        call.resolve();
    }

    @PluginMethod
    public void stopPolling(PluginCall call) {
        EventStore.setPollingEnabled(getContext(), false);
        stopPolling(getContext());
        call.resolve();
    }

    @PluginMethod
    public void notifyThreshold(PluginCall call) {
        if (!notificationsGranted()) {
            call.reject("NOTIFICATION_DENIED", "未获得通知栏权限");
            return;
        }
        String packageName = call.getString("packageName", "");
        String label = call.getString("label", packageName);
        int threshold = call.getInt("threshold", 0);
        if (packageName.isEmpty() || threshold <= 0) {
            call.reject("INVALID_ARGUMENT", "缺少 packageName 或 threshold");
            return;
        }
        NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            call.reject("NO_NOTIFICATION_SERVICE", "系统通知服务不可用");
            return;
        }
        createChannel(manager);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(getContext(), CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("应用使用时长提醒")
                .setContentText(label + " 今日前台使用已达 " + threshold + " 小时")
                .setStyle(new NotificationCompat.BigTextStyle().bigText(
                        label + "（" + packageName + "）今日前台使用时长已达 " + threshold + " 小时。"))
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH);

        int id = 1000 + threshold * 100 + Math.abs(packageName.hashCode() % 100);
        manager.notify(id, builder.build());

        JSObject result = new JSObject();
        result.put("id", id);
        call.resolve(result);
    }

    private void createChannel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "应用使用时长提醒", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("达到每日 3/5/8 小时阈值时提醒");
        manager.createNotificationChannel(channel);
    }

    /** 注册 60 秒周期的后台轮询；Doze 下可能被系统延迟，见 README 说明。 */
    static void schedulePolling(Context context) {
        if (EventStore.isPollingArmed(context)) return;
        Intent intent = new Intent(context, UsagePollReceiver.class);
        intent.setAction(UsagePollReceiver.ACTION_POLL);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pending = PendingIntent.getBroadcast(context, 1001, intent, flags);
        AlarmManager alarm = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarm == null) return;
        alarm.setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + POLL_INTERVAL_MS, POLL_INTERVAL_MS, pending);
        EventStore.setPollingArmed(context, true);
    }

    static void stopPolling(Context context) {
        Intent intent = new Intent(context, UsagePollReceiver.class);
        intent.setAction(UsagePollReceiver.ACTION_POLL);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pending = PendingIntent.getBroadcast(context, 1001, intent, flags);
        AlarmManager alarm = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarm != null) alarm.cancel(pending);
        EventStore.setPollingArmed(context, false);
    }

    @Override
    public void load() {
        // WebView/进程重启后旧的 PendingIntent 可能已失效，允许重新注册。
        EventStore.setPollingArmed(getContext(), false);
    }
}
