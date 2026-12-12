package com.acme.leafapptimetracker;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** 把前台变化事件持久化到 SharedPreferences，供 WebView 侧增量拉取。 */
final class EventStore {
    private static final String PREF_NAME = "leaf_app_time_tracker_events";
    private static final String KEY_QUEUE = "queue";
    private static final String KEY_CURRENT = "current_package";
    private static final String KEY_POLLING = "polling_enabled";
    private static final String KEY_ARMED = "polling_armed";
    private static final int MAX_EVENTS = 500;

    private EventStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    static synchronized void append(Context context, JSONObject event) {
        SharedPreferences p = prefs(context);
        JSONArray queue;
        try {
            String raw = p.getString(KEY_QUEUE, "[]");
            queue = new JSONArray(raw);
        } catch (JSONException e) {
            queue = new JSONArray();
        }
        if (queue.length() >= MAX_EVENTS) {
            JSONArray trimmed = new JSONArray();
            for (int i = queue.length() - MAX_EVENTS + 1; i < queue.length(); i++) {
                trimmed.put(queue.opt(i));
            }
            queue = trimmed;
        }
        queue.put(event);
        p.edit().putString(KEY_QUEUE, queue.toString()).apply();
    }

    static synchronized JSONArray drain(Context context) {
        SharedPreferences p = prefs(context);
        JSONArray queue;
        try {
            queue = new JSONArray(p.getString(KEY_QUEUE, "[]"));
        } catch (JSONException e) {
            queue = new JSONArray();
        }
        p.edit().putString(KEY_QUEUE, "[]").apply();
        return queue;
    }

    static synchronized String currentPackage(Context context) {
        return prefs(context).getString(KEY_CURRENT, null);
    }

    static synchronized void setCurrentPackage(Context context, String packageName) {
        prefs(context).edit().putString(KEY_CURRENT, packageName).apply();
    }

    static boolean isPollingEnabled(Context context) {
        return prefs(context).getBoolean(KEY_POLLING, false);
    }

    static void setPollingEnabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_POLLING, enabled).apply();
    }

    static boolean isPollingArmed(Context context) {
        return prefs(context).getBoolean(KEY_ARMED, false);
    }

    static void setPollingArmed(Context context, boolean armed) {
        prefs(context).edit().putBoolean(KEY_ARMED, armed).apply();
    }
}
