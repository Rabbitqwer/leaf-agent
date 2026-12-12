package com.acme.leafdatereminder;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.CalendarContract;
import android.provider.Settings;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.TimeZone;

/**
 * Capacitor 插件：LeafDateReminderNative
 * 提供系统日历事件/提醒与 AlarmManager 闹钟写入。
 * 注意：本文件需要随宿主 APK 一起编译；仅注册 JS 服务不会安装原生代码或授予权限。
 */
@CapacitorPlugin(name = "LeafDateReminderNative", permissions = {
        @Permission(alias = "calendar", strings = {
                Manifest.permission.READ_CALENDAR,
                Manifest.permission.WRITE_CALENDAR
        }),
        @Permission(alias = "notifications", strings = {
                Manifest.permission.POST_NOTIFICATIONS
        })
})
public class DateReminderPlugin extends Plugin {

    private static final String TAG = "LeafDateReminderNative";

    private String permissionState(String permission) {
        if (ActivityCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED) {
            return "granted";
        }
        return "prompt";
    }

    private boolean canScheduleExactAlarms() {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager manager = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
        return manager != null && manager.canScheduleExactAlarms();
    }

    private JSObject permissionResult() {
        JSObject result = new JSObject();
        result.put("calendar", permissionState(Manifest.permission.WRITE_CALENDAR));
        result.put("notifications", Build.VERSION.SDK_INT < 33
                ? "granted"
                : permissionState(Manifest.permission.POST_NOTIFICATIONS));
        result.put("alarm", canScheduleExactAlarms() ? "granted" : "prompt");
        return result;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permissionResult());
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        requestPermissionForAlias("calendar", call, "calendarPermissionCallback");
    }

    @PermissionCallback
    private void calendarPermissionCallback(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAlias("notifications", call, "notificationsPermissionCallback");
        } else {
            call.resolve(permissionResult());
        }
    }

    @PermissionCallback
    private void notificationsPermissionCallback(PluginCall call) {
        call.resolve(permissionResult());
    }

    /** 精确闹钟属于特殊权限，需在系统设置中授权，无法作为普通运行时权限请求。 */
    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 31 && !canScheduleExactAlarms()) {
            Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            try {
                getContext().startActivity(intent);
            } catch (Exception error) {
                call.reject("OPEN_SETTINGS_FAILED", error.getMessage());
                return;
            }
        }
        call.resolve();
    }

    private long getDefaultCalendarId() {
        ContentResolver resolver = getContext().getContentResolver();
        String[] projection = new String[]{CalendarContract.Calendars._ID};
        String selection = CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL + " >= "
                + CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR;
        Cursor cursor = resolver.query(CalendarContract.Calendars.CONTENT_URI, projection, selection, null, null);
        try {
            if (cursor != null && cursor.moveToFirst()) {
                return cursor.getLong(0);
            }
        } finally {
            if (cursor != null) cursor.close();
        }
        return -1;
    }

    @PluginMethod
    public void addCalendarEvent(PluginCall call) {
        if (ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.WRITE_CALENDAR)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("PERMISSION_DENIED", "缺少 WRITE_CALENDAR 权限");
            return;
        }
        Long start = call.getLong("start");
        if (start == null) {
            call.reject("INVALID_ARGUMENT", "缺少 start");
            return;
        }
        long end = call.getLong("end", start + 30L * 60L * 1000L);
        long calendarId = getDefaultCalendarId();
        if (calendarId < 0) {
            call.reject("NO_CALENDAR", "设备没有可写日历");
            return;
        }

        ContentValues event = new ContentValues();
        event.put(CalendarContract.Events.CALENDAR_ID, calendarId);
        event.put(CalendarContract.Events.TITLE, call.getString("title", "提醒"));
        event.put(CalendarContract.Events.DESCRIPTION, call.getString("description", ""));
        event.put(CalendarContract.Events.DTSTART, start);
        event.put(CalendarContract.Events.DTEND, end);
        event.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());

        Uri uri = getContext().getContentResolver().insert(CalendarContract.Events.CONTENT_URI, event);
        if (uri == null) {
            call.reject("INSERT_FAILED", "日历事件写入失败");
            return;
        }
        long eventId = ContentUris.parseId(uri);

        ContentValues reminder = new ContentValues();
        reminder.put(CalendarContract.Reminders.EVENT_ID, eventId);
        reminder.put(CalendarContract.Reminders.MINUTES, 0);
        reminder.put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALARM);
        getContext().getContentResolver().insert(CalendarContract.Reminders.CONTENT_URI, reminder);

        JSObject result = new JSObject();
        result.put("id", String.valueOf(eventId));
        call.resolve(result);
    }

    @PluginMethod
    public void deleteCalendarEvent(PluginCall call) {
        String id = call.getString("id");
        if (id == null) {
            call.reject("INVALID_ARGUMENT", "缺少 id");
            return;
        }
        int deleted = getContext().getContentResolver().delete(
                ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, Long.parseLong(id)),
                null, null);
        JSObject result = new JSObject();
        result.put("removed", deleted > 0);
        call.resolve(result);
    }

    private PendingIntent alarmIntent(String requestCode, String title, String description) {
        Intent intent = new Intent(getContext(), AlarmReceiver.class);
        intent.putExtra("title", title);
        intent.putExtra("description", description);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(getContext(), requestCode.hashCode(), intent, flags);
    }

    @PluginMethod
    public void setAlarm(PluginCall call) {
        Long triggerAt = call.getLong("triggerAt");
        if (triggerAt == null) {
            call.reject("INVALID_ARGUMENT", "缺少 triggerAt");
            return;
        }
        String requestCode = call.getString("requestCode", String.valueOf(System.currentTimeMillis()));
        String title = call.getString("title", "提醒");
        String description = call.getString("description", "");
        PendingIntent pendingIntent = alarmIntent(requestCode, title, description);
        AlarmManager manager = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
        if (manager == null) {
            call.reject("UNAVAILABLE", "系统闹钟服务不可用");
            return;
        }
        if (Build.VERSION.SDK_INT >= 31 && manager.canScheduleExactAlarms()) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
        } else {
            manager.set(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
        }
        JSObject result = new JSObject();
        result.put("id", requestCode);
        call.resolve(result);
    }

    @PluginMethod
    public void cancelAlarm(PluginCall call) {
        String id = call.getString("id");
        if (id == null) {
            call.reject("INVALID_ARGUMENT", "缺少 id");
            return;
        }
        AlarmManager manager = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
        if (manager != null) manager.cancel(alarmIntent(id, "", ""));
        JSObject result = new JSObject();
        result.put("removed", true);
        call.resolve(result);
    }
}
