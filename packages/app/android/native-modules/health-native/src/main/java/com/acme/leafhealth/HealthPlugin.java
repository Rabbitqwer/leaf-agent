package com.acme.leafhealth;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Capacitor 插件：LeafHealthNative
 * 读取本机计步传感器（TYPE_STEP_COUNTER，开机以来的累计步数），按本地日期
 * 维护“今日步数”基线。步数来自真实传感器；消耗与距离是按步数估算的参考值。
 * 其他指标（睡眠、血氧、血糖等）需要厂商设备或健康平台接入，本插件不伪造。
 */
@CapacitorPlugin(name = "LeafHealthNative", permissions = {
        @Permission(alias = "activity", strings = { Manifest.permission.ACTIVITY_RECOGNITION })
})
public class HealthPlugin extends Plugin {
    private static final String PREFS = "leaf_health_native";
    private static final String KEY_DATE = "date";
    private static final String KEY_STEPS = "steps";
    private static final String KEY_LAST_RAW = "last_raw";
    private static final String KEY_LAST_READ = "last_read";

    /**
     * MIUI keeps the authoritative walking history in its own provider
     * (`content://com.miui.providers.steps/item`, permission
     * `miui.permission.READ_STEPS` — normal, granted at install). The public
     * sensor API returns 0 to third-party apps on many MIUI builds, so prefer
     * this system history whenever it is readable.
     */
    private static final Uri MIUI_STEPS_URI = Uri.parse("content://com.miui.providers.steps/item");

    /**
     * Some MIUI builds hide the cumulative step counter from third-party apps
     * (TYPE_STEP_COUNTER keeps reporting 0 while the system still counts). The
     * step detector fires one event per detected step, so we count those as a
     * fallback while the app process is alive.
     */
    private volatile boolean tracking = false;
    private SensorEventListener trackingListener;

    private boolean activityGranted() {
        if (Build.VERSION.SDK_INT < 29) return true;
        return ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.ACTIVITY_RECOGNITION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasStepSensor() {
        SensorManager manager = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        return manager != null && manager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) != null;
    }

    private JSObject status() {
        JSObject result = new JSObject();
        result.put("granted", activityGranted());
        result.put("sensorAvailable", hasStepSensor());
        return result;
    }

    @PluginMethod
    public void checkAccess(PluginCall call) {
        call.resolve(status());
    }

    /**
     * The provider is MIUI's full walking-segment history (one row per
     * detected walk, with `_begin_time` epoch millis and `_steps`). Today's
     * total is the sum of segments that began after local midnight.
     */
    private long miuiTodaySteps() {
        Cursor cursor = null;
        try {
            long startOfToday = startOfLocalDay();
            cursor = getContext().getContentResolver().query(
                    MIUI_STEPS_URI,
                    new String[] { "_steps" },
                    "_begin_time >= ?",
                    new String[] { String.valueOf(startOfToday) },
                    null);
            if (cursor == null) return -1L;
            int stepsIndex = cursor.getColumnIndex("_steps");
            if (stepsIndex < 0) return -1L;
            long total = 0L;
            boolean any = false;
            while (cursor.moveToNext()) {
                long value = cursor.getLong(stepsIndex);
                if (value > 0L) {
                    total += value;
                    any = true;
                }
            }
            return any ? total : 0L;
        } catch (Throwable ignored) {
            return -1L;
        } finally {
            if (cursor != null) cursor.close();
        }
    }

    private long startOfLocalDay() {
        java.util.Calendar calendar = java.util.Calendar.getInstance();
        calendar.set(java.util.Calendar.HOUR_OF_DAY, 0);
        calendar.set(java.util.Calendar.MINUTE, 0);
        calendar.set(java.util.Calendar.SECOND, 0);
        calendar.set(java.util.Calendar.MILLISECOND, 0);
        return calendar.getTimeInMillis();
    }

    @PluginMethod
    public void read(PluginCall call) {
        if (!activityGranted()) {
            call.reject("PERMISSION_DENIED", "尚未授予身体活动权限");
            return;
        }
        long miui = miuiTodaySteps();
        if (miui >= 0L) {
            stopTrackingInternal();
            JSObject result = storeAbsoluteSteps(miui);
            result.put("source", "miui");
            result.put("counterRaw", 0L);
            result.put("detectorEvents", 0);
            result.put("tracking", false);
            call.resolve(result);
            return;
        }
        if (tracking) {
            // The detector is already counting; answer from the stored total
            // instead of opening another 2.5s sensor window.
            JSObject result = lastKnown();
            result.put("counterRaw", 0L);
            result.put("detectorEvents", 0);
            result.put("tracking", true);
            call.resolve(result);
            return;
        }
        SensorManager manager = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        Sensor counter = manager == null ? null : manager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
        Sensor detector = manager == null ? null : manager.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
        if (manager == null || (counter == null && detector == null)) {
            JSObject result = new JSObject();
            result.put("sensorAvailable", false);
            call.resolve(result);
            return;
        }

        final long[] counterRaw = { -1L };
        final int[] detectorEvents = { 0 };
        final boolean[] settled = { false };
        final Handler handler = new Handler(Looper.getMainLooper());
        SensorEventListener listener = new SensorEventListener() {
            @Override public void onSensorChanged(SensorEvent event) {
                if (event.sensor.getType() == Sensor.TYPE_STEP_COUNTER) {
                    counterRaw[0] = Math.round(event.values[0]);
                } else if (event.sensor.getType() == Sensor.TYPE_STEP_DETECTOR) {
                    detectorEvents[0] += 1;
                }
            }

            @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {
                // no-op
            }
        };
        if (counter != null) manager.registerListener(listener, counter, SensorManager.SENSOR_DELAY_UI, 0, handler);
        if (detector != null) manager.registerListener(listener, detector, SensorManager.SENSOR_DELAY_UI, 0, handler);
        handler.postDelayed(() -> {
            if (settled[0]) return;
            settled[0] = true;
            manager.unregisterListener(listener);
            resolveRead(call, counterRaw[0], detectorEvents[0]);
        }, 2500L);
    }

    private void resolveRead(PluginCall call, long counterRaw, int detectorEvents) {
        JSObject result;
        if (counterRaw > 0L) {
            // The cumulative counter is authoritative when the ROM exposes it.
            result = updateBaseline(counterRaw);
        } else if (!tracking && detectorEvents > 0) {
            result = addDetectorSteps(detectorEvents);
        } else {
            result = lastKnown();
        }
        result.put("counterRaw", counterRaw);
        result.put("detectorEvents", detectorEvents);
        result.put("tracking", tracking);
        call.resolve(result);
    }

    /**
     * Count step-detector events while the app process is alive. Used as the
     * fallback when the cumulative counter is hidden (MIUI).
     */
    @PluginMethod
    public void startTracking(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", activityGranted());
        if (!activityGranted()) {
            call.resolve(result);
            return;
        }
        SensorManager manager = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        Sensor detector = manager == null ? null : manager.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
        if (manager != null && detector != null && !tracking) {
            final Handler handler = new Handler(Looper.getMainLooper());
            SensorEventListener listener = new SensorEventListener() {
                @Override public void onSensorChanged(SensorEvent event) {
                    JSObject snapshot = addDetectorSteps(1);
                    notifyListeners("step", snapshot);
                }

                @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {
                    // no-op
                }
            };
            manager.registerListener(listener, detector, SensorManager.SENSOR_DELAY_NORMAL, 0, handler);
            trackingListener = listener;
            tracking = true;
        }
        result.put("tracking", tracking);
        result.put("steps", todaySteps());
        call.resolve(result);
    }

    @PluginMethod
    public void stopTracking(PluginCall call) {
        stopTrackingInternal();
        call.resolve(new JSObject());
    }

    private void stopTrackingInternal() {
        if (!tracking) return;
        SensorManager manager = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        if (manager != null && trackingListener != null) manager.unregisterListener(trackingListener);
        trackingListener = null;
        tracking = false;
    }

    @Override
    protected void handleOnDestroy() {
        stopTrackingInternal();
        super.handleOnDestroy();
    }

    /** Persist an authoritative total for today (MIUI provider). */
    private synchronized JSObject storeAbsoluteSteps(long steps) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        prefs.edit()
                .putString(KEY_DATE, today)
                .putLong(KEY_STEPS, Math.max(0L, steps))
                .putLong(KEY_LAST_READ, System.currentTimeMillis())
                .apply();
        return payload(Math.max(0L, steps));
    }

    /** Increment today's step total by detector events and persist it. */
    private synchronized JSObject addDetectorSteps(long delta) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        String storedDate = prefs.getString(KEY_DATE, "");
        long steps = today.equals(storedDate) ? prefs.getLong(KEY_STEPS, 0L) : 0L;
        steps += Math.max(0L, delta);
        prefs.edit()
                .putString(KEY_DATE, today)
                .putLong(KEY_STEPS, steps)
                .putLong(KEY_LAST_READ, System.currentTimeMillis())
                .apply();
        return payload(steps);
    }

    private long todaySteps() {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        String storedDate = prefs.getString(KEY_DATE, "");
        return today.equals(storedDate) ? prefs.getLong(KEY_STEPS, 0L) : 0L;
    }

    private JSObject updateBaseline(long raw) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        String storedDate = prefs.getString(KEY_DATE, "");
        long storedSteps = prefs.getLong(KEY_STEPS, 0L);
        long lastRaw = prefs.getLong(KEY_LAST_RAW, -1L);

        long steps;
        if (!today.equals(storedDate) || lastRaw < 0L) {
            steps = 0L;
        } else if (raw < lastRaw) {
            // Device rebooted: the counter restarted, keep what was already counted.
            steps = storedSteps;
        } else {
            steps = storedSteps + Math.max(0L, raw - lastRaw);
        }

        prefs.edit()
                .putString(KEY_DATE, today)
                .putLong(KEY_STEPS, steps)
                .putLong(KEY_LAST_RAW, raw)
                .putLong(KEY_LAST_READ, System.currentTimeMillis())
                .apply();
        return payload(steps);
    }

    private JSObject lastKnown() {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        String storedDate = prefs.getString(KEY_DATE, "");
        long steps = today.equals(storedDate) ? prefs.getLong(KEY_STEPS, 0L) : 0L;
        JSObject result = payload(steps);
        result.put("stale", !today.equals(storedDate));
        return result;
    }

    private JSObject payload(long steps) {
        JSObject result = new JSObject();
        result.put("sensorAvailable", true);
        result.put("steps", steps);
        // Reference estimates only; the UI labels them as such.
        result.put("distanceMeters", Math.round(steps * 0.7));
        result.put("calories", Math.round(steps * 0.04));
        result.put("updatedAt", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US)
                .format(new Date()));
        return result;
    }
}
