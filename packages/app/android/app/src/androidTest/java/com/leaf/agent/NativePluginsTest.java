package com.leaf.agent;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.util.UUID;
import org.junit.Test;
import org.junit.runner.RunWith;
import rikka.shizuku.Shizuku;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeFalse;

@RunWith(AndroidJUnit4.class)
public class NativePluginsTest {
    private static final class Call extends PluginCall {
        JSObject response;
        String error;
        boolean completed;
        Call(JSObject data) { super(null, "test", "test", "test", data); }
        @Override public void resolve(JSObject result) { response = result; completed = true; }
        @Override public void resolve() { completed = true; }
        @Override public void reject(String message, String code) { error = code; }
    }

    private static Call credential(String owner, String alias, String value) {
        JSObject data = new JSObject();
        data.put("owner", owner);
        data.put("alias", alias);
        if (value != null) data.put("value", value);
        return new Call(data);
    }

    @Test public void keystoreRoundTripAcrossActivityRecreation() {
        String owner = "instrumentation." + UUID.randomUUID(), alias = "api-key", secret = "leaf-test-" + UUID.randomUUID();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                SecureStorageNativePlugin store = (SecureStorageNativePlugin) activity.getBridge().getPlugin("SecureStorageNative").getInstance();
                Call write = credential(owner, alias, secret);
                store.set(write);
                assertTrue(write.error, write.completed);
                assertFalse(activity.getSharedPreferences("secure-secrets-v1", 0).getAll().values().stream().anyMatch(value -> value.toString().contains(secret)));
                Call other = credential(owner + "x", alias, null);
                store.has(other);
                assertEquals(Boolean.FALSE, other.response.getBool("exists"));
            });
            scenario.recreate();
            scenario.onActivity(activity -> {
                SecureStorageNativePlugin store = (SecureStorageNativePlugin) activity.getBridge().getPlugin("SecureStorageNative").getInstance();
                try { assertEquals(secret, store.readForTrustedHost(owner, alias)); }
                catch (Exception error) { throw new AssertionError(error); }
                Call remove = credential(owner, alias, null);
                store.remove(remove);
                assertEquals(Boolean.TRUE, remove.response.getBool("removed"));
                Call missing = credential(owner, alias, null);
                store.has(missing);
                assertEquals(Boolean.FALSE, missing.response.getBool("exists"));
            });
        }
    }

    @Test public void permissionReportsUnavailableWithoutShizukuBinder() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                assumeFalse(Shizuku.pingBinder());
                ShizukuNativePlugin screen = (ShizukuNativePlugin) activity.getBridge().getPlugin("ShizukuNative").getInstance();
                Call call = new Call(new JSObject());
                screen.permission(call);
                assertEquals("unavailable", call.response.getString("status"));
            });
        }
    }
}
