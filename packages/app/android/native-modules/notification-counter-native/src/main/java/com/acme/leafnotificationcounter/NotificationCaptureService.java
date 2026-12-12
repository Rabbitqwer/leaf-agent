package com.acme.leafnotificationcounter;

import android.app.Notification;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/** 系统通知监听服务：把通知元信息广播给本应用的 Capacitor 插件。 */
public class NotificationCaptureService extends NotificationListenerService {

    public static final String ACTION_POSTED =
            "com.acme.leafnotificationcounter.NOTIFICATION_POSTED";

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null || sbn.getNotification() == null) return;
        String packageName = sbn.getPackageName();
        if (packageName == null || packageName.isEmpty()) return;

        String appLabel = packageName;
        try {
            ApplicationInfo info = getPackageManager().getApplicationInfo(packageName, 0);
            appLabel = getPackageManager().getApplicationLabel(info).toString();
        } catch (Exception ignored) {
            // 系统应用或已卸载应用可能取不到标签，退回包名
        }

        Notification notification = sbn.getNotification();
        String title = "";
        String text = "";
        try {
            Object titleValue = notification.extras.get(Notification.EXTRA_TITLE);
            if (titleValue != null) title = titleValue.toString();
            Object textValue = notification.extras.get(Notification.EXTRA_TEXT);
            if (textValue != null) text = textValue.toString();
        } catch (Exception ignored) {
            // 某些通知的 extras 不可读，留空由 JS 侧处理
        }

        Intent broadcast = new Intent(ACTION_POSTED);
        broadcast.setPackage(getApplicationContext().getPackageName());
        broadcast.putExtra("packageName", packageName);
        broadcast.putExtra("appLabel", appLabel);
        broadcast.putExtra("title", title);
        broadcast.putExtra("text", text);
        broadcast.putExtra("postedAt", sbn.getPostTime());
        broadcast.putExtra("ongoing", sbn.isOngoing());
        broadcast.putExtra("id", String.valueOf(sbn.getId()));
        broadcast.putExtra("uid", sbn.getUid());
        // setPackage 已把广播限制在本应用内，不需要额外权限。
        sendBroadcast(broadcast);
    }
}
