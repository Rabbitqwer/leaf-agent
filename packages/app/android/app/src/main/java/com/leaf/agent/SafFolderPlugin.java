package com.leaf.agent;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.util.Log;
import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Android Storage Access Framework bridge for workspace folders.
 *
 * The web layer only ever receives opaque content:// URIs. Every operation is
 * checked against the persisted tree grants created by the folder picker, so a
 * plugin cannot use this bridge to read arbitrary content providers.
 */
@CapacitorPlugin(name = "SafFolder")
public class SafFolderPlugin extends Plugin {
    private static final int MAX_READ_BYTES = 8 * 1024 * 1024;
    private static final String MIME_FILE = "text/plain";
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    // Shared across plugin instances: an Activity restart during the system
    // picker must not lose the grant before the first document operation.
    private static final Set<String> issued = ConcurrentHashMap.newKeySet();
    private SharedPreferences grants;
    private volatile boolean closed;

    @Override public void load() {
        grants = getContext().getSharedPreferences("saf-grants-v1", Context.MODE_PRIVATE);
    }

    /** Capacitor saves the pending pick call across Activity recreation only when this is non-null. */
    @Override public Bundle saveInstanceState() { return new Bundle(); }

    @Override protected void handleOnDestroy() {
        closed = true;
        main.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        super.handleOnDestroy();
    }

    static void rememberPickedTree(Context context, Uri uri, int intentFlags) {
        if (uri == null || !"content".equals(uri.getScheme()) || !DocumentsContract.isTreeUri(uri)) return;
        issued.add(uri.toString());
        try {
            context.getSharedPreferences("saf-grants-v1", Context.MODE_PRIVATE)
                .edit().putString(uri.toString(), "1").apply();
        } catch (RuntimeException ignored) {}
        int flags = intentFlags & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if (flags == 0) flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        try { context.getContentResolver().takePersistableUriPermission(uri, flags); }
        catch (RuntimeException ignored) {}
    }

    @PluginMethod public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null
            ? result.getData().getData() : null;
        if (uri == null) { call.reject("Folder selection cancelled", "CANCELLED"); return; }
        rememberPickedTree(getContext(), uri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        DocumentFile folder = DocumentFile.fromTreeUri(getContext(), uri);
        if (folder == null || !folder.isDirectory() || !folder.canRead() || !folder.canWrite()) {
            call.reject("Folder is not writable", "PERMISSION_DENIED");
            return;
        }
        JSObject reply = new JSObject();
        reply.put("uri", uri.toString());
        String name = folder.getName();
        reply.put("name", name == null || name.trim().isEmpty() ? "文件夹" : name.trim());
        call.resolve(reply);
    }

    /** Compare tree ids first; providers may encode tree/document URIs differently. */
    private static boolean under(Uri granted, Uri candidate) {
        if (!"content".equals(candidate.getScheme())) return false;
        if (!granted.getScheme().equals(candidate.getScheme())) return false;
        if (!granted.getAuthority().equals(candidate.getAuthority())) return false;
        try {
            String grantedTree = DocumentsContract.getTreeDocumentId(granted);
            String candidateTree = DocumentsContract.getTreeDocumentId(candidate);
            if (grantedTree != null && grantedTree.equals(candidateTree)) return true;
        } catch (RuntimeException ignored) {}
        String base = granted.getPath();
        String path = candidate.getPath();
        if (base == null || path == null) return false;
        while (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
        return path.equals(base) || path.startsWith(base + "/");
    }

    private Uri uriFrom(PluginCall call, String key) {
        String raw = call.getString(key);
        if (raw == null || raw.isEmpty() || raw.length() > 4096) {
            Log.w("LeafSaf", "Rejected SAF uri: missing or invalid " + key);
            return null;
        }
        Uri uri;
        try { uri = Uri.parse(raw); } catch (RuntimeException error) {
            Log.w("LeafSaf", "Rejected SAF uri: unparsable " + key);
            return null;
        }
        if (!"content".equals(uri.getScheme())) {
            Log.w("LeafSaf", "Rejected SAF uri: scheme is not content");
            return null;
        }
        if (issued.contains(uri.toString())) return uri;
        if (grants != null) {
            for (String tree : grants.getAll().keySet()) {
                try { if (under(Uri.parse(tree), uri)) return uri; } catch (RuntimeException ignored) {}
            }
        }
        for (UriPermission permission : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (!permission.isReadPermission() || !permission.isWritePermission()) continue;
            if (under(permission.getUri(), uri)) return uri;
        }
        Log.w("LeafSaf", "Rejected SAF uri scheme=" + uri.getScheme()
            + ", authority=" + uri.getAuthority()
            + ", grants=" + (grants == null ? -1 : grants.getAll().size()));
        return null;
    }

    private DocumentFile document(Uri uri) {
        return DocumentsContract.isTreeUri(uri)
            ? DocumentFile.fromTreeUri(getContext(), uri)
            : DocumentFile.fromSingleUri(getContext(), uri);
    }

    private static String validName(String name) {
        if (name == null) return null;
        String value = name.trim();
        if (value.isEmpty() || value.length() > 200 || value.equals(".") || value.equals("..")) return null;
        if (value.indexOf('/') >= 0 || value.indexOf('\\') >= 0 || value.indexOf('\0') >= 0) return null;
        return value;
    }

    private void reply(PluginCall call, JSObject result) {
        main.post(() -> { if (!closed) call.resolve(result); });
    }

    private void fail(PluginCall call, String message, String code) {
        main.post(() -> { if (!closed) call.reject(message, code); });
    }

    private static JSObject entry(DocumentFile file) {
        JSObject item = new JSObject();
        item.put("uri", file.getUri().toString());
        String name = file.getName();
        item.put("name", name == null ? "" : name);
        item.put("kind", file.isDirectory() ? "directory" : "file");
        return item;
    }

    @PluginMethod public void check(PluginCall call) {
        Uri uri = uriFrom(call, "uri");
        if (uri == null) { call.reject("URI is outside the granted folders", "PERMISSION_DENIED"); return; }
        worker.execute(() -> {
            DocumentFile file = document(uri);
            boolean granted = file != null && file.isDirectory() && file.canRead() && file.canWrite();
            JSObject result = new JSObject();
            result.put("status", granted ? "granted" : "denied");
            reply(call, result);
        });
    }

    @PluginMethod public void list(PluginCall call) {
        Uri uri = uriFrom(call, "uri");
        if (uri == null) { call.reject("URI is outside the granted folders", "PERMISSION_DENIED"); return; }
        worker.execute(() -> {
            try {
                DocumentFile directory = document(uri);
                if (directory == null || !directory.isDirectory()) { fail(call, "Folder not found", "NOT_FOUND"); return; }
                JSArray entries = new JSArray();
                for (DocumentFile child : directory.listFiles()) {
                    issued.add(child.getUri().toString());
                    entries.put(entry(child));
                }
                JSObject result = new JSObject();
                result.put("entries", entries);
                reply(call, result);
            } catch (RuntimeException error) { fail(call, "Could not list folder", "NATIVE_ERROR"); }
        });
    }

    /**
     * Some document providers append the MIME extension to createFile(), e.g.
     * asking for "note.md" with text/plain can produce "note.md.txt". Create
     * first, then rename to the exact display name the web layer expects.
     */
    private DocumentFile createExactFile(DocumentFile parent, String name) {
        DocumentFile created = parent.createFile(MIME_FILE, name);
        if (created == null) return null;
        if (name.equals(created.getName())) return created;
        try {
            Uri renamed = DocumentsContract.renameDocument(
                getContext().getContentResolver(), created.getUri(), name);
            if (renamed != null) {
                DocumentFile candidate = DocumentFile.fromSingleUri(getContext(), renamed);
                if (candidate != null && candidate.exists() && name.equals(candidate.getName())) {
                    return candidate;
                }
            }
            DocumentFile found = parent.findFile(name);
            if (found != null && found.isFile()) return found;
        } catch (Exception ignored) {
            // Fall back to the provider's actual name; the web layer uses it.
        }
        return created;
    }

    @PluginMethod public void child(PluginCall call) {
        Uri parentUri = uriFrom(call, "parentUri");
        String name = validName(call.getString("name"));
        String kind = call.getString("kind", "file");
        boolean create = Boolean.TRUE.equals(call.getBoolean("create", false));
        if (parentUri == null) { call.reject("URI is outside the granted folders", "PERMISSION_DENIED"); return; }
        if (name == null || (!kind.equals("file") && !kind.equals("directory"))) {
            call.reject("Invalid child name or kind", "INVALID_ARGUMENT");
            return;
        }
        worker.execute(() -> {
            try {
                DocumentFile parent = document(parentUri);
                if (parent == null || !parent.isDirectory()) { fail(call, "Folder not found", "NOT_FOUND"); return; }
                boolean directory = kind.equals("directory");
                DocumentFile match = null;
                for (DocumentFile candidate : parent.listFiles()) {
                    if (name.equals(candidate.getName()) && candidate.isDirectory() == directory) { match = candidate; break; }
                }
                if (match == null && create) {
                    match = directory ? parent.createDirectory(name) : createExactFile(parent, name);
                }
                if (match == null) { fail(call, "Entry not found", "NOT_FOUND"); return; }
                issued.add(match.getUri().toString());
                JSObject result = new JSObject();
                result.put("entry", entry(match));
                reply(call, result);
            } catch (RuntimeException error) { fail(call, "Could not create entry", "NATIVE_ERROR"); }
        });
    }

    @PluginMethod public void read(PluginCall call) {
        Uri uri = uriFrom(call, "uri");
        if (uri == null) { call.reject("URI is outside the granted folders", "PERMISSION_DENIED"); return; }
        worker.execute(() -> {
            try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
                if (input == null) { fail(call, "File not found", "NOT_FOUND"); return; }
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                byte[] buffer = new byte[16 * 1024];
                int total = 0, read;
                while ((read = input.read(buffer)) >= 0) {
                    total += read;
                    if (total > MAX_READ_BYTES) { fail(call, "File is too large", "TOO_LARGE"); return; }
                    output.write(buffer, 0, read);
                }
                DocumentFile file = document(uri);
                JSObject result = new JSObject();
                result.put("text", output.toString(StandardCharsets.UTF_8.name()));
                result.put("lastModified", file == null ? 0L : file.lastModified());
                reply(call, result);
            } catch (Exception error) { fail(call, "Could not read file", "NATIVE_ERROR"); }
        });
    }

    @PluginMethod public void write(PluginCall call) {
        Uri uri = uriFrom(call, "uri");
        String text = call.getString("text");
        if (uri == null) { call.reject("URI is outside the granted folders", "PERMISSION_DENIED"); return; }
        if (text == null || text.length() > MAX_READ_BYTES) { call.reject("Invalid file content", "INVALID_ARGUMENT"); return; }
        worker.execute(() -> {
            try {
                OutputStream output;
                try { output = getContext().getContentResolver().openOutputStream(uri, "wt"); }
                catch (RuntimeException error) { output = getContext().getContentResolver().openOutputStream(uri, "w"); }
                if (output == null) { fail(call, "File not found", "NOT_FOUND"); return; }
                try (OutputStream stream = output) {
                    stream.write(text.getBytes(StandardCharsets.UTF_8));
                    stream.flush();
                }
                reply(call, new JSObject());
            } catch (Exception error) { fail(call, "Could not write file", "NATIVE_ERROR"); }
        });
    }

    @PluginMethod public void remove(PluginCall call) {
        Uri parentUri = uriFrom(call, "parentUri");
        String name = validName(call.getString("name"));
        boolean recursive = Boolean.TRUE.equals(call.getBoolean("recursive", false));
        if (parentUri == null) { call.reject("URI is outside the granted folders", "PERMISSION_DENIED"); return; }
        if (name == null) { call.reject("Invalid entry name", "INVALID_ARGUMENT"); return; }
        worker.execute(() -> {
            try {
                DocumentFile parent = document(parentUri);
                DocumentFile match = parent == null ? null : parent.findFile(name);
                if (match == null) { fail(call, "Entry not found", "NOT_FOUND"); return; }
                if (!deleteTree(match, recursive)) { fail(call, "Could not remove entry", "NATIVE_ERROR"); return; }
                reply(call, new JSObject());
            } catch (RuntimeException error) { fail(call, "Could not remove entry", "NATIVE_ERROR"); }
        });
    }

    private static boolean deleteTree(DocumentFile file, boolean recursive) {
        if (file.isDirectory() && recursive) {
            for (DocumentFile child : file.listFiles()) deleteTree(child, true);
        }
        return file.delete();
    }
}
