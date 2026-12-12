package com.leaf.agent;

import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.ServiceConnection;
import android.graphics.Rect;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.RemoteException;
import android.os.SystemClock;
import android.util.Xml;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import moe.shizuku.server.IShizukuService;
import org.xmlpull.v1.XmlPullParser;
import rikka.shizuku.Shizuku;
import java.io.ByteArrayInputStream;
import java.io.StringWriter;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(name = "ShizukuNative")
public class ShizukuNativePlugin extends Plugin {
    private static final long TTL_MS = 15_000;
    private static final Pattern BOUNDS = Pattern.compile("\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]");
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private PluginCall permissionCall;
    private int requestCode = 9320;
    private Snapshot latest;
    private Session session;
    private AlertDialog dialog;
    private boolean closed;

    private record Target(Rect bounds, String label, String app) {}
    private record Snapshot(String id, long deadline, byte[] digest, String xml, Map<String, Target> targets) {}
    private interface Operation { void run(IBinder binder) throws Exception; }

    private final Shizuku.OnRequestPermissionResultListener permissionListener = (code, result) -> main.post(() -> {
        if (code == requestCode && permissionCall != null) finishPermission(status());
    });
    private final Shizuku.OnBinderDeadListener deathListener = () -> main.post(() -> {
        latest = null;
        if (permissionCall != null) finishPermission("unavailable");
        if (dialog != null) dialog.cancel();
        if (session != null) session.fail("Shizuku disconnected", "UNAVAILABLE");
    });

    @Override public void load() {
        Shizuku.addRequestPermissionResultListener(permissionListener);
        Shizuku.addBinderDeadListener(deathListener);
    }

    @Override protected void handleOnDestroy() {
        closed = true;
        Shizuku.removeRequestPermissionResultListener(permissionListener);
        Shizuku.removeBinderDeadListener(deathListener);
        if (dialog != null) dialog.cancel();
        if (session != null) session.fail("Screen host closed", "UNAVAILABLE");
        if (permissionCall != null) finishPermission("unavailable");
        main.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        latest = null;
        super.handleOnDestroy();
    }

    private static String status() {
        try {
            if (!Shizuku.pingBinder() || Shizuku.isPreV11() || Shizuku.getVersion() < 13) return "unavailable";
            // The public helper caches grants. A fresh call to Shizuku is required before operations.
            return IShizukuService.Stub.asInterface(Shizuku.getBinder()).checkSelfPermission() ? "granted" : "denied";
        } catch (RemoteException | RuntimeException error) { return "unavailable"; }
    }

    private static void replyPermission(PluginCall call, String status) {
        JSObject result = new JSObject();
        result.put("status", status);
        call.resolve(result);
    }

    private void finishPermission(String status) {
        PluginCall call = permissionCall;
        permissionCall = null;
        replyPermission(call, status);
    }

    @PluginMethod public void permission(PluginCall call) { replyPermission(call, status()); }

    @PluginMethod public void requestPermission(PluginCall call) {
        main.post(() -> {
            if (closed) { replyPermission(call, "unavailable"); return; }
            String result = status();
            if (!result.equals("denied")) { replyPermission(call, result); return; }
            if (permissionCall != null) { call.reject("Permission request pending", "BUSY"); return; }
            permissionCall = call;
            try {
                if (Shizuku.shouldShowRequestPermissionRationale()) { finishPermission("denied"); return; }
                Shizuku.requestPermission(++requestCode);
            } catch (RuntimeException error) { finishPermission(status()); }
            main.postDelayed(() -> { if (permissionCall == call) finishPermission(status()); }, 60_000);
        });
    }

    private static boolean requirePermission(PluginCall call) {
        String status = status();
        if (status.equals("granted")) return true;
        call.reject("Shizuku unavailable or permission denied", status.equals("denied") ? "PERMISSION_DENIED" : "UNAVAILABLE");
        return false;
    }

    private final class Session implements ServiceConnection {
        final PluginCall call;
        final Operation operation;
        final Shizuku.UserServiceArgs args = new Shizuku.UserServiceArgs(new ComponentName(getContext(), ScreenService.class))
            .daemon(false).processNameSuffix("screen").version(1);
        final Runnable timeout = () -> fail("Screen service timed out", "UNAVAILABLE");
        boolean connected;
        volatile boolean finished;

        Session(PluginCall call, Operation operation) { this.call = call; this.operation = operation; }
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            if (session != this || connected) return;
            connected = true;
            worker.execute(() -> {
                try {
                    if (finished) return;
                    if (!status().equals("granted")) {
                        main.post(() -> fail("Shizuku is no longer authorized", "PERMISSION_DENIED"));
                    } else { operation.run(binder); }
                } catch (Exception error) {
                    main.post(() -> fail("Screen operation failed or the target changed", "NATIVE_ERROR"));
                }
            });
        }
        @Override public void onServiceDisconnected(ComponentName name) { fail("Screen service disconnected", "UNAVAILABLE"); }
        void finish(Runnable result) {
            if (session != this) return;
            session = null;
            finished = true;
            main.removeCallbacks(timeout);
            try { Shizuku.unbindUserService(args, this, true); }
            catch (RuntimeException error) {
                try { Shizuku.unbindUserService(args, this, false); } catch (RuntimeException ignored) {}
            }
            result.run();
        }
        void fail(String message, String code) { finish(() -> call.reject(message, code)); }
    }

    private void bind(PluginCall call, Operation operation) {
        if (closed || session != null || dialog != null) { call.reject("Screen operation unavailable or busy", "BUSY"); return; }
        if (!requirePermission(call)) { latest = null; return; }
        Session next = new Session(call, operation);
        session = next;
        // Give the transaction its bounded command time. A tap's own deadline expires first.
        main.postDelayed(next.timeout, 18_000);
        try { Shizuku.bindUserService(next.args, next); }
        catch (RuntimeException error) { next.fail("Could not bind screen service", "UNAVAILABLE"); }
    }

    private static byte[] transact(IBinder binder, int code, Snapshot snapshot, int x, int y) throws RemoteException {
        Parcel data = Parcel.obtain(), reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(ScreenService.DESCRIPTOR);
            if (snapshot != null) {
                data.writeByteArray(snapshot.digest());
                data.writeLong(snapshot.deadline());
                data.writeInt(x);
                data.writeInt(y);
            }
            if (!binder.transact(code, data, reply, 0)) throw new RemoteException("Unknown screen operation");
            reply.readException();
            return code == ScreenService.SNAPSHOT ? reply.createByteArray() : null;
        } finally { data.recycle(); reply.recycle(); }
    }

    private static Snapshot parse(byte[] raw) throws Exception {
        if (raw == null || raw.length == 0 || raw.length > ScreenService.MAX_BYTES) throw new IllegalStateException("Invalid hierarchy size");
        XmlPullParser parser = Xml.newPullParser();
        parser.setInput(new ByteArrayInputStream(raw), "UTF-8");
        if (parser.nextTag() != XmlPullParser.START_TAG || !"hierarchy".equals(parser.getName())) throw new IllegalStateException("Invalid hierarchy");
        Map<String, Target> targets = new LinkedHashMap<>();
        StringWriter writer = new StringWriter();
        org.xmlpull.v1.XmlSerializer xml = Xml.newSerializer();
        xml.setOutput(writer);
        xml.startTag(null, "screen");
        for (int event = parser.next(); event != XmlPullParser.END_DOCUMENT; event = parser.next()) {
            if (event != XmlPullParser.START_TAG || !"node".equals(parser.getName())) continue;
            if ("true".equals(parser.getAttributeValue(null, "password"))) continue;
            String app = parser.getAttributeValue(null, "package");
            String bounds = parser.getAttributeValue(null, "bounds");
            if (app == null || !app.matches("[A-Za-z0-9._]{1,200}") || bounds == null) continue;
            Matcher match = BOUNDS.matcher(bounds);
            if (!match.matches()) continue;
            Rect rect = new Rect(Integer.parseInt(match.group(1)), Integer.parseInt(match.group(2)),
                Integer.parseInt(match.group(3)), Integer.parseInt(match.group(4)));
            if (rect.isEmpty()) continue;
            String label = parser.getAttributeValue(null, "text");
            if (label == null || label.trim().isEmpty()) label = parser.getAttributeValue(null, "content-desc");
            if (label == null) continue;
            label = label.replaceAll("[\\p{Cntrl}\\p{Cf}]", "").trim();
            if (label.isEmpty()) continue;
            label = label.substring(0, label.offsetByCodePoints(0, Math.min(120, label.codePointCount(0, label.length()))));
            String id = "n" + targets.size();
            boolean clickable = "true".equals(parser.getAttributeValue(null, "clickable"))
                && "true".equals(parser.getAttributeValue(null, "enabled"));
            xml.startTag(null, "node").attribute(null, "id", id).attribute(null, "package", app)
                .attribute(null, "label", label).attribute(null, "bounds", bounds)
                .attribute(null, "clickable", String.valueOf(clickable)).endTag(null, "node");
            // IDs must remain unique even when an informational node is not a tap target.
            targets.put(id, clickable ? new Target(rect, label, app) : null);
        }
        xml.endTag(null, "screen");
        xml.flush();
        return new Snapshot(UUID.randomUUID().toString(), SystemClock.elapsedRealtime() + TTL_MS,
            ScreenService.digest(raw), writer.toString(), targets);
    }

    @PluginMethod public void snapshot(PluginCall call) {
        main.post(() -> {
            if (!foreground()) { call.reject("Snapshot requires the foreground host", "UNAVAILABLE"); return; }
            bind(call, binder -> {
                Snapshot snapshot = parse(transact(binder, ScreenService.SNAPSHOT, null, 0, 0));
                main.post(() -> {
                    Session active = session;
                    if (active == null || active.call != call) return;
                    active.finish(() -> {
                        if (!requirePermission(call)) { latest = null; return; }
                        latest = snapshot;
                        JSObject result = new JSObject();
                        result.put("id", snapshot.id()); result.put("xml", snapshot.xml());
                        call.resolve(result);
                    });
                });
            });
        });
    }

    private boolean foreground() {
        return !closed && !getActivity().isFinishing() && !getActivity().isDestroyed() && getActivity().hasWindowFocus();
    }

    @PluginMethod public void tap(PluginCall call) {
        main.post(() -> {
            if (!requirePermission(call)) { latest = null; return; }
            if (!foreground() || dialog != null || session != null) { call.reject("Confirmation requires the idle foreground host", "BUSY"); return; }
            Snapshot snapshot = latest;
            latest = null;
            if (snapshot == null || !snapshot.id().equals(call.getString("snapshotId")) || SystemClock.elapsedRealtime() >= snapshot.deadline()) {
                call.reject("Snapshot invalid, expired or consumed", "STALE_SNAPSHOT"); return;
            }
            Object rawX = call.getData().opt("x"), rawY = call.getData().opt("y");
            String requestedTarget = call.getString("targetId");
            Target target = snapshot.targets().get(requestedTarget);
            if (requestedTarget == null && rawX instanceof Integer x && rawY instanceof Integer y) {
                for (Target candidate : snapshot.targets().values()) {
                    if (candidate == null || !candidate.bounds().contains(x, y)) continue;
                    if (target != null) { target = null; break; }
                    target = candidate;
                }
            }
            if (!(rawX instanceof Integer x) || !(rawY instanceof Integer y) || target == null || !target.bounds().contains(x, y)) {
                call.reject("Coordinates do not identify a captured clickable target", "INVALID_ARGUMENT"); return;
            }
            dialog = new AlertDialog.Builder(getActivity()).setTitle("Confirm screen action")
                .setMessage("App: " + target.app() + "\nTarget: " + target.label() + "\nCoordinates: " + x + ", " + y)
                .setNegativeButton(android.R.string.cancel, (d, w) -> call.reject("User cancelled", "USER_CANCELLED"))
                .setPositiveButton("Tap", (d, w) -> {
                    d.dismiss();
                    dialog = null;
                    executeTap(call, snapshot, x, y);
                })
                .setOnCancelListener(d -> call.reject("User cancelled", "USER_CANCELLED")).create();
            dialog.setOnDismissListener(d -> { if (dialog == d) dialog = null; });
            dialog.show();
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
        });
    }

    private void executeTap(PluginCall call, Snapshot snapshot, int x, int y) {
        if (SystemClock.elapsedRealtime() >= snapshot.deadline()) { call.reject("Snapshot expired", "STALE_SNAPSHOT"); return; }
        bind(call, binder -> {
            transact(binder, ScreenService.TAP, snapshot, x, y);
            main.post(() -> {
                Session active = session;
                if (active != null && active.call == call) active.finish(call::resolve);
            });
        });
    }
}
