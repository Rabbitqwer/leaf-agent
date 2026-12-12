package com.leaf.agent;

/*
 * Portions of the virtual-display, input and OCR approach are derived from Mika
 * (https://github.com/wangzan101/Mika), Copyright 2026 wangzan101,
 * licensed under the Apache License 2.0. See licenses/THIRD_PARTY_NOTICES.md.
 */

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.RemoteException;
import android.provider.Settings;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import moe.shizuku.server.IShizukuService;
import rikka.shizuku.Shizuku;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;


/**
 * Persistent bridge to {@link VirtualScreenService}. Unlike one-shot screen
 * snapshots, the virtual display must stay bound for its whole lifetime.
 */
@CapacitorPlugin(name = "VirtualScreenNative")
public class VirtualScreenNativePlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Shizuku.UserServiceArgs args;
    private final Object lock = new Object();
    private IBinder binder;
    private Connection connection;
    private PluginCall pendingStart;
    private boolean closed;
    private final AtomicBoolean creating = new AtomicBoolean(false);
    private volatile TextRecognizer chineseRecognizer;
    private volatile TextRecognizer latinRecognizer;
    private volatile int displayWidth = 720;
    private volatile int displayHeight = 1280;

    private final VirtualScreenOverlayService.Host overlayHost = new VirtualScreenOverlayService.Host() {
        @Override public boolean isRunning() {
            synchronized (lock) { return binder != null && binder.isBinderAlive(); }
        }
        @Override public int[] size() {
            return new int[]{displayWidth, displayHeight};
        }
        @Override public byte[] frame() {
            IBinder service;
            synchronized (lock) { service = binder; }
            if (service == null || !service.isBinderAlive()) return null;
            try { return callBytes(service, VirtualScreenService.FRAME, data -> {}); }
            catch (Throwable ignored) { return null; }
        }
        @Override public void tap(int x, int y) {
            runOverlay(VirtualScreenService.TAP, data -> { data.writeInt(x); data.writeInt(y); });
        }
        @Override public void swipe(int x1, int y1, int x2, int y2, int duration) {
            runOverlay(VirtualScreenService.SWIPE, data -> {
                data.writeInt(x1); data.writeInt(y1); data.writeInt(x2); data.writeInt(y2); data.writeInt(duration);
            });
        }
        @Override public void back() {
            runOverlay(VirtualScreenService.KEY, data -> data.writeString("back"));
        }
        @Override public void stopDisplay() {
            stopInternal();
        }
    };

    private void runOverlay(int code, Writer writer) {
        IBinder service;
        synchronized (lock) { service = binder; }
        if (service == null || !service.isBinderAlive()) return;
        try { callVoid(service, code, writer); } catch (Throwable ignored) {}
    }

    private final Shizuku.OnBinderDeadListener deathListener = () -> main.post(() -> {
        synchronized (lock) {
            binder = null;
            connection = null;
        }
        if (pendingStart != null) {
            PluginCall call = pendingStart;
            pendingStart = null;
            call.reject("Shizuku disconnected", "UNAVAILABLE");
        }
        try { getContext().stopService(new Intent(getContext(), VirtualScreenOverlayService.class)); } catch (Throwable ignored) {}
    });

    private final class Connection implements ServiceConnection {
        final Runnable timeout;
        boolean connected;

        Connection(Runnable timeout) { this.timeout = timeout; }

        @Override public void onServiceConnected(ComponentName name, IBinder service) {
            synchronized (lock) {
                if (connection != this) return;
                connected = true;
                binder = service;
            }
            main.removeCallbacks(timeout);
            PluginCall call = pendingStart;
            pendingStart = null;
            if (call == null) return;
            worker.execute(() -> {
                try {
                    int id = callInt(service, VirtualScreenService.CREATE, data -> {
                        data.writeInt(call.getInt("width", 720));
                        data.writeInt(call.getInt("height", 1280));
                        data.writeInt(call.getInt("densityDpi", 320));
                        data.writeString(call.getString("packageName"));
                    });
                    displayWidth = call.getInt("width", 720);
                    displayHeight = call.getInt("height", 1280);
                    showOverlayIfAllowed();
                    JSObject result = new JSObject();
                    result.put("displayId", id);
                    result.put("width", displayWidth);
                    result.put("height", displayHeight);
                    result.put("densityDpi", call.getInt("densityDpi", 320));
                    main.post(() -> call.resolve(result));
                } catch (Throwable error) {
                    main.post(() -> {
                        call.reject(message(error), "NATIVE_ERROR");
                        stopInternal();
                    });
                }
            });
        }

        @Override public void onServiceDisconnected(ComponentName name) {
            synchronized (lock) {
                if (connection == this) connection = null;
                binder = null;
            }
            PluginCall call = pendingStart;
            pendingStart = null;
            if (call != null) call.reject("Virtual screen service disconnected", "UNAVAILABLE");
        }
    }

    @Override public void load() {
        args = new Shizuku.UserServiceArgs(new ComponentName(getContext(), VirtualScreenService.class))
            .daemon(false).processNameSuffix("virtual-screen").version(1);
        Shizuku.addBinderDeadListener(deathListener);
        VirtualScreenOverlayService.setHost(overlayHost);
    }

    @Override protected void handleOnDestroy() {
        closed = true;
        VirtualScreenOverlayService.setHost(null);
        try { getContext().stopService(new Intent(getContext(), VirtualScreenOverlayService.class)); } catch (Throwable ignored) {}
        Shizuku.removeBinderDeadListener(deathListener);
        stopInternal();
        worker.shutdownNow();
        main.removeCallbacksAndMessages(null);
        super.handleOnDestroy();
    }

    /** Start the floating window whenever a virtual display is created, if allowed. */
    private void showOverlayIfAllowed() {
        Context context = getContext();
        if (context == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) return;
        VirtualScreenOverlayService.setHost(overlayHost);
        Intent intent = new Intent(context, VirtualScreenOverlayService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
        } catch (Throwable ignored) {}
    }

    private static String status() {
        try {
            if (!Shizuku.pingBinder() || Shizuku.isPreV11() || Shizuku.getVersion() < 13) return "unavailable";
            return IShizukuService.Stub.asInterface(Shizuku.getBinder()).checkSelfPermission() ? "granted" : "denied";
        } catch (RemoteException | RuntimeException error) {
            return "unavailable";
        }
    }

    private boolean requirePermission(PluginCall call) {
        String status = status();
        if (status.equals("granted")) return true;
        call.reject("Shizuku unavailable or permission denied", status.equals("denied") ? "PERMISSION_DENIED" : "UNAVAILABLE");
        return false;
    }

    private void ensureBound(PluginCall call, Runnable timeout) {
        synchronized (lock) {
            if (binder != null && binder.isBinderAlive()) return;
            if (args == null) {
                args = new Shizuku.UserServiceArgs(new ComponentName(getContext(), VirtualScreenService.class))
                    .daemon(false).processNameSuffix("virtual-screen").version(1);
            }
            connection = new Connection(timeout);
            try {
                Shizuku.bindUserService(args, connection);
            } catch (RuntimeException error) {
                connection = null;
                call.reject("Could not bind virtual screen service", "UNAVAILABLE");
            }
        }
    }

    @PluginMethod public void start(PluginCall call) {
        main.post(() -> {
            if (closed) { call.reject("Host is closed", "UNAVAILABLE"); return; }
            if (!requirePermission(call)) return;
            synchronized (lock) {
                if (pendingStart != null) { call.reject("Start already pending", "BUSY"); return; }
                if (binder != null && binder.isBinderAlive()) {
                    createOnBinder(call, binder);
                    return;
                }
                pendingStart = call;
                Runnable timeout = () -> {
                    PluginCall pending;
                    synchronized (lock) {
                        pending = pendingStart;
                        pendingStart = null;
                    }
                    if (pending != null) pending.reject("Virtual screen service timed out", "UNAVAILABLE");
                };
                ensureBound(call, timeout);
                main.postDelayed(timeout, 20_000);
            }
        });
    }

    private void createOnBinder(PluginCall call, IBinder service) {
        if (!creating.compareAndSet(false, true)) { call.reject("Virtual display is starting", "BUSY"); return; }
        worker.execute(() -> {
            try {
                int id = callInt(service, VirtualScreenService.CREATE, data -> {
                    data.writeInt(call.getInt("width", 720));
                    data.writeInt(call.getInt("height", 1280));
                    data.writeInt(call.getInt("densityDpi", 320));
                    data.writeString(call.getString("packageName"));
                });
                displayWidth = call.getInt("width", 720);
                displayHeight = call.getInt("height", 1280);
                showOverlayIfAllowed();
                JSObject result = new JSObject();
                result.put("displayId", id);
                result.put("width", displayWidth);
                result.put("height", displayHeight);
                result.put("densityDpi", call.getInt("densityDpi", 320));
                main.post(() -> call.resolve(result));
            } catch (Throwable error) {
                main.post(() -> call.reject(message(error), "NATIVE_ERROR"));
            } finally {
                creating.set(false);
            }
        });
    }

    @PluginMethod public void stop(PluginCall call) {
        main.post(() -> {
            stopInternal();
            call.resolve();
        });
    }

    private void stopInternal() {
        IBinder service;
        Connection current;
        PluginCall pending;
        synchronized (lock) {
            service = binder;
            current = connection;
            pending = pendingStart;
            binder = null;
            connection = null;
            pendingStart = null;
        }
        if (pending != null) pending.reject("Virtual screen start was cancelled", "CANCELLED");
        if (service != null) {
            try { callVoid(service, VirtualScreenService.DESTROY, data -> {}); } catch (Throwable ignored) {}
        }
        if (current != null && args != null) {
            try { Shizuku.unbindUserService(args, current, true); } catch (RuntimeException ignored) {
                try { Shizuku.unbindUserService(args, current, false); } catch (RuntimeException ignoredAgain) {}
            }
        }
        try { getContext().stopService(new Intent(getContext(), VirtualScreenOverlayService.class)); } catch (Throwable ignored) {}
    }

    private IBinder requireBinder(PluginCall call) {
        synchronized (lock) {
            if (binder != null && binder.isBinderAlive()) return binder;
        }
        call.reject("Virtual display is not running", "NOT_RUNNING");
        return null;
    }

    @PluginMethod public void frame(PluginCall call) {
        IBinder service = requireBinder(call);
        if (service == null) return;
        worker.execute(() -> {
            try {
                byte[] frame = callBytes(service, VirtualScreenService.FRAME, data -> {});
                if (frame == null || frame.length == 0) throw new IllegalStateException("No frame is available yet");
                JSObject result = new JSObject();
                result.put("image", "data:image/jpeg;base64," + Base64.encodeToString(frame, Base64.NO_WRAP));
                result.put("bytes", frame.length);
                main.post(() -> call.resolve(result));
            } catch (Throwable error) {
                main.post(() -> call.reject(message(error), "NO_FRAME"));
            }
        });
    }

    /**
     * Probe the optional OCR models. The first call starts the Google Play
     * services download; later calls report whether recognition is ready.
     */
    @PluginMethod public void ocrModel(PluginCall call) {
        worker.execute(() -> {
            Bitmap probe;
            try {
                probe = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888);
                probe.eraseColor(android.graphics.Color.WHITE);
            } catch (Throwable error) {
                main.post(() -> call.reject(message(error), "OCR_UNAVAILABLE"));
                return;
            }
            InputImage image = InputImage.fromBitmap(probe, 0);
            Tasks.whenAllComplete(chineseRecognizer().process(image), latinRecognizer().process(image))
                .addOnCompleteListener(completed -> {
                    probe.recycle();
                    int ready = 0;
                    boolean downloading = false;
                    boolean unavailable = false;
                    for (Task<?> task : completed.getResult()) {
                        if (task.isSuccessful()) { ready++; continue; }
                        Exception error = task.getException();
                        String detail = error == null || error.getMessage() == null
                            ? "" : error.getMessage().toLowerCase(java.util.Locale.ROOT);
                        if (detail.contains("download")) downloading = true;
                        else if (detail.contains("not available") || detail.contains("unavailable")) unavailable = true;
                    }
                    JSObject result = new JSObject();
                    result.put("ready", ready == 2);
                    result.put("state", ready == 2 ? "ready" : downloading ? "downloading" : unavailable ? "unavailable" : "failed");
                    main.post(() -> call.resolve(result));
                });
        });
    }

    /** On-device OCR of the latest virtual-screen frame (ML Kit Chinese + Latin). */
    @PluginMethod public void ocr(PluginCall call) {
        IBinder service = requireBinder(call);
        if (service == null) return;
        worker.execute(() -> {
            byte[] jpeg;
            try {
                jpeg = callBytes(service, VirtualScreenService.CAPTURE, data -> {});
            } catch (Throwable error) {
                main.post(() -> call.reject(message(error), "NATIVE_ERROR"));
                return;
            }
            if (jpeg == null || jpeg.length == 0) {
                main.post(() -> call.reject("No frame is available yet", "NO_FRAME"));
                return;
            }
            Bitmap bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
            if (bitmap == null) {
                main.post(() -> call.reject("Could not decode the virtual screen frame", "NO_FRAME"));
                return;
            }
            int imageWidth = bitmap.getWidth();
            int imageHeight = bitmap.getHeight();
            InputImage image = InputImage.fromBitmap(bitmap, 0);
            AtomicBoolean finished = new AtomicBoolean(false);
            main.postDelayed(() -> {
                if (finished.compareAndSet(false, true)) {
                    bitmap.recycle();
                    call.reject("文字识别超时", "OCR_TIMEOUT");
                }
            }, 15000);
            Tasks.whenAllComplete(chineseRecognizer().process(image), latinRecognizer().process(image))
                .addOnCompleteListener(completed -> {
                    if (!finished.compareAndSet(false, true)) return;
                    List<JSObject> found = new ArrayList<>();
                    int succeeded = 0;
                    java.util.List<Task<?>> results = completed.getResult();
                    for (Task<?> task : results) {
                        if (!task.isSuccessful() || !(task.getResult() instanceof com.google.mlkit.vision.text.Text)) continue;
                        succeeded++;
                        com.google.mlkit.vision.text.Text text = (com.google.mlkit.vision.text.Text) task.getResult();
                        for (com.google.mlkit.vision.text.Text.TextBlock block : text.getTextBlocks()) {
                            for (com.google.mlkit.vision.text.Text.Line line : block.getLines()) {
                                String value = line.getText() == null ? "" : line.getText().trim();
                                Rect box = line.getBoundingBox();
                                if (value.isEmpty() || box == null) continue;
                                JSObject item = new JSObject();
                                item.put("text", value.length() > 200 ? value.substring(0, 200) : value);
                                item.put("x", box.left);
                                item.put("y", box.top);
                                item.put("width", Math.max(1, box.width()));
                                item.put("height", Math.max(1, box.height()));
                                found.add(item);
                            }
                        }
                    }
                    bitmap.recycle();
                    if (succeeded == 0) {
                        String message = "文字识别失败";
                        String code = "OCR_FAILED";
                        for (Task<?> task : results) {
                            Exception error = task.getException();
                            if (error == null) continue;
                            String detail = error.getMessage() == null ? "" : error.getMessage().toLowerCase(java.util.Locale.ROOT);
                            if (detail.contains("download")) {
                                message = "OCR 模型正在按需下载，请联网后重试";
                                code = "OCR_MODEL_DOWNLOADING";
                                break;
                            }
                            if (detail.contains("not available") || detail.contains("unavailable")) {
                                message = "OCR 不可用：设备需要 Google Play 服务";
                                code = "OCR_UNAVAILABLE";
                                break;
                            }
                        }
                        call.reject(message, code);
                        return;
                    }
                    JSObject result = new JSObject();
                    result.put("width", imageWidth);
                    result.put("height", imageHeight);
                    result.put("lines", dedupeLines(found));
                    call.resolve(result);
                });
        });
    }

    private TextRecognizer chineseRecognizer() {
        TextRecognizer value = chineseRecognizer;
        if (value == null) {
            synchronized (lock) {
                value = chineseRecognizer;
                if (value == null) {
                    value = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());
                    chineseRecognizer = value;
                }
            }
        }
        return value;
    }

    private TextRecognizer latinRecognizer() {
        TextRecognizer value = latinRecognizer;
        if (value == null) {
            synchronized (lock) {
                value = latinRecognizer;
                if (value == null) {
                    value = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                    latinRecognizer = value;
                }
            }
        }
        return value;
    }

    /** Two recognizers can return the same line; keep one per text + center. */
    private static JSArray dedupeLines(List<JSObject> found) {
        List<String> keys = new ArrayList<>();
        JSArray unique = new JSArray();
        for (JSObject line : found) {
            if (unique.length() >= 200) break;
            int centerX = line.optInt("x", 0) + line.optInt("width", 0) / 2;
            int centerY = line.optInt("y", 0) + line.optInt("height", 0) / 2;
            String key = line.optString("text", "") + "@" + (centerX / 12) + "," + (centerY / 12);
            if (keys.contains(key)) continue;
            keys.add(key);
            unique.put(line);
        }
        return unique;
    }

    @PluginMethod public void hierarchy(PluginCall call) {
        IBinder service = requireBinder(call);
        if (service == null) return;
        worker.execute(() -> {
            try {
                byte[] xml = callBytes(service, VirtualScreenService.HIERARCHY, data -> {});
                JSObject result = new JSObject();
                result.put("xml", new String(xml == null ? new byte[0] : xml, "UTF-8"));
                main.post(() -> call.resolve(result));
            } catch (Throwable error) {
                main.post(() -> call.reject(message(error), "NATIVE_ERROR"));
            }
        });
    }

    @PluginMethod public void tap(PluginCall call) {
        int x = call.getInt("x", -1);
        int y = call.getInt("y", -1);
        if (x < 0 || y < 0) { call.reject("x and y are required", "INVALID_ARGUMENT"); return; }
        runVoid(call, VirtualScreenService.TAP, data -> { data.writeInt(x); data.writeInt(y); });
    }

    @PluginMethod public void swipe(PluginCall call) {
        int x1 = call.getInt("x1", -1), y1 = call.getInt("y1", -1), x2 = call.getInt("x2", -1), y2 = call.getInt("y2", -1);
        if (x1 < 0 || y1 < 0 || x2 < 0 || y2 < 0) { call.reject("coordinates are required", "INVALID_ARGUMENT"); return; }
        int duration = call.getInt("duration", 300);
        runVoid(call, VirtualScreenService.SWIPE, data -> {
            data.writeInt(x1); data.writeInt(y1); data.writeInt(x2); data.writeInt(y2); data.writeInt(duration);
        });
    }

    @PluginMethod public void key(PluginCall call) {
        String value = call.getString("key");
        if (value == null || value.isEmpty()) { call.reject("key is required", "INVALID_ARGUMENT"); return; }
        runVoid(call, VirtualScreenService.KEY, data -> data.writeString(value));
    }

    @PluginMethod public void launch(PluginCall call) {
        String packageName = call.getString("packageName");
        if (packageName == null || !packageName.matches("[A-Za-z0-9._]{1,200}")) {
            call.reject("packageName is required", "INVALID_ARGUMENT");
            return;
        }
        runVoid(call, VirtualScreenService.LAUNCH, data -> data.writeString(packageName));
    }

    @PluginMethod public void status(PluginCall call) {
        IBinder service;
        synchronized (lock) { service = binder; }
        if (service == null || !service.isBinderAlive()) {
            JSObject result = new JSObject();
            result.put("running", false);
            call.resolve(result);
            return;
        }
        worker.execute(() -> {
            Parcel data = Parcel.obtain(), reply = Parcel.obtain();
            try {
                data.writeInterfaceToken(VirtualScreenService.DESCRIPTOR);
                if (!service.transact(VirtualScreenService.STATUS, data, reply, 0)) throw new RemoteException("Status failed");
                reply.readException();
                int running = reply.readInt();
                int displayId = reply.readInt();
                int width = reply.readInt();
                int height = reply.readInt();
                String packageName = reply.readString();
                JSObject result = new JSObject();
                result.put("running", running == 1);
                result.put("displayId", displayId);
                result.put("width", width);
                result.put("height", height);
                result.put("packageName", packageName == null ? "" : packageName);
                main.post(() -> call.resolve(result));
            } catch (Throwable error) {
                main.post(() -> call.reject(message(error), "NATIVE_ERROR"));
            } finally {
                data.recycle(); reply.recycle();
            }
        });
    }

    @PluginMethod public void overlay(PluginCall call) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + context.getPackageName()));
                if (getActivity() != null) {
                    getActivity().startActivity(intent);
                } else {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(intent);
                }
            } catch (Throwable ignored) {}
            call.reject("需要悬浮窗权限：请在系统设置中允许「显示在其他应用上层」后重试", "PERMISSION_DENIED");
            return;
        }
        VirtualScreenOverlayService.setHost(overlayHost);
        Intent intent = new Intent(context, VirtualScreenOverlayService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
            call.resolve();
        } catch (Throwable error) {
            call.reject(message(error), "NATIVE_ERROR");
        }
    }

    @PluginMethod public void closeOverlay(PluginCall call) {
        try { getContext().stopService(new Intent(getContext(), VirtualScreenOverlayService.class)); }
        catch (Throwable ignored) {}
        call.resolve();
    }

    @PluginMethod public void apps(PluginCall call) {
        worker.execute(() -> {
            try {
                PackageManager manager = getContext().getPackageManager();
                Intent intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> resolved = manager.queryIntentActivities(intent, 0);
                List<JSObject> apps = new ArrayList<>();
                Set<String> seen = new HashSet<>();
                for (ResolveInfo info : resolved) {
                    if (info.activityInfo == null || !seen.add(info.activityInfo.packageName)) continue;
                    JSObject app = new JSObject();
                    app.put("packageName", info.activityInfo.packageName);
                    app.put("label", info.loadLabel(manager) == null ? info.activityInfo.packageName : info.loadLabel(manager).toString());
                    apps.add(app);
                }
                apps.sort(Comparator.comparing(value -> String.valueOf(value.optString("label", ""))));
                JSArray array = new JSArray();
                for (JSObject app : apps) array.put(app);
                JSObject result = new JSObject();
                result.put("apps", array);
                main.post(() -> call.resolve(result));
            } catch (Throwable error) {
                main.post(() -> call.reject(message(error), "NATIVE_ERROR"));
            }
        });
    }

    private void runVoid(PluginCall call, int code, Writer writer) {
        IBinder service = requireBinder(call);
        if (service == null) return;
        worker.execute(() -> {
            try {
                callVoid(service, code, writer);
                main.post(call::resolve);
            } catch (Throwable error) {
                main.post(() -> call.reject(message(error), "NATIVE_ERROR"));
            }
        });
    }

    private interface Writer { void write(Parcel data); }

    private static void callVoid(IBinder service, int code, Writer writer) throws RemoteException {
        Parcel data = Parcel.obtain(), reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(VirtualScreenService.DESCRIPTOR);
            writer.write(data);
            if (!service.transact(code, data, reply, 0)) throw new RemoteException("Transact failed");
            reply.readException();
        } finally {
            data.recycle(); reply.recycle();
        }
    }

    private static int callInt(IBinder service, int code, Writer writer) throws RemoteException {
        Parcel data = Parcel.obtain(), reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(VirtualScreenService.DESCRIPTOR);
            writer.write(data);
            if (!service.transact(code, data, reply, 0)) throw new RemoteException("Transact failed");
            reply.readException();
            return reply.readInt();
        } finally {
            data.recycle(); reply.recycle();
        }
    }

    private static byte[] callBytes(IBinder service, int code, Writer writer) throws RemoteException {
        Parcel data = Parcel.obtain(), reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(VirtualScreenService.DESCRIPTOR);
            writer.write(data);
            if (!service.transact(code, data, reply, 0)) throw new RemoteException("Transact failed");
            reply.readException();
            return reply.createByteArray();
        } finally {
            data.recycle(); reply.recycle();
        }
    }

    private static String message(Throwable error) {
        String value = error.getMessage();
        if (value == null || value.isEmpty()) value = error.getClass().getSimpleName();
        return value.length() > 200 ? value.substring(0, 200) : value;
    }
}
