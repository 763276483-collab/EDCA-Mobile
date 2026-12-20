package com.edca.mobile;

import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import edcatsnet.Edcatsnet;
import edcatsnet.Engine;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONObject;

// Only this private service process loads Go. No network listener is added.
public final class TsnetService extends Service {
    private volatile Engine engine;
    private final Object lifecycleLock = new Object();
    private final ConcurrentHashMap<String, String> pendingChunks = new ConcurrentHashMap<>();
    private final AtomicLong chunkSeq = new AtomicLong(1);
    private volatile String lastInterfaceSnapshot = "";

    private void stage(String value) {
        try (java.io.FileOutputStream out = openFileOutput("tsnet.stage", MODE_PRIVATE)) {
            out.write(value.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        } catch (java.io.IOException ignored) {}
    }

    private final ITsnet.Stub binder = new ITsnet.Stub() {
        public String request(String action, String payload) {
            return dispatch(action, payload);
        }
    };
    @Override public IBinder onBind(Intent intent) { return binder; }

    private String nextChunk(String id) throws Exception {
        String rem = pendingChunks.remove(id);
        if (rem == null) rem = "";
        int end = Math.min(96000, rem.length());
        if (end > 0 && Character.isHighSurrogate(rem.charAt(end - 1))) end--;
        String part = rem.substring(0, end);
        String tail = rem.substring(end);
        boolean more = !tail.isEmpty();
        if (more) pendingChunks.put(id, tail);
        return new JSONObject().put("id", id).put("part", part).put("more", more).toString();
    }

    private String dispatch(String action, String payload) {
        try {
            JSONObject args = new JSONObject(payload);
            if ("stop".equals(action)) {
                synchronized (lifecycleLock) {
                    if (engine != null) engine.stop();
                    engine = null;
                    pendingChunks.clear();
                    lastInterfaceSnapshot = "";
                }
                return new JSONObject().put("state", "stopped").put("peers", new org.json.JSONArray()).toString();
            }
            if ("start".equals(action)) {
                synchronized (lifecycleLock) {
                    if (engine == null) {
                        stage("load");
                        Class.forName("edcatsnet.Edcatsnet");
                        if (!args.optBoolean("mockMode")) {
                            stage("interfaces");
                            String snapshot = snapshotInterfaces();
                            stage("snapshot");
                            Edcatsnet.updateInterfaces(snapshot);
                            lastInterfaceSnapshot = snapshot;
                        }
                        stage("create");
                        engine = Edcatsnet.newEngine(new java.io.File(getNoBackupFilesDir(), "edca_tsnet_state").getAbsolutePath(),
                            args.getString("hostname"), args.optString("controlUrl"), args.getInt("protoPort"), args.optBoolean("mockMode"));
                    }
                    stage("start");
                    String status = engine.start();
                    stage("watch");
                    return status;
                }
            }
            if ("next".equals(action)) {
                return nextChunk(args.optString("id", ""));
            }
            Engine current = engine;
            if ("business".equals(action)) {
                String full = current == null
                    ? new JSONObject().put("status", 503).toString()
                    : current.business(args.getString("peerId"), args.getString("payload"));
                String id = Long.toString(chunkSeq.getAndIncrement());
                pendingChunks.put(id, full);
                return nextChunk(id);
            }
            if (current == null) return new JSONObject().put("state", "stopped").put("peers", new org.json.JSONArray()).toString();
            switch (action) {
                case "status":
                    if (!args.optBoolean("mockMode")) {
                        try {
                            String snap = snapshotInterfaces();
                            if (!snap.isEmpty() && !snap.equals(lastInterfaceSnapshot)) {
                                Edcatsnet.updateInterfaces(snap);
                                lastInterfaceSnapshot = snap;
                            }
                        } catch (Exception ignored) { /* keep last valid snapshot */ }
                    }
                    return current.statusJSON();
                case "peers": return current.peersJSON();
                case "health": return current.testHealth(args.getString("targetUrl"));
                case "echo": return current.testEcho(args.getString("targetUrl"), args.optString("message"));
                default: throw new IllegalArgumentException("Unknown action");
            }
        } catch (Exception | LinkageError e) {
            return "{\"failure\":" + JSONObject.quote(diagnostic(e)) + "}";
        }
    }

    @Override public void onDestroy() {
        new Thread(() -> dispatch("stop", "{}")).start();
        super.onDestroy();
    }

    private static String snapshotInterfaces() {
        org.json.JSONArray list = new org.json.JSONArray();
        try {
            java.util.Enumeration<java.net.NetworkInterface> all =
                    java.net.NetworkInterface.getNetworkInterfaces();
            while (all != null && all.hasMoreElements()) {
                java.net.NetworkInterface n = all.nextElement();
                try {
                    if (!n.isUp()) continue;
                    org.json.JSONArray addresses = new org.json.JSONArray();
                    for (java.net.InterfaceAddress a : n.getInterfaceAddresses()) {
                        if (a == null || a.getAddress() == null) continue;
                        String host = a.getAddress().getHostAddress();
                        if (host != null) addresses.put(host.split("%", 2)[0] + "/" + a.getNetworkPrefixLength());
                    }
                    list.put(new JSONObject().put("Name", n.getName()).put("Index", n.getIndex())
                        .put("MTU", n.getMTU()).put("Loopback", n.isLoopback())
                        .put("PointToPoint", n.isPointToPoint()).put("Multicast", n.supportsMulticast())
                        .put("Addresses", addresses));
                } catch (java.net.SocketException ignored) { /* Interface disappeared. */ }
            }
            return list.toString();
        } catch (Exception unavailable) {
            return "";
        }
    }

    private static String diagnostic(Throwable cause) {
        for (int i = 0; i < 8 && cause.getCause() != null; i++) cause = cause.getCause();
        String detail = cause.getMessage();
        if (detail == null || detail.trim().isEmpty()) return cause.getClass().getSimpleName();
        detail = detail.replaceAll("(?i)https?://\\S+|tskey-\\S+|(?:token|secret|password)\\s*[:=]\\s*\\S+", "[hidden]");
        return cause.getClass().getSimpleName() + ": " + detail.substring(0, Math.min(detail.length(), 240));
    }

}
