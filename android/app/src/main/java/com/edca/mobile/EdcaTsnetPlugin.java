package com.edca.mobile;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.File;
import android.content.*;
import android.os.*;
import java.util.concurrent.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "EdcaTsnet")
public class EdcaTsnetPlugin extends Plugin {
    private static final String PREFS_NAME = "edca_tsnet_prefs";
    private static final String KEY_HOSTNAME = "hostname";
    private static final String KEY_CONTROL_URL = "control_url";
    private static final String KEY_PROTO_PORT = "proto_port";
    private static final String KEY_MOCK_MODE = "mock_mode";

    private static final int DEFAULT_PROTO_PORT = 47841;
    private static final int FORBIDDEN_EDCA_PORT = 47821;
    private static final String DEFAULT_HOSTNAME = "edca-mobile-proto";
    private static final String GO_BINDING_CLASS = "edcatsnet.Edcatsnet";

    private final ExecutorService controlExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService ioExecutor = Executors.newFixedThreadPool(4);

    private volatile ITsnet remote;
    private volatile boolean crashed;
    private volatile boolean destroyed;
    private volatile CountDownLatch ready;
    private boolean bound;
    private final ServiceConnection connection = new ServiceConnection() {
        public void onServiceConnected(ComponentName n, IBinder b) {
            remote = ITsnet.Stub.asInterface(b);
            CountDownLatch latch = ready;
            if (latch != null) latch.countDown();
        }
        public void onServiceDisconnected(ComponentName n) {
            crashed = true;
            remote = null;
            CountDownLatch latch = ready;
            if (latch != null) latch.countDown();
            if (!destroyed) controlExecutor.execute(() -> { if (crashed) release(); });
        }
    };

    private synchronized void release() {
        if (bound) {
            getContext().getApplicationContext().unbindService(connection);
            bound = false;
        }
        remote = null;
    }

    private synchronized void connect() throws Exception {
        if (remote != null && !crashed) return;
        release();
        crashed = false;
        ready = new CountDownLatch(1);
        Context ctx = getContext().getApplicationContext();
        bound = ctx.bindService(new Intent(ctx, TsnetService.class), connection, Context.BIND_AUTO_CREATE);
        if (!bound || !ready.await(10, TimeUnit.SECONDS) || remote == null) {
            release();
            throw new IllegalStateException("引擎进程启动超时或已退出");
        }
    }

    @Override protected void handleOnDestroy() {
        destroyed = true;
        controlExecutor.execute(this::release);
        controlExecutor.shutdown();
        ioExecutor.shutdown();
        super.handleOnDestroy();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private File stateDir() {
        File dir = new File(getContext().getNoBackupFilesDir(), "edca_tsnet_state");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private boolean isAarAvailable() {
        try {
            Class.forName(GO_BINDING_CLASS, false, getClass().getClassLoader());
            return true;
        } catch (ClassNotFoundException | LinkageError e) {
            return false;
        }
    }

    private JSObject buildSavedConfig() {
        SharedPreferences p = prefs();
        JSObject cfg = new JSObject();
        cfg.put("hostname", p.getString(KEY_HOSTNAME, DEFAULT_HOSTNAME));
        cfg.put("controlUrl", p.getString(KEY_CONTROL_URL, ""));
        cfg.put("protoPort", p.getInt(KEY_PROTO_PORT, DEFAULT_PROTO_PORT));
        cfg.put("mockMode", p.getBoolean(KEY_MOCK_MODE, false));
        return cfg;
    }

    @PluginMethod
    public void getEngineInfo(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", isAarAvailable());
        ret.put("usesSystemVpn", false);
        ret.put("stateDir", stateDir().getAbsolutePath());
        ret.put("config", buildSavedConfig());
        call.resolve(ret);
    }

    @PluginMethod
    public void configure(PluginCall call) {
        String hostname = call.getString("hostname", DEFAULT_HOSTNAME);
        String controlUrl = call.getString("controlUrl", "");
        int protoPort = call.getInt("protoPort", DEFAULT_PROTO_PORT);
        boolean mockMode = call.getBoolean("mockMode", false);

        if (protoPort == FORBIDDEN_EDCA_PORT || protoPort <= 0 || protoPort > 65535) {
            call.reject("Invalid protoPort; port 47821 is reserved for EDCA desktop daemon.");
            return;
        }

        JSObject current = buildSavedConfig();
        if (current.optString("hostname").equals(hostname) &&
                current.optString("controlUrl").equals(controlUrl) &&
                current.optInt("protoPort") == protoPort && current.optBoolean("mockMode") == mockMode) {
            JSObject reply = new JSObject();
            reply.put("ok",true);
            reply.put("available",isAarAvailable());
            reply.put("config",current);
            call.resolve(reply);
            return;
        }
        prefs().edit()
                .putString(KEY_HOSTNAME, hostname == null ? DEFAULT_HOSTNAME : hostname.trim())
                .putString(KEY_CONTROL_URL, controlUrl == null ? "" : controlUrl.trim())
                .putInt(KEY_PROTO_PORT, protoPort)
                .putBoolean(KEY_MOCK_MODE, mockMode)
                .apply();


        send(call, "configure");
    }

    private File crashFile() { return new File(stateDir(), "last-crash.tmp"); }

    // Only surface allowlisted code symbols. Discard raw crash text locally.
    private String crashHint() {
        StringBuilder hint = new StringBuilder();
        try (java.io.BufferedReader in = new java.io.BufferedReader(
                new java.io.InputStreamReader(getContext().openFileInput("tsnet.stage")))) {
            String stage = in.readLine();
            if (stage != null && stage.matches("load|interfaces|snapshot|create|start|watch"))
                hint.append(" · 阶段 ").append(stage);
        } catch (Exception ignored) {}
        File f = crashFile();
        try (java.io.BufferedReader in = new java.io.BufferedReader(new java.io.FileReader(f))) {
            int count = 0;
            for (int i = 0; i < 80 && count < 3; i++) {
                String line = in.readLine();
                if (line == null) break;
                if (line.startsWith("panic:")) hint.append(" · Go panic");
                if (line.startsWith("fatal error:")) hint.append(" · Go fatal");
                if (!line.startsWith("tailscale.com/") && !line.startsWith("edca.local/") &&
                    !line.startsWith("gvisor.dev/") && !line.startsWith("golang.org/")) continue;
                int end = line.lastIndexOf('(');
                if (end < 1 || end > 140) continue;
                String name = line.substring(0, end);
                if (name.matches("[a-zA-Z0-9_./()*-]+")) {
                    hint.append(" · ").append(name);
                    count++;
                }
            }
        } catch (Exception ignored) {} finally { f.delete(); }
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                android.app.ActivityManager am = getContext().getSystemService(android.app.ActivityManager.class);
                for (android.app.ApplicationExitInfo info : am.getHistoricalProcessExitReasons(null, 0, 6)) {
                    long age = System.currentTimeMillis() - info.getTimestamp();
                    if (info.getProcessName().equals(getContext().getPackageName() + ":tsnet") && age >= 0 && age < 10000) {
                        hint.append(" · Android ").append(info.getReason()).append("/").append(info.getStatus());
                        break;
                    }
                }
            } catch (RuntimeException ignored) {}
        }
        return hint.toString();
    }
    private String lastFailure = "";

    private void send(PluginCall call, String op) {
        boolean isLifecycle = "start".equals(op) || "stop".equals(op) || "configure".equals(op);
        ExecutorService targetPool = isLifecycle ? controlExecutor : ioExecutor;
        targetPool.execute(() -> {
            try {
                if (destroyed) return;
                if ("start".equals(op)) {
                    if (remote == null || crashed) {
                        crashFile().delete();
                        getContext().deleteFile("tsnet.stage");
                    }
                    lastFailure = "";
                    connect();
                }
                ITsnet service = remote;
                JSObject result = new JSObject();
                boolean reset = op.equals("configure") || op.equals("stop");
                if (service != null && !crashed) {
                    JSObject payload = buildSavedConfig();
                    if (op.equals("health") || op.equals("echo")) {
                        payload.put("targetUrl", call.getString("targetUrl", ""));
                        payload.put("message", call.getString("message", "ping"));
                    }
                    String raw;
                    if ("watch".equals(op)) {
                        String req = new JSONObject()
                            .put("peerId", call.getString("peerId", ""))
                            .put("groupId", call.getString("groupId", ""))
                            .put("groupName", call.getString("groupName", ""))
                            .put("runId", call.getString("runId", ""))
                            .toString();
                        raw = service.request("watch", req);
                    } else if ("business".equals(op)) {
                        String body = call.getString("payload", "");
                        String id = call.getString("peerId", "");
                        if (id.length()>128 || body.length()>131072) { call.reject("request_too_large"); return; }
                        String request = new JSONObject().put("peerId", id).put("payload", body).toString();
                        if (request.length()>300000) { call.reject("request_too_large"); return; }
                        JSONObject part = new JSONObject(service.request(op,request));
                        String chunkId = part.optString("id", "");
                        StringBuilder data = new StringBuilder();
                        while (true) {
                            if (!part.has("part")) { call.reject("business_response_failed"); return; }
                            data.append(part.getString("part"));
                            if (!part.getBoolean("more")) break;
                            String nextPayload = chunkId.isEmpty() ? "{}" : new JSONObject().put("id", chunkId).toString();
                            part = new JSONObject(service.request("next", nextPayload));
                        }
                        // Avoid reparsing entire memory/group lists as a Java object tree.
                        result.put("responseJson", data.toString());
                        call.resolve(result);
                        return;
                    } else raw = service.request(reset ? "stop" : op, payload.toString());
                    result = JSObject.fromJSONObject(new JSONObject(raw));
                    if (result.has("failure")) {
                        call.reject("互联引擎 · " + result.optString("failure"));
                        return;
                    }
                } else if (op.equals("business") || op.equals("health") || op.equals("echo")) {
                    call.reject("请手动启动互联引擎");
                    return;
                } else {
                    result.put("state", crashed && !reset ? "error" : "stopped");
                    if (crashed && !reset) {
                        if (lastFailure.isEmpty()) lastFailure = "互联进程退出" + crashHint();
                        result.put("last_error", lastFailure);
                    }
                    result.put("peers", new org.json.JSONArray());
                }
                if (reset) crashed = false;
                if (op.equals("configure")) {
                    result.put("ok",true);
                    result.put("config",buildSavedConfig());
                }
                result.put("available", isAarAvailable());
                call.resolve(result);
            } catch (Exception | LinkageError e) {
                // A bad response or oversized transaction is not a dead service.
                ITsnet current = remote;
                if (!(e instanceof DeadObjectException) && current != null && current.asBinder().isBinderAlive()) {
                    call.reject("互联请求失败 · " + op + " · " + e.getClass().getSimpleName());
                    return;
                }
                crashed = true;
                release();
                lastFailure = "互联进程异常退出 · " + op + " · " + e.getClass().getSimpleName() + crashHint();
                call.reject(lastFailure);
            }
        });
    }
    @PluginMethod public void start(PluginCall c) { send(c,"start"); }
    @PluginMethod public void stop(PluginCall c) { send(c,"stop"); }
    @PluginMethod public void getStatus(PluginCall c) { send(c,"status"); }
    @PluginMethod public void getPeers(PluginCall c) { send(c,"peers"); }
    @PluginMethod public void testHealth(PluginCall c) { send(c,"health"); }
    @PluginMethod public void business(PluginCall c) { send(c,"business"); }
    @PluginMethod public void testEcho(PluginCall c) { send(c,"echo"); }
    @PluginMethod public void watchTask(PluginCall c) { send(c,"watch"); }
}
