package com.leaf.agent;

/*
 * Portions of the virtual-display, input and OCR approach are derived from Mika
 * (https://github.com/wangzan101/Mika), Copyright 2026 wangzan101,
 * licensed under the Apache License 2.0. See licenses/THIRD_PARTY_NOTICES.md.
 */

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.ActivityOptions;
import android.app.UiAutomation;
import android.content.ComponentName;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.os.Binder;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.Parcel;
import android.os.RemoteException;
import android.os.SystemClock;
import android.util.SparseArray;
import android.util.Xml;
import android.view.Display;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import org.xmlpull.v1.XmlSerializer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringWriter;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Shell-side owner of one independent virtual display. It renders into an
 * ImageReader, launches activities through ActivityTaskManager with
 * ActivityOptions.setLaunchDisplayId, and injects input with the hidden
 * InputManager API. Key events are targeted at the virtual display's top task
 * uid, because the system routes keys by input focus and ignores the display
 * id on Android 13. The service is bound for the lifetime of the display.
 */
public final class VirtualScreenService extends Binder {
    static final String DESCRIPTOR = "com.leaf.agent.VirtualScreenService";
    static final int CREATE = FIRST_CALL_TRANSACTION;
    static final int DESTROY = FIRST_CALL_TRANSACTION + 1;
    static final int FRAME = FIRST_CALL_TRANSACTION + 2;
    static final int TAP = FIRST_CALL_TRANSACTION + 3;
    static final int SWIPE = FIRST_CALL_TRANSACTION + 4;
    static final int KEY = FIRST_CALL_TRANSACTION + 5;
    static final int LAUNCH = FIRST_CALL_TRANSACTION + 6;
    static final int HIERARCHY = FIRST_CALL_TRANSACTION + 7;
    static final int STATUS = FIRST_CALL_TRANSACTION + 8;
    static final int CAPTURE = FIRST_CALL_TRANSACTION + 9;
    static final int MAX_FRAME = 800 * 1024;
    private static final Pattern PACKAGE = Pattern.compile("[A-Za-z0-9._]{1,200}");
    private static final int MAX_NODES = 500;
    private static final int MAX_TASKS = 100;
    private static final int INJECT_MODE_ASYNC = 0;
    private static final int INJECT_MODE_WAIT_FOR_RESULT = 1;
    private static final int VIRTUAL_KEYBOARD = -1;
    private static final int USER_CURRENT = -2;
    private static final int FLAG_PUBLIC = 1;
    private static final int FLAG_OWN_CONTENT_ONLY = 1 << 3;
    private static final int FLAG_SUPPORTS_TOUCH = 1 << 6;
    private static final int FLAG_ROTATES_WITH_CONTENT = 1 << 7;
    private static final int FLAG_DESTROY_CONTENT_ON_REMOVAL = 1 << 8;
    private static final int FLAG_TRUSTED = 1 << 10;
    private static final int FLAG_OWN_DISPLAY_GROUP = 1 << 11;
    private static final int FLAG_ALWAYS_UNLOCKED = 1 << 12;
    private static final int FLAG_TOUCH_FEEDBACK_DISABLED = 1 << 13;
    private static final int FLAG_OWN_FOCUS = 1 << 14;
    private static final int FLAG_STEAL_TOP_FOCUS_DISABLED = 1 << 16;

    private final Context context;
    private final int clientUid;
    private final Object lock = new Object();
    private HandlerThread workerThread;
    private Handler worker;
    private ImageReader reader;
    private VirtualDisplay display;
    private int displayId = -1;
    private int width;
    private int height;
    private int densityDpi;
    private String topPackage = "";
    private int topUid;
    private long stackCheckedAt;
    private String stackPackage;
    private volatile byte[] lastFrame;
    /** Latest full-size frame, reused for OCR so a static screen still works. */
    private Bitmap lastBitmap;
    private final Object captureLock = new Object();
    private long lastFrameAt;

    public VirtualScreenService(Context context) {
        this.context = context;
        this.clientUid = context.getApplicationInfo().uid;
    }

    @Override protected synchronized boolean onTransact(int code, Parcel data, Parcel reply, int flags) throws RemoteException {
        if (code != CREATE && code != DESTROY && code != FRAME && code != TAP && code != SWIPE
            && code != KEY && code != LAUNCH && code != HIERARCHY && code != STATUS && code != CAPTURE) {
            return super.onTransact(code, data, reply, flags);
        }
        data.enforceInterface(DESCRIPTOR);
        if (Binder.getCallingUid() != clientUid) throw new SecurityException("Unexpected virtual screen client");
        try {
            switch (code) {
                case CREATE -> {
                    int nextWidth = data.readInt();
                    int nextHeight = data.readInt();
                    int nextDpi = data.readInt();
                    String pkg = data.readString();
                    int id = create(nextWidth, nextHeight, nextDpi, pkg);
                    reply.writeNoException();
                    reply.writeInt(id);
                }
                case DESTROY -> {
                    destroy();
                    reply.writeNoException();
                }
                case FRAME -> {
                    byte[] frame = frame();
                    reply.writeNoException();
                    reply.writeByteArray(frame);
                }
                case TAP -> {
                    int x = data.readInt();
                    int y = data.readInt();
                    tap(x, y);
                    reply.writeNoException();
                }
                case SWIPE -> {
                    int x1 = data.readInt();
                    int y1 = data.readInt();
                    int x2 = data.readInt();
                    int y2 = data.readInt();
                    int duration = data.readInt();
                    swipe(x1, y1, x2, y2, duration);
                    reply.writeNoException();
                }
                case KEY -> {
                    String key = data.readString();
                    key(key);
                    reply.writeNoException();
                }
                case LAUNCH -> {
                    String pkg = data.readString();
                    launch(pkg);
                    reply.writeNoException();
                }
                case HIERARCHY -> {
                    byte[] xml = hierarchy();
                    reply.writeNoException();
                    reply.writeByteArray(xml);
                }
                case CAPTURE -> {
                    byte[] shot = capture();
                    reply.writeNoException();
                    reply.writeByteArray(shot == null ? new byte[0] : shot);
                }
                case STATUS -> {
                    refreshTopPackage();
                    reply.writeNoException();
                    reply.writeInt(display != null ? 1 : 0);
                    reply.writeInt(displayId);
                    reply.writeInt(width);
                    reply.writeInt(height);
                    reply.writeString(topPackage);
                }
                default -> throw new IllegalStateException("Unknown command");
            }
        } catch (Throwable error) {
            reply.writeException(new IllegalStateException(message(error)));
        }
        return true;
    }

    /**
     * The UserService runs with the shell UID even though its Context belongs to
     * the app package. DisplayManager rejects that combination, so borrow the
     * shell package identity before creating the display.
     */
    private Context displayContext() {
        try {
            return context.createPackageContext("com.android.shell", Context.CONTEXT_IGNORE_SECURITY);
        } catch (Throwable ignored) {
            return new ContextWrapper(context) {
                @Override public String getPackageName() { return "com.android.shell"; }
                @Override public String getOpPackageName() { return "com.android.shell"; }
                @Override public Context getApplicationContext() { return this; }
            };
        }
    }

    private static String message(Throwable error) {
        String value = error.getMessage();
        if (value == null || value.isEmpty()) value = error.getClass().getSimpleName();
        return value.length() > 200 ? value.substring(0, 200) : value;
    }

    private int create(int requestedWidth, int requestedHeight, int requestedDpi, String packageName) throws Exception {
        synchronized (lock) {
            if (display != null) return displayId;
            width = clamp(requestedWidth, 320, 1920, 1080);
            height = clamp(requestedHeight, 480, 2560, 1920);
            densityDpi = clamp(requestedDpi, 160, 640, 420);
            workerThread = new HandlerThread("leaf-virtual-screen");
            workerThread.start();
            worker = new Handler(workerThread.getLooper());
            reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
            reader.setOnImageAvailableListener(this::onImage, worker);
            DisplayManager manager = (DisplayManager) displayContext().getSystemService(Context.DISPLAY_SERVICE);
            if (manager == null) throw new IllegalStateException("DisplayManager unavailable");
            // Mika-style flags: touch support, rotation with content, and destroy
            // content with the display. Trusted displays additionally get their own
            // display group and, on Android 14+, their own focus without stealing
            // the main screen's focus. Shell may lack ADD_TRUSTED_DISPLAY; retry
            // without the trusted bits in that case.
            VirtualDisplay created = null;
            try {
                created = manager.createVirtualDisplay("Leaf Virtual Screen", width, height, densityDpi,
                    reader.getSurface(), displayFlags(true));
            } catch (SecurityException denied) {
                created = manager.createVirtualDisplay("Leaf Virtual Screen", width, height, densityDpi,
                    reader.getSurface(), displayFlags(false));
            }
            display = created;
            if (display == null || display.getDisplay() == null) throw new IllegalStateException("Virtual display was not created");
            displayId = display.getDisplay().getDisplayId();
            setFullscreenWindowingMode(displayId);
            setDisplayImePolicy(displayId);
            lastFrame = null;
            lastFrameAt = 0;
            topPackage = "";
            topUid = 0;
            if (packageName != null && !packageName.isEmpty()) launch(packageName);
            return displayId;
        }
    }

    private static int clamp(int value, int min, int max, int fallback) {
        if (value < min || value > max) return fallback;
        return value;
    }

    private static int displayFlags(boolean trusted) {
        int flags = FLAG_PUBLIC | FLAG_OWN_CONTENT_ONLY | FLAG_SUPPORTS_TOUCH
            | FLAG_ROTATES_WITH_CONTENT | FLAG_DESTROY_CONTENT_ON_REMOVAL;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            flags |= FLAG_TOUCH_FEEDBACK_DISABLED;
            if (trusted) flags |= FLAG_TRUSTED | FLAG_OWN_DISPLAY_GROUP | FLAG_ALWAYS_UNLOCKED;
        }
        // OWN_FOCUS alone makes the virtual display steal the top focus whenever
        // an app starts on it. STEAL_TOP_FOCUS_DISABLED keeps the main screen's
        // focus intact while the virtual display gets its own focus.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && trusted) {
            flags |= FLAG_OWN_FOCUS | FLAG_STEAL_TOP_FOCUS_DISABLED;
        }
        return flags;
    }

    private Object windowManagerService() throws Exception {
        Class<?> global = Class.forName("android.view.WindowManagerGlobal");
        Object instance = global.getMethod("getWindowManagerService").invoke(null);
        if (instance == null) throw new IllegalStateException("WindowManager unavailable");
        return instance;
    }

    /**
     * New displays can default to freeform on some systems, which shrinks apps
     * into small windows and makes accessibility bounds ambiguous. Only the
     * virtual display is changed; the main screen keeps its mode.
     */
    private void setFullscreenWindowingMode(int id) {
        try {
            Object wm = windowManagerService();
            Method method = wm.getClass().getMethod("setWindowingMode", int.class, int.class);
            method.invoke(wm, id, 1);
        } catch (Throwable ignored) {
            try {
                shell("wm", "set-display-windowing-mode", "-d", Integer.toString(id), "1");
            } catch (Throwable ignoredAgain) {
                // The display still works; this is a compatibility improvement.
            }
        }
    }

    /** Keep the IME on the virtual display instead of showing it over the user's screen. */
    private void setDisplayImePolicy(int id) {
        try {
            Object wm = windowManagerService();
            Method method = wm.getClass().getMethod("setDisplayImePolicy", int.class, int.class);
            method.invoke(wm, id, 0);
        } catch (Throwable ignored) {
            // Not available on every build.
        }
    }

    private void onImage(ImageReader source) {
        Image image = null;
        try {
            image = source.acquireLatestImage();
            if (image == null) return;
            long now = SystemClock.elapsedRealtime();
            if (now - lastFrameAt < 100) return;
            lastFrameAt = now;
            Bitmap bitmap = readBitmap(image);
            if (bitmap == null) return;
            byte[] jpeg = encodeBitmap(bitmap, 720, 72, MAX_FRAME);
            if (jpeg != null) lastFrame = jpeg;
            synchronized (captureLock) {
                Bitmap old = lastBitmap;
                lastBitmap = bitmap;
                if (old != null && old != bitmap) old.recycle();
                captureLock.notifyAll();
            }
        } catch (Throwable ignored) {
            // A dropped frame must not stop the display.
        } finally {
            if (image != null) image.close();
        }
    }

    /** Crop row padding from an RGBA_8888 frame; the caller owns the bitmap. */
    private Bitmap readBitmap(Image image) {
        Image.Plane plane = image.getPlanes()[0];
        ByteBuffer buffer = plane.getBuffer();
        int pixelStride = plane.getPixelStride();
        int rowStride = plane.getRowStride();
        int rowPadding = rowStride - pixelStride * width;
        int paddedWidth = width + Math.max(0, rowPadding / Math.max(1, pixelStride));
        try {
            Bitmap raw = Bitmap.createBitmap(paddedWidth, height, Bitmap.Config.ARGB_8888);
            raw.copyPixelsFromBuffer(buffer);
            if (rowPadding == 0) return raw;
            Bitmap cropped = Bitmap.createBitmap(raw, 0, 0, width, height);
            raw.recycle();
            return cropped;
        } catch (Throwable error) {
            return null;
        }
    }

    private byte[] encodeBitmap(Bitmap source, int maxWidth, int quality, int limit) {
        Bitmap scaled = null;
        try {
            int targetWidth = Math.min(maxWidth, source.getWidth());
            int targetHeight = Math.max(1, Math.round(source.getHeight() * (targetWidth / (float) source.getWidth())));
            scaled = targetWidth == source.getWidth() ? source : Bitmap.createScaledBitmap(source, targetWidth, targetHeight, true);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, quality, out);
            byte[] bytes = out.toByteArray();
            return bytes.length <= limit ? bytes : null;
        } catch (Throwable error) {
            return null;
        } finally {
            if (scaled != null && scaled != source) scaled.recycle();
        }
    }

    /** Full-resolution frame for on-device text recognition from the latest cached frame. */
    private byte[] capture() {
        long started = SystemClock.elapsedRealtime();
        synchronized (captureLock) {
            while (lastBitmap == null && SystemClock.elapsedRealtime() - started < 2500) {
                try { captureLock.wait(120); } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            if (lastBitmap == null || width <= 0 || height <= 0) return null;
            return encodeBitmap(lastBitmap, width, 92, MAX_FRAME);
        }
    }

    private byte[] frame() {
        byte[] current = lastFrame;
        if (current != null) return current;
        // Give the first frame a short chance to arrive.
        for (int i = 0; i < 20 && lastFrame == null; i++) {
            try { Thread.sleep(50); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); break; }
        }
        return lastFrame;
    }

    private void requireDisplay() {
        if (display == null || displayId < 0) throw new IllegalStateException("Virtual display is not running");
    }

    private void tap(int x, int y) throws Exception {
        requireDisplay();
        if (x < 0 || y < 0 || x >= width || y >= height) throw new IllegalArgumentException("Tap is outside the virtual display");
        long now = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, x, y, 0);
        MotionEvent up = MotionEvent.obtain(now, now + 50, MotionEvent.ACTION_UP, x, y, 0);
        try {
            down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            if (!injectTouch(down) || (!injectTouch(up) && !injectTouch(up))) {
                // Only fall back when the down event never reached the display.
                shell("input", "-d", Integer.toString(displayId), "tap", Integer.toString(x), Integer.toString(y));
            }
        } finally {
            down.recycle();
            up.recycle();
            stackCheckedAt = 0;
        }
    }

    private void swipe(int x1, int y1, int x2, int y2, int duration) throws Exception {
        requireDisplay();
        if (x1 < 0 || y1 < 0 || x2 < 0 || y2 < 0 || x1 >= width || y1 >= height || x2 >= width || y2 >= height) {
            throw new IllegalArgumentException("Swipe is outside the virtual display");
        }
        int ms = Math.max(60, Math.min(2000, duration));
        long start = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(start, start, MotionEvent.ACTION_DOWN, x1, y1, 0);
        down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            if (!injectTouch(down)) {
                shell("input", "-d", Integer.toString(displayId), "swipe",
                    Integer.toString(x1), Integer.toString(y1), Integer.toString(x2), Integer.toString(y2), Integer.toString(ms));
                return;
            }
        } finally {
            down.recycle();
        }
        int steps = Math.max(4, Math.min(60, ms / 16));
        boolean ok = true;
        for (int i = 1; i <= steps; i++) {
            long target = start + (long) ms * i / steps;
            long wait = target - SystemClock.uptimeMillis();
            if (wait > 0) Thread.sleep(wait);
            int x = x1 + (x2 - x1) * i / steps;
            int y = y1 + (y2 - y1) * i / steps;
            MotionEvent move = MotionEvent.obtain(start, target, MotionEvent.ACTION_MOVE, x, y, 0);
            move.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            try {
                ok = injectTouch(move);
            } finally {
                move.recycle();
            }
            if (!ok) break;
        }
        long end = start + ms;
        MotionEvent up = MotionEvent.obtain(start, end, MotionEvent.ACTION_UP, x2, y2, 0);
        up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            ok = injectTouch(up) || injectTouch(up);
        } finally {
            up.recycle();
        }
        if (!ok) throw new IOException("Swipe injection was interrupted");
        stackCheckedAt = 0;
    }

    private void key(String value) throws Exception {
        requireDisplay();
        String key = value == null ? "" : value.toLowerCase(Locale.ROOT);
        int code = switch (key) {
            case "back" -> KeyEvent.KEYCODE_BACK;
            case "enter", "return" -> KeyEvent.KEYCODE_ENTER;
            case "delete", "backspace" -> KeyEvent.KEYCODE_DEL;
            case "tab" -> KeyEvent.KEYCODE_TAB;
            case "escape" -> KeyEvent.KEYCODE_ESCAPE;
            // Home, recents and wake act on the whole phone and are routed to the
            // main display's focus on Android 13. Never inject them from here.
            case "home", "recents", "overview", "wake" ->
                throw new IllegalArgumentException("Key " + key + " is disabled on the virtual screen");
            default -> throw new IllegalArgumentException("Unsupported key");
        };
        if (!sendKey(code)) throw new IOException("Key injection failed: no focused app on the virtual screen");
        stackCheckedAt = 0;
    }

    /**
     * Key events are routed by the system's input focus, not by the display id
     * on Android 13. Target the uid that owns the virtual display's top task so
     * BACK cannot navigate the app the user is holding on the main screen.
     */
    private boolean sendKey(int code) throws Exception {
        int uid = topTaskUid();
        if (uid <= 0) return false;
        long now = SystemClock.uptimeMillis();
        KeyEvent down = new KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0, 0,
            VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD);
        KeyEvent up = KeyEvent.changeAction(down, KeyEvent.ACTION_UP);
        if (!inject(down, uid, INJECT_MODE_WAIT_FOR_RESULT)) return false;
        return inject(up, uid, INJECT_MODE_WAIT_FOR_RESULT) || inject(up, uid, INJECT_MODE_WAIT_FOR_RESULT);
    }

    private boolean injectTouch(InputEvent event) {
        try {
            return inject(event, 0, INJECT_MODE_ASYNC);
        } catch (Throwable error) {
            return false;
        }
    }

    private boolean inject(InputEvent event, int targetUid, int mode) throws Exception {
        event.getClass().getMethod("setDisplayId", int.class).invoke(event, displayId);
        Object manager = inputManager();
        if (targetUid > 0) {
            Method method = manager.getClass().getMethod("injectInputEvent", InputEvent.class, int.class, int.class);
            return Boolean.TRUE.equals(method.invoke(manager, event, mode, targetUid));
        }
        Method method = manager.getClass().getMethod("injectInputEvent", InputEvent.class, int.class);
        return Boolean.TRUE.equals(method.invoke(manager, event, mode));
    }

    private static Object inputManager() throws Exception {
        try {
            Class<?> global = Class.forName("android.hardware.input.InputManagerGlobal");
            Object manager = global.getMethod("getInstance").invoke(null);
            if (manager != null) return manager;
        } catch (Throwable ignored) {
            // Android 13 and earlier expose InputManager instead.
        }
        Class<?> type = Class.forName("android.hardware.input.InputManager");
        return type.getMethod("getInstance").invoke(null);
    }

    private void launch(String packageName) throws Exception {
        requireDisplay();
        if (packageName == null || !PACKAGE.matcher(packageName).matches()) throw new IllegalArgumentException("Invalid package name");
        // Launching an app the user is actively holding would either duplicate
        // its task or pull it away; ask the agent to wait instead.
        if (isInUseOnMain(packageName)) {
            throw new IllegalStateException("该应用正在主屏使用，请先离开它再让虚拟屏打开：" + packageName);
        }
        // Already in front on the virtual display: do not stack another copy.
        String current = topPackageFromStacks(true);
        if (packageName.equals(current)) {
            topPackage = current;
            topUid = 0;
            return;
        }
        ComponentName component = launchComponent(packageName);
        if (component == null) throw new IllegalArgumentException("应用没有可启动的入口：" + packageName);
        // MULTIPLE_TASK forces a task on the target display even when the app
        // already has a background task on the main display (WeChat and many
        // singleTask apps otherwise reuse it there).
        Intent intent = new Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .setComponent(component)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_MULTIPLE_TASK);
        ActivityOptions options = ActivityOptions.makeBasic();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) options.setLaunchDisplayId(displayId);
        Bundle bundle = options.toBundle();
        boolean started = false;
        try {
            Object taskManager = activityTaskManager();
            Method method = startActivityAsUser();
            Object result = method.invoke(taskManager, null, "com.android.shell", null, intent, null,
                null, null, 0, 0, null, bundle, USER_CURRENT);
            started = result instanceof Integer && (Integer) result >= 0;
        } catch (Throwable ignored) {
            // Fall through to the shell command for older or restricted builds.
        }
        if (!started) startWithAm(component);
        // Verify the real top task instead of trusting the launch call. On MIUI
        // a singleTask app can be delivered to its existing main-screen task.
        String actual = topPackageFromStacks(true);
        for (int i = 0; i < 12 && !packageName.equals(actual); i++) {
            Thread.sleep(250);
            actual = topPackageFromStacks(true);
        }
        if (!packageName.equals(actual)) {
            startWithAm(component);
            for (int i = 0; i < 8 && !packageName.equals(actual); i++) {
                Thread.sleep(250);
                actual = topPackageFromStacks(true);
            }
        }
        topPackage = actual == null ? "" : actual;
        topUid = 0;
        if (!packageName.equals(topPackage)) {
            throw new IllegalStateException("启动后虚拟屏前台仍是「" + (topPackage.isEmpty() ? "空" : topPackage) + "」，请稍后重试或先用 physical screen");
        }
    }

    private void startWithAm(ComponentName component) {
        try {
            shell("am", "start", "--display", Integer.toString(displayId), "--user", "current",
                "--activity-multiple-task", "-n", component.flattenToShortString());
        } catch (Throwable ignored) {
            // The final top-task check reports the failure.
        }
    }

    private ComponentName launchComponent(String packageName) {
        try {
            PackageManager manager = context.getPackageManager();
            Intent intent = manager.getLaunchIntentForPackage(packageName);
            if (intent != null && intent.getComponent() != null) return intent.getComponent();
            Intent query = new Intent(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .setPackage(packageName);
            for (ResolveInfo info : manager.queryIntentActivities(query, 0)) {
                if (info.activityInfo != null && packageName.equals(info.activityInfo.packageName)) {
                    return new ComponentName(info.activityInfo.packageName, info.activityInfo.name);
                }
            }
        } catch (Throwable ignored) {
            // fall through
        }
        return null;
    }

    private static Object activityTaskManager() throws Exception {
        Class<?> type = Class.forName("android.app.ActivityTaskManager");
        Object manager = type.getMethod("getService").invoke(null);
        if (manager == null) throw new IllegalStateException("ActivityTaskManager unavailable");
        return manager;
    }

    private static Method startActivityAsUser() throws Exception {
        Object manager = activityTaskManager();
        Method fallback = null;
        for (Method method : manager.getClass().getMethods()) {
            if (!method.getName().equals("startActivityAsUser") || method.getParameterCount() != 12) continue;
            Class<?>[] types = method.getParameterTypes();
            if (types[3] == Intent.class && types[10] == Bundle.class && types[11] == int.class) return method;
            if (fallback == null) fallback = method;
        }
        if (fallback != null) return fallback;
        throw new NoSuchMethodException("startActivityAsUser");
    }

    private List<?> tasksOn(int display) throws Exception {
        Object manager = activityTaskManager();
        Method withDisplay = null;
        Method withoutDisplay = null;
        for (Method method : manager.getClass().getMethods()) {
            if (!method.getName().equals("getTasks")) continue;
            if (method.getParameterCount() == 4) withDisplay = method;
            else if (method.getParameterCount() == 3) withoutDisplay = method;
        }
        Class<?> info = Class.forName("android.app.ActivityManager$TaskInfo");
        Field displayField = info.getField("displayId");
        Field taskIdField = info.getField("taskId");
        List<Object> filtered = new ArrayList<>();
        java.util.Set<Integer> seen = new java.util.HashSet<>();
        // The 3-argument overload returns every task; filter by TaskInfo.displayId.
        // The 4-argument overload is ambiguous across OEM builds (some treat the
        // trailing int as a user id), so try it as a supplement and de-duplicate.
        if (withoutDisplay != null) {
            List<?> tasks = (List<?>) withoutDisplay.invoke(manager, MAX_TASKS, false, false);
            collectTasks(tasks, display, displayField, taskIdField, filtered, seen);
        }
        if (withDisplay != null) {
            try {
                List<?> tasks = (List<?>) withDisplay.invoke(manager, MAX_TASKS, false, false, display);
                collectTasks(tasks, display, displayField, taskIdField, filtered, seen);
            } catch (Throwable ignored) {
                // Unsupported signature on this build; the 3-argument path remains.
            }
        }
        return filtered;
    }

    private static void collectTasks(List<?> tasks, int display, Field displayField, Field taskIdField,
                                     List<Object> out, java.util.Set<Integer> seen) {
        if (tasks == null) return;
        for (Object task : tasks) {
            if (task == null) continue;
            try {
                if (displayField.getInt(task) != display) continue;
                int taskId = taskIdField.getInt(task);
                if (seen.add(taskId)) out.add(task);
            } catch (Throwable ignored) {
                // Skip malformed entries.
            }
        }
    }

    private Object topTask() {
        try {
            List<?> tasks = tasksOn(displayId);
            return tasks.isEmpty() ? null : tasks.get(0);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private String currentTopPackage() {
        try {
            Object task = topTask();
            if (task == null) return "";
            Class<?> info = Class.forName("android.app.ActivityManager$TaskInfo");
            Object top = info.getField("topActivity").get(task);
            if (top instanceof ComponentName) return ((ComponentName) top).getPackageName();
            Object base = info.getField("baseActivity").get(task);
            if (base instanceof ComponentName) return ((ComponentName) base).getPackageName();
        } catch (Throwable ignored) {
            // The task list is unavailable; report nothing instead of a guess.
        }
        return "";
    }

    private void refreshTopPackage() {
        if (displayId < 0) {
            topPackage = "";
            topUid = 0;
            return;
        }
        String fromStacks = topPackageFromStacks(false);
        if (fromStacks != null) {
            topPackage = fromStacks;
        } else {
            topPackage = currentTopPackage();
        }
        topUid = 0;
    }

    /**
     * MIUI reports the wrong TaskInfo.displayId for tasks on virtual displays, so
     * read the root-task list shown for this display instead. Returns null when
     * the command failed (the caller may fall back to TaskInfo).
     */
    private String topPackageFromStacks(boolean force) {
        long now = SystemClock.elapsedRealtime();
        if (!force && now - stackCheckedAt < 2000 && stackPackage != null) return stackPackage;
        stackCheckedAt = now;
        try {
            String output = shellOutput("am", "stack", "list");
            String found = "";
            boolean inDisplay = false;
            Matcher root = Pattern.compile("^RootTask\\s.*displayId=(\\d+)(?:\\s|$)").matcher("");
            Matcher task = Pattern.compile("taskId=\\d+:\\s+([A-Za-z0-9._]+)/").matcher("");
            for (String line : output.split("\n")) {
                if (line.startsWith("RootTask")) {
                    root.reset(line);
                    inDisplay = root.find() && Integer.parseInt(root.group(1)) == displayId;
                    continue;
                }
                if (!inDisplay) continue;
                task.reset(line);
                if (task.find()) {
                    found = task.group(1);
                    break;
                }
            }
            stackPackage = found;
            return found;
        } catch (Throwable ignored) {
            stackPackage = null;
            return null;
        }
    }

    private int topTaskUid() {
        String packageName = topPackage;
        if (packageName == null || packageName.isEmpty()) {
            String fromStacks = topPackageFromStacks(true);
            packageName = fromStacks == null ? "" : fromStacks;
            topPackage = packageName;
        }
        if (packageName.isEmpty()) return 0;
        PackageManager manager = context.getPackageManager();
        try {
            Method method = manager.getClass().getMethod("getPackageUidAsUser", String.class, int.class, int.class);
            Object uid = method.invoke(manager, packageName, 0, 0);
            if (uid instanceof Integer && (Integer) uid > 0) return (Integer) uid;
        } catch (Throwable ignored) {
            // Fall back to the current user below.
        }
        try {
            return manager.getPackageUid(packageName, 0);
        } catch (Throwable ignored) {
            return 0;
        }
    }

    /** True when [packageName] owns the top task of the user's main screen. */
    private boolean isInUseOnMain(String packageName) {
        try {
            List<?> tasks = tasksOn(Display.DEFAULT_DISPLAY);
            if (tasks.isEmpty()) return false;
            Object task = tasks.get(0);
            Class<?> info = Class.forName("android.app.ActivityManager$TaskInfo");
            Object top = info.getField("topActivity").get(task);
            return top instanceof ComponentName && packageName.equals(((ComponentName) top).getPackageName());
        } catch (Throwable ignored) {
            // If the task list cannot be read, do not block the launch.
            return false;
        }
    }

    private void shell(String... argv) throws Exception {
        Process process = new ProcessBuilder(argv).redirectErrorStream(true).start();
        try (InputStream input = process.getInputStream()) {
            byte[] buffer = new byte[1024];
            long deadline = SystemClock.elapsedRealtime() + 8000;
            while (SystemClock.elapsedRealtime() < deadline) {
                int available = input.available();
                if (available > 0) input.read(buffer, 0, Math.min(buffer.length, available));
                try {
                    int code = process.exitValue();
                    if (code != 0) throw new IOException("Command failed");
                    return;
                } catch (IllegalThreadStateException running) {
                    Thread.sleep(20);
                }
            }
            throw new IOException("Command timed out");
        } finally {
            process.destroy();
        }
    }

    private String shellOutput(String... argv) throws Exception {
        Process process = new ProcessBuilder(argv).redirectErrorStream(true).start();
        try (InputStream input = process.getInputStream()) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            long deadline = SystemClock.elapsedRealtime() + 8000;
            while (SystemClock.elapsedRealtime() < deadline) {
                int available = input.available();
                if (available > 0) output.write(buffer, 0, input.read(buffer, 0, Math.min(buffer.length, available)));
                try {
                    process.exitValue();
                    // Drain whatever is still buffered in the pipe. Returning at
                    // exitValue can otherwise truncate a large `am stack list`.
                    int read;
                    while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
                    return output.toString("UTF-8");
                } catch (IllegalThreadStateException running) {
                    Thread.sleep(20);
                }
            }
            throw new IOException("Command timed out");
        } finally {
            process.destroy();
        }
    }

    private byte[] hierarchy() throws Exception {
        requireDisplay();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            throw new IllegalStateException("虚拟屏层级需要 Android 11 或更新版本");
        }
        UiAutomation automation = null;
        try {
            automation = newAutomation();
            AccessibilityServiceInfo info = automation.getServiceInfo();
            if (info != null) {
                // INCLUDE_NOT_IMPORTANT_VIEWS matters for apps such as WeChat
                // that keep most of their hierarchy out of the default tree.
                info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                    | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                    | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
                automation.setServiceInfo(info);
            }
            try {
                automation.waitForIdle(300, 2000);
            } catch (Throwable ignored) {
                // A screen that never goes idle is still worth reading.
            }
            SparseArray<List<AccessibilityWindowInfo>> all = automation.getWindowsOnAllDisplays();
            List<AccessibilityWindowInfo> windows = all == null ? null : all.get(displayId);
            StringWriter writer = new StringWriter();
            XmlSerializer xml = Xml.newSerializer();
            xml.setOutput(writer);
            xml.startDocument("UTF-8", true);
            xml.startTag(null, "screen");
            if (windows != null) {
                int[] count = {0};
                for (AccessibilityWindowInfo window : windows) {
                    AccessibilityNodeInfo root = window.getRoot();
                    if (root != null) append(root, xml, count, 0);
                }
            }
            xml.endTag(null, "screen");
            xml.endDocument();
            xml.flush();
            return writer.toString().getBytes("UTF-8");
        } finally {
            if (automation != null) {
                try {
                    Method disconnect = UiAutomation.class.getDeclaredMethod("disconnect");
                    disconnect.setAccessible(true);
                    disconnect.invoke(automation);
                } catch (Throwable ignored) {}
            }
        }
    }

    private void traverse(AccessibilityNodeInfo node, XmlSerializer xml, int[] count, int depth) throws IOException {
        if (node == null || count[0] >= MAX_NODES || depth > 40) return;
        int childCount = node.getChildCount();
        for (int i = 0; i < childCount && count[0] < MAX_NODES; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            try {
                append(child, xml, count, depth + 1);
            } finally {
                child.recycle();
            }
        }
    }

    private void append(AccessibilityNodeInfo node, XmlSerializer xml, int[] count, int depth) throws IOException {
        if (count[0] >= MAX_NODES) return;
        String label = text(node.getText());
        if (label.isEmpty()) label = text(node.getContentDescription());
        boolean clickable = node.isClickable() && node.isEnabled();
        boolean editable = node.isEditable();
        boolean scrollable = node.isScrollable();
        // Keep unlabeled icon buttons: they are still valid tap targets and the
        // model can identify them by class, view id or position.
        if (!node.isPassword() && (!label.isEmpty() || clickable || editable || scrollable)) {
            Rect bounds = new Rect();
            node.getBoundsInScreen(bounds);
            if (!bounds.isEmpty()) {
                String id = "v" + count[0]++;
                String pkg = node.getPackageName() == null ? "" : node.getPackageName().toString();
                String view = node.getViewIdResourceName();
                CharSequence className = node.getClassName();
                String cls = className == null ? "" : className.toString();
                int dot = cls.lastIndexOf('.');
                if (dot >= 0) cls = cls.substring(dot + 1);
                xml.startTag(null, "node")
                    .attribute(null, "id", id)
                    .attribute(null, "package", pkg)
                    .attribute(null, "label", label.length() > 120 ? label.substring(0, 120) : label)
                    .attribute(null, "bounds", "[" + bounds.left + "," + bounds.top + "][" + bounds.right + "," + bounds.bottom + "]")
                    .attribute(null, "clickable", Boolean.toString(clickable))
                    .attribute(null, "class", cls)
                    .attribute(null, "view", view == null ? "" : view)
                    .attribute(null, "editable", Boolean.toString(editable))
                    .attribute(null, "scrollable", Boolean.toString(scrollable))
                    .endTag(null, "node");
            }
        }
        traverse(node, xml, count, depth);
    }

    private static String text(CharSequence value) {
        if (value == null) return "";
        return value.toString().replaceAll("[\\p{Cntrl}\\p{Cf}]", "").trim();
    }

    private static UiAutomation newAutomation() throws Exception {
        Class<?> connectionClass = Class.forName("android.app.UiAutomationConnection");
        Object connection = connectionClass.getDeclaredConstructor().newInstance();
        UiAutomation automation = null;
        for (Constructor<?> constructor : UiAutomation.class.getDeclaredConstructors()) {
            if (constructor.getParameterCount() != 2) continue;
            constructor.setAccessible(true);
            automation = (UiAutomation) constructor.newInstance(Looper.getMainLooper(), connection);
            break;
        }
        if (automation == null) throw new IllegalStateException("UiAutomation constructor unavailable");
        try {
            Method connect = UiAutomation.class.getDeclaredMethod("connect", int.class);
            connect.setAccessible(true);
            connect.invoke(automation, UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        } catch (NoSuchMethodException missing) {
            Method connect = UiAutomation.class.getDeclaredMethod("connect");
            connect.setAccessible(true);
            connect.invoke(automation);
        }
        return automation;
    }

    private void destroy() {
        synchronized (lock) {
            if (display != null) {
                display.release();
                display = null;
            }
            if (reader != null) {
                reader.close();
                reader = null;
            }
            if (workerThread != null) {
                workerThread.quitSafely();
                workerThread = null;
                worker = null;
            }
            displayId = -1;
            width = 0;
            height = 0;
            topPackage = "";
            topUid = 0;
            stackCheckedAt = 0;
            stackPackage = null;
            lastFrame = null;
            synchronized (captureLock) {
                if (lastBitmap != null) {
                    lastBitmap.recycle();
                    lastBitmap = null;
                }
                captureLock.notifyAll();
            }
        }
    }
}
