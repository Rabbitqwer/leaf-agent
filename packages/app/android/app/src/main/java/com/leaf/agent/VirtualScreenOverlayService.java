package com.leaf.agent;

/*
 * Portions of the virtual-display, input and OCR approach are derived from Mika
 * (https://github.com/wangzan101/Mika), Copyright 2026 wangzan101,
 * licensed under the Apache License 2.0. See licenses/THIRD_PARTY_NOTICES.md.
 */

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * A small, draggable, always-on-top window that mirrors the virtual display.
 * Frames come from the same binder as the assistant panel, but the overlay
 * lives in the app process and keeps running while the user is in other apps.
 */
public final class VirtualScreenOverlayService extends Service {
    /** Implemented by {@link VirtualScreenNativePlugin}; null while the plugin is not loaded. */
    public interface Host {
        boolean isRunning();
        int[] size();
        byte[] frame();
        void tap(int x, int y);
        void swipe(int x1, int y1, int x2, int y2, int duration);
        void back();
        void stopDisplay();
    }

    private static volatile Host host;
    private static final String CHANNEL = "leaf-virtual-screen";
    private static final int NOTIFICATION_ID = 7001;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService poller = Executors.newSingleThreadScheduledExecutor();
    private final ScheduledExecutorService input = Executors.newSingleThreadScheduledExecutor();
    private WindowManager windowManager;
    private LinearLayout root;
    private ImageView image;
    private TextView status;
    private WindowManager.LayoutParams params;
    private Bitmap current;
    private volatile boolean stopped;
    private int displayWidth = 720;
    private int displayHeight = 1280;
    private boolean large;
    private float downRawX, downRawY;
    private int startX, startY;
    private float touchDownX, touchDownY;
    private long touchDownAt;

    public static void setHost(Host value) {
        host = value;
    }

    @Override public void onCreate() {
        super.onCreate();
        startForegroundNotification();
        createWindow();
        poller.scheduleWithFixedDelay(this::pollFrame, 0, 120, TimeUnit.MILLISECONDS);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_NOT_STICKY;
    }

    @Override public IBinder onBind(Intent intent) {
        return null;
    }

    @Override public void onDestroy() {
        stopped = true;
        poller.shutdownNow();
        input.shutdownNow();
        main.removeCallbacksAndMessages(null);
        if (root != null && windowManager != null) {
            try { windowManager.removeView(root); } catch (Throwable ignored) {}
        }
        if (current != null && !current.isRecycled()) current.recycle();
        current = null;
        stopForeground(true);
        super.onDestroy();
    }

    private void startForegroundNotification() {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "虚拟屏悬浮窗", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("在其它应用上方显示 Leaf 虚拟屏");
            manager.createNotificationChannel(channel);
            builder = new Notification.Builder(this, CHANNEL);
        } else {
            builder = new Notification.Builder(this);
        }
        Notification notification = builder
            .setContentTitle("Leaf 虚拟屏")
            .setContentText("悬浮窗正在显示后台虚拟屏")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setOngoing(true)
            .build();
        startForeground(NOTIFICATION_ID, notification);
    }

    private void createWindow() {
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(8), dp(7), dp(8), dp(7));
        GradientDrawable background = new GradientDrawable();
        background.setColor(0xE6161A20);
        background.setCornerRadius(dp(14));
        root.setBackground(background);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) root.setElevation(dp(10));

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = new TextView(this);
        title.setText("Leaf 虚拟屏");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        title.setTypeface(null, Typeface.BOLD);
        status = new TextView(this);
        status.setText("准备中…");
        status.setTextColor(0xFFB8C4D4);
        status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        status.setPadding(dp(6), 0, 0, 0);
        header.addView(title, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        header.addView(status, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        header.setOnTouchListener(new DragTouch());
        root.addView(header);

        image = new ImageView(this);
        image.setScaleType(ImageView.ScaleType.FIT_CENTER);
        image.setBackgroundColor(Color.BLACK);
        LinearLayout.LayoutParams imageParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(large ? 360 : 240));
        imageParams.topMargin = dp(5);
        root.addView(image, imageParams);
        image.setOnTouchListener(new FeedTouch());

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        addButton(buttons, "返回", () -> runInput(() -> {
            Host value = host;
            if (value != null) value.back();
        }));
        addButton(buttons, "放大", () -> {
            large = !large;
            LinearLayout.LayoutParams next = (LinearLayout.LayoutParams) image.getLayoutParams();
            next.height = dp(large ? 360 : 240);
            image.setLayoutParams(next);
            WindowManager.LayoutParams window = params;
            window.width = dp(large ? 230 : 150);
            window.height = WindowManager.LayoutParams.WRAP_CONTENT;
            try { windowManager.updateViewLayout(root, window); } catch (Throwable ignored) {}
        });
        addButton(buttons, "停止", () -> runInput(() -> {
            Host value = host;
            if (value != null) value.stopDisplay();
            main.post(this::stopSelf);
        }));
        addButton(buttons, "关闭", this::stopSelf);
        root.addView(buttons);

        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;
        params = new WindowManager.LayoutParams(
            dp(150),
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = dp(12);
        params.y = dp(150);
        try {
            windowManager.addView(root, params);
        } catch (Throwable error) {
            stopSelf();
        }
    }

    private void addButton(LinearLayout row, String text, Runnable action) {
        TextView button = new TextView(this);
        button.setText(text);
        button.setTextColor(Color.WHITE);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        button.setGravity(Gravity.CENTER);
        button.setPadding(dp(4), dp(5), dp(4), dp(5));
        GradientDrawable background = new GradientDrawable();
        background.setColor(0xFF2A3240);
        background.setCornerRadius(dp(7));
        button.setBackground(background);
        button.setOnClickListener(view -> action.run());
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        layout.setMargins(dp(2), dp(5), dp(2), 0);
        row.addView(button, layout);
    }

    private void pollFrame() {
        if (stopped) return;
        Host value = host;
        if (value == null || !value.isRunning()) {
            main.post(() -> {
                if (stopped) return;
                status.setText("虚拟屏未运行");
                if (current != null && !current.isRecycled()) current.recycle();
                current = null;
                image.setImageDrawable(null);
            });
            return;
        }
        int[] size = value.size();
        byte[] jpeg = value.frame();
        if (jpeg == null || jpeg.length == 0) return;
        Bitmap bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
        if (bitmap == null) return;
        main.post(() -> {
            if (stopped) {
                bitmap.recycle();
                return;
            }
            if (size != null && size.length == 2 && size[0] > 0 && size[1] > 0) {
                displayWidth = size[0];
                displayHeight = size[1];
            }
            Bitmap old = current;
            current = bitmap;
            image.setImageBitmap(bitmap);
            status.setText(displayWidth + "×" + displayHeight);
            if (old != null && old != bitmap) {
                main.postDelayed(() -> {
                    if (old != current && !old.isRecycled()) old.recycle();
                }, 400);
            }
        });
    }

    private void runInput(Runnable action) {
        if (stopped) return;
        input.execute(() -> {
            try { action.run(); } catch (Throwable ignored) {}
        });
    }

    private int[] mapImagePoint(float x, float y) {
        int viewWidth = image.getWidth();
        int viewHeight = image.getHeight();
        if (viewWidth <= 0 || viewHeight <= 0 || displayWidth <= 0 || displayHeight <= 0) return null;
        float scale = Math.min(viewWidth / (float) displayWidth, viewHeight / (float) displayHeight);
        float contentWidth = displayWidth * scale;
        float contentHeight = displayHeight * scale;
        float left = (viewWidth - contentWidth) / 2f;
        float top = (viewHeight - contentHeight) / 2f;
        if (x < left || x > left + contentWidth || y < top || y > top + contentHeight) return null;
        int dx = Math.round((x - left) / scale);
        int dy = Math.round((y - top) / scale);
        dx = Math.max(0, Math.min(displayWidth - 1, dx));
        dy = Math.max(0, Math.min(displayHeight - 1, dy));
        return new int[]{dx, dy};
    }

    private final class DragTouch implements View.OnTouchListener {
        @Override public boolean onTouch(View view, MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downRawX = event.getRawX();
                    downRawY = event.getRawY();
                    startX = params.x;
                    startY = params.y;
                    return true;
                case MotionEvent.ACTION_MOVE:
                    params.x = startX + Math.round(event.getRawX() - downRawX);
                    params.y = startY + Math.round(event.getRawY() - downRawY);
                    try { windowManager.updateViewLayout(root, params); } catch (Throwable ignored) {}
                    return true;
                default:
                    return false;
            }
        }
    }

    private final class FeedTouch implements View.OnTouchListener {
        @Override public boolean onTouch(View view, MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    touchDownX = event.getX();
                    touchDownY = event.getY();
                    touchDownAt = System.currentTimeMillis();
                    return true;
                case MotionEvent.ACTION_UP: {
                    float dx = event.getX() - touchDownX;
                    float dy = event.getY() - touchDownY;
                    float travel = (float) Math.hypot(dx, dy);
                    long duration = System.currentTimeMillis() - touchDownAt;
                    final int[] from = mapImagePoint(touchDownX, touchDownY);
                    final int[] to = mapImagePoint(event.getX(), event.getY());
                    if (from == null || to == null) return true;
                    if (travel < dp(10) && duration < 500) {
                        runInput(() -> {
                            Host value = host;
                            if (value != null) value.tap(from[0], from[1]);
                        });
                    } else if (travel >= dp(10)) {
                        final int ms = (int) Math.max(80, Math.min(1200, duration));
                        runInput(() -> {
                            Host value = host;
                            if (value != null) value.swipe(from[0], from[1], to[0], to[1], ms);
                        });
                    }
                    return true;
                }
                default:
                    return false;
            }
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }
}
