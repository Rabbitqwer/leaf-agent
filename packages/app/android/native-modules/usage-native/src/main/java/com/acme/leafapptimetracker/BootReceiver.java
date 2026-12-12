package com.acme.leafapptimetracker;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 设备重启后重新注册轮询；不会自动开启任何权限。 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())
                && EventStore.isPollingEnabled(context)) {
            EventStore.setPollingArmed(context, false);
            AppTimeTrackerPlugin.schedulePolling(context);
        }
    }
}
