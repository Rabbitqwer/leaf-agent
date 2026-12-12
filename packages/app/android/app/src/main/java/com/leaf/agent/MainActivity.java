package com.leaf.agent;

import android.content.Intent;
import com.acme.leafapptimetracker.AppTimeTrackerPlugin;
import com.acme.leafdatereminder.DateReminderPlugin;
import com.acme.leafhealth.HealthPlugin;
import com.acme.leafnotificationcounter.NotificationCounterPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /**
     * Record SAF tree grants before Capacitor dispatches the result. The host
     * activity can be stopped and restarted while the system picker is open,
     * and the plugin callback must not be the only place that remembers it.
     */
    @Override public void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (resultCode == RESULT_OK && data != null && data.getData() != null) {
            SafFolderPlugin.rememberPickedTree(this, data.getData(), data.getFlags());
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(ShizukuNativePlugin.class);
        registerPlugin(VirtualScreenNativePlugin.class);
        registerPlugin(SecureStorageNativePlugin.class);
        registerPlugin(SafFolderPlugin.class);
        registerPlugin(AppTimeTrackerPlugin.class);
        registerPlugin(DateReminderPlugin.class);
        registerPlugin(NotificationCounterPlugin.class);
        registerPlugin(HealthPlugin.class);
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                android.webkit.WebView view = getBridge().getWebView();
                if (view == null) {
                    setEnabled(false);
                    try { getOnBackPressedDispatcher().onBackPressed(); }
                    finally { setEnabled(true); }
                    return;
                }
                view.evaluateJavascript("(window.__leafBack && window.__leafBack()) === true", value -> {
                    String result = value == null ? "" : value.trim();
                    if (result.equals("true") || result.equals("\"true\"")) return;
                    setEnabled(false);
                    try { getOnBackPressedDispatcher().onBackPressed(); }
                    finally { setEnabled(true); }
                });
            }
        });
    }
}
