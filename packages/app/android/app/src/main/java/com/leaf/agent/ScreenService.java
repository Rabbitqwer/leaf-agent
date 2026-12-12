package com.leaf.agent;

import android.content.Context;
import android.os.Binder;
import android.os.Parcel;
import android.os.RemoteException;
import android.os.SystemClock;
import android.system.Os;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;

/** Shizuku v13 UserService. No shell text or paths are accepted from clients. */
public final class ScreenService extends Binder {
    static final String DESCRIPTOR = "com.leaf.agent.ScreenService";
    static final int SNAPSHOT = FIRST_CALL_TRANSACTION;
    static final int TAP = FIRST_CALL_TRANSACTION + 1;
    static final int MAX_BYTES = 384 * 1024;
    private final int clientUid;

    public ScreenService(Context context) {
        clientUid = context.getApplicationInfo().uid;
    }

    @Override protected synchronized boolean onTransact(int code, Parcel data, Parcel reply, int flags) throws RemoteException {
        if (code == 0x00ffffff && Binder.getCallingUid() == android.os.Process.myUid()) {
            System.exit(0);
            return true;
        }
        if (code != SNAPSHOT && code != TAP) return super.onTransact(code, data, reply, flags);
        data.enforceInterface(DESCRIPTOR);
        if (Binder.getCallingUid() != clientUid) throw new SecurityException("Unexpected screen client");
        try {
            if (code == SNAPSHOT) {
                byte[] xml = capture();
                reply.writeNoException();
                reply.writeByteArray(xml);
            } else {
                byte[] expected = data.createByteArray();
                long deadline = data.readLong();
                int x = data.readInt();
                int y = data.readInt();
                if (expected == null || expected.length != 32 || x < 0 || y < 0 || SystemClock.elapsedRealtime() >= deadline
                    || !MessageDigest.isEqual(expected, digest(capture())) || SystemClock.elapsedRealtime() >= deadline) {
                    throw new IllegalStateException("Confirmed screen changed or expired");
                }
                run("/system/bin/input", "touchscreen", "tap", Integer.toString(x), Integer.toString(y));
                reply.writeNoException();
            }
        } catch (Exception error) {
            reply.writeException(new IllegalStateException("Screen operation failed"));
        }
        return true;
    }

    static byte[] digest(byte[] xml) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(xml);
    }

    private static byte[] capture() throws Exception {
        File file = File.createTempFile("leaf-hierarchy-", ".xml", new File("/data/local/tmp"));
        try {
            Os.chmod(file.getAbsolutePath(), 0600);
            run("/system/bin/uiautomator", "dump", file.getAbsolutePath());
            try (InputStream in = new FileInputStream(file); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                for (int count; (count = in.read(buffer)) != -1;) {
                    if (out.size() + count > MAX_BYTES) throw new IOException("Hierarchy exceeds limit");
                    out.write(buffer, 0, count);
                }
                return out.toByteArray();
            }
        } finally {
            if (!file.delete()) throw new IOException("Hierarchy cleanup failed");
        }
    }

    private static void run(String... argv) throws Exception {
        Process process = new ProcessBuilder(argv).redirectErrorStream(true).start();
        long deadline = SystemClock.elapsedRealtime() + 6000;
        try (InputStream stream = process.getInputStream()) {
            byte[] buffer = new byte[1024];
            while (SystemClock.elapsedRealtime() < deadline) {
                int count = stream.available();
                if (count > 0) stream.read(buffer, 0, Math.min(buffer.length, count));
                try {
                    if (process.exitValue() != 0) throw new IOException("Platform command failed");
                    return;
                } catch (IllegalThreadStateException running) { Thread.sleep(20); }
            }
            throw new IOException("Platform command timed out");
        } finally {
            process.destroy();
        }
    }
}
