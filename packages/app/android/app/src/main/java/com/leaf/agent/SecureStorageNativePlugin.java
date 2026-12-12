package com.leaf.agent;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "SecureStorageNative")
public class SecureStorageNativePlugin extends Plugin {
    private static final String KEY_ALIAS = "leaf.agent.secrets.v1";
    private static final int IV_BYTES = 12;
    private SharedPreferences store;

    @Override public void load() {
        store = getContext().getSharedPreferences("secure-secrets-v1", Context.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (keys.containsAlias(KEY_ALIAS)) return (SecretKey) keys.getKey(KEY_ALIAS, null);
        if (!create) throw new IllegalStateException("Keystore encryption key is unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).setRandomizedEncryptionRequired(true).build());
        return generator.generateKey();
    }

    private static String storageKey(String owner, String alias) {
        if (owner == null || !owner.matches("[a-zA-Z0-9._-]{1,80}") || alias == null || !alias.matches("[a-zA-Z0-9._-]{1,120}")) return null;
        return Base64.encodeToString(owner.getBytes(StandardCharsets.UTF_8), Base64.URL_SAFE | Base64.NO_WRAP) + "." + alias;
    }

    private static String storageKey(PluginCall call) { return storageKey(call.getString("owner"), call.getString("alias")); }

    @PluginMethod public synchronized void has(PluginCall call) {
        String name = storageKey(call);
        if (name == null) { call.reject("Valid owner and alias are required", "INVALID_ARGUMENT"); return; }
        try {
            boolean exists = store.contains(name);
            if (exists) key(false);
            JSObject result = new JSObject();
            result.put("exists", exists);
            call.resolve(result);
        } catch (Exception error) { call.reject("Secure storage unavailable", "SECURE_STORAGE_ERROR"); }
    }

    /** For a native provider authorized by the host. This method is not registered on the JS bridge. */
    synchronized String readForTrustedHost(String owner, String alias) throws Exception {
        String name = storageKey(owner, alias);
        if (name == null) throw new IllegalArgumentException("Invalid owner or alias");
        String stored = store.getString(name, null);
        if (stored == null) return null;
        byte[] blob = Base64.decode(stored, Base64.NO_WRAP);
        if (blob.length < IV_BYTES + 16) throw new IllegalStateException("Invalid encrypted value");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, blob, 0, IV_BYTES));
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(blob, IV_BYTES, blob.length - IV_BYTES), StandardCharsets.UTF_8);
    }

    @PluginMethod public synchronized void set(PluginCall call) {
        String name = storageKey(call), value = call.getString("value");
        byte[] plaintext = value == null ? null : value.getBytes(StandardCharsets.UTF_8);
        if (name == null || plaintext == null || plaintext.length > 16_384) { call.reject("Invalid owner, alias or value", "INVALID_ARGUMENT"); return; }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key(store.getAll().isEmpty()));
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            byte[] ciphertext = cipher.doFinal(plaintext), iv = cipher.getIV();
            if (iv.length != IV_BYTES) throw new IllegalStateException("Unexpected IV format");
            byte[] blob = new byte[IV_BYTES + ciphertext.length];
            System.arraycopy(iv, 0, blob, 0, IV_BYTES);
            System.arraycopy(ciphertext, 0, blob, IV_BYTES, ciphertext.length);
            if (!store.edit().putString(name, Base64.encodeToString(blob, Base64.NO_WRAP)).commit()) throw new IllegalStateException("Unable to persist secure value");
            call.resolve();
        } catch (Exception error) { call.reject("Secure storage unavailable", "SECURE_STORAGE_ERROR"); }
        finally { java.util.Arrays.fill(plaintext, (byte) 0); }
    }

    @PluginMethod public synchronized void remove(PluginCall call) {
        String name = storageKey(call);
        if (name == null) { call.reject("Valid owner and alias are required", "INVALID_ARGUMENT"); return; }
        try {
            boolean exists = store.contains(name);
            if (exists && !store.edit().remove(name).commit()) throw new IllegalStateException("Unable to remove secure value");
            JSObject result = new JSObject();
            result.put("removed", exists);
            call.resolve(result);
        } catch (Exception error) { call.reject("Secure storage unavailable", "SECURE_STORAGE_ERROR"); }
    }
}
