package com.acme.leafnotificationcounter;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Capacitor 插件：把系统通知事件转发给 JS，并提供权限检查与设置入口。 */
@CapacitorPlugin(name = "LeafNotificationCounterNative")
public class NotificationCounterPlugin extends Plugin {

    private boolean receiverRegistered = false;

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            JSObject data = new JSObject();
            data.put("packageName", intent.getStringExtra("packageName"));
            data.put("appLabel", intent.getStringExtra("appLabel"));
            data.put("title", intent.getStringExtra("title"));
            data.put("text", intent.getStringExtra("text"));
            data.put("postedAt", intent.getLongExtra("postedAt", System.currentTimeMillis()));
            data.put("ongoing", intent.getBooleanExtra("ongoing", false));
            data.put("id", intent.getStringExtra("id"));
            data.put("uid", intent.getIntExtra("uid", -1));
            notifyListeners("notificationPosted", data);
        }
    };

    @Override
    public void load() {
        IntentFilter filter = new IntentFilter(NotificationCaptureService.ACTION_POSTED);
        if (Build.VERSION.SDK_INT >= 33) {
            getContext().registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            getContext().registerReceiver(receiver, filter);
        }
        receiverRegistered = true;
    }

    @Override
    protected void handleOnDestroy() {
        if (receiverRegistered) {
            try {
                getContext().unregisterReceiver(receiver);
            } catch (IllegalArgumentException ignored) {
                // 已被系统注销，忽略
            }
            receiverRegistered = false;
        }
    }

    @PluginMethod
    public void checkAccess(PluginCall call) {
        String enabled = Settings.Secure.getString(
                getContext().getContentResolver(), "enabled_notification_listeners");
        String expected = new ComponentName(getContext(), NotificationCaptureService.class).flattenToString();
        boolean granted = false;
        if (enabled != null) {
            for (String entry : enabled.split(":")) {
                if (entry.equalsIgnoreCase(expected)) {
                    granted = true;
                    break;
                }
            }
            // Some ROMs store the component with a different shorthand; fall back to contains.
            if (!granted) granted = enabled.contains(expected);
        }
        JSObject result = new JSObject();
        result.put("granted", granted);
        result.put("appPackage", getContext().getPackageName());
        call.resolve(result);
    }

    @PluginMethod
    public void openAccessSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (Exception error) {
            call.reject("OPEN_SETTINGS_FAILED", error.getMessage());
            return;
        }
        call.resolve();
    }
}
