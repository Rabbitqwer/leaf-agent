package com.acme.leafapptimetracker;

import android.app.KeyguardManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * 由 AlarmManager 周期性唤醒：读取当前前台应用，只在“切换到另一个应用”时写入事件。
 * 后台服务本身不产生计时事件，因此后台运行不会被计入任何应用的使用时长。
 */
public class UsagePollReceiver extends BroadcastReceiver {
    private static final String TAG = "LeafAppTimeTracker";
    static final String ACTION_POLL = "com.acme.leafapptimetracker.POLL";

    @Override
    public void onReceive(Context context, Intent intent) {
        pollNow(context);
    }

    /** 立即采样一次；启用统计或调试时用。 */
    static void pollNow(Context context) {
        try {
            String packageName = currentForegroundPackage(context);
            String previous = EventStore.currentPackage(context);
            long now = System.currentTimeMillis();

            if (previous != null && !previous.equals(packageName)) {
                EventStore.append(context, makeEvent(previous, "background", now, context));
            }
            if (packageName != null && !packageName.equals(previous)) {
                EventStore.append(context, makeEvent(packageName, "foreground", now, context));
            }
            EventStore.setCurrentPackage(context, packageName);
        } catch (Throwable error) {
            Log.w(TAG, "poll failed", error);
        }
    }

    static String currentForegroundPackage(Context context) {
        try {
            PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (power != null && !power.isInteractive()) return null;
            KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
            if (keyguard != null && keyguard.isKeyguardLocked()) return null;

            UsageStatsManager usage = (UsageStatsManager) context.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usage == null) return null;
            long end = System.currentTimeMillis();

            // Prefer usage events: they tell us which activity is actually resumed.
            UsageEvents events = usage.queryEvents(end - 10 * 60 * 1000L, end);
            if (events != null) {
                UsageEvents.Event event = new UsageEvents.Event();
                String foreground = null;
                while (events.hasNextEvent()) {
                    events.getNextEvent(event);
                    int type = event.getEventType();
                    String pkg = event.getPackageName();
                    if (pkg == null) continue;
                    if (type == UsageEvents.Event.ACTIVITY_RESUMED
                            || type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                        foreground = pkg;
                    } else if (type == UsageEvents.Event.ACTIVITY_PAUSED
                            || type == UsageEvents.Event.MOVE_TO_BACKGROUND) {
                        if (pkg.equals(foreground)) foreground = null;
                    }
                }
                if (foreground != null) return foreground;
            }

            // Fallback for devices where usage events are sparse.
            java.util.List<UsageStats> stats = usage.queryUsageStats(
                    UsageStatsManager.INTERVAL_BEST, end - 10 * 60 * 1000L, end);
            if (stats == null || stats.isEmpty()) return null;
            UsageStats best = null;
            for (UsageStats item : stats) {
                if (item == null) continue;
                if (best == null || item.getLastTimeUsed() > best.getLastTimeUsed()) best = item;
            }
            return best == null ? null : best.getPackageName();
        } catch (Throwable ignored) {
            return null;
        }
    }

    static String appLabel(Context context, String packageName) {
        try {
            PackageManager pm = context.getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(packageName, 0);
            return pm.getApplicationLabel(info).toString();
        } catch (Throwable ignored) {
            return packageName;
        }
    }

    private static JSONObject makeEvent(String packageName, String state, long at, Context context) {
        JSONObject event = new JSONObject();
        try {
            event.put("packageName", packageName);
            event.put("appLabel", appLabel(context, packageName));
            event.put("state", state);
            event.put("at", at);
        } catch (JSONException ignored) {
            // 不会失败：所有值都是基础类型。
        }
        return event;
    }
}
