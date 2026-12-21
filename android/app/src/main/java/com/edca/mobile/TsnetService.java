package com.edca.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;
import edcatsnet.Edcatsnet;
import edcatsnet.Engine;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONArray;
import org.json.JSONObject;

// Only this private service process loads Go. No network listener is added.
public final class TsnetService extends Service {
    private static final String CH_PROGRESS = "edca_task_progress";
    private static final String CH_DONE = "edca_task_done";
    private static final int NOTIF_WATCH_ID = 47841;

    private volatile Engine engine;
    private final Object lifecycleLock = new Object();
    private final ConcurrentHashMap<String, String> pendingChunks = new ConcurrentHashMap<>();
    private final AtomicLong chunkSeq = new AtomicLong(1);
    private final AtomicLong watchSeq = new AtomicLong(0);
    private final AtomicInteger doneNotifSeq = new AtomicInteger(47900);
    private volatile String lastInterfaceSnapshot = "";

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CH_PROGRESS) == null) {
            NotificationChannel chProg = new NotificationChannel(
                CH_PROGRESS, "后台任务进度", NotificationManager.IMPORTANCE_LOW);
            chProg.setDescription("在后台持续跟踪电脑端 EDCA 群聊协作任务");
            nm.createNotificationChannel(chProg);
        }
        if (nm.getNotificationChannel(CH_DONE) == null) {
            NotificationChannel chDone = new NotificationChannel(
                CH_DONE, "任务完成通知", NotificationManager.IMPORTANCE_HIGH);
            chDone.setDescription("当电脑端群聊协作或定时任务完成时提醒");
            nm.createNotificationChannel(chDone);
        }
    }

    private PendingIntent launchAppIntent() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(this, 0, intent, flags);
    }

    private void startWatchForeground(String groupName) {
        try {
            ensureNotificationChannels();
            Notification n = new NotificationCompat.Builder(this, CH_PROGRESS)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("EDCA 正在后台跟进任务")
                .setContentText("群聊「" + groupName + "」执行中，完成后将自动通知")
                .setOngoing(true)
                .setSilent(true)
                .setContentIntent(launchAppIntent())
                .build();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIF_WATCH_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIF_WATCH_ID, n);
            }
        } catch (Exception ignored) {
            // Foreground promotion may be restricted on some OS states; watcher still runs while bound.
        }
    }

    private void stopWatchForeground() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                //noinspection deprecation
                stopForeground(true);
            }
        } catch (Exception ignored) {}
    }

    private void postTaskDoneNotification(String groupName, String snippet, boolean blocked) {
        try {
            ensureNotificationChannels();
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;
            String title = blocked
                ? ("EDCA · " + groupName + " 等待你拍板")
                : ("EDCA · " + groupName + " 任务已完成");
            String body = (snippet == null || snippet.trim().isEmpty())
                ? "电脑端群聊协作已结束，点击查看详细报告。"
                : snippet.trim();
            Notification n = new NotificationCompat.Builder(this, CH_DONE)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(launchAppIntent())
                .build();
            nm.notify(doneNotifSeq.incrementAndGet(), n);
        } catch (Exception ignored) {}
    }

    private void startBackgroundTaskWatcher(String peerId, String groupId, String groupName, String expectedRunId) {
        if (peerId.isEmpty() || groupId.isEmpty()) return;
        final long mySeq = watchSeq.incrementAndGet();
        final String safeName = (groupName == null || groupName.trim().isEmpty()) ? "群聊协作" : groupName.trim();
        startWatchForeground(safeName);
        Thread t = new Thread(() -> {
            try {
                // Poll every 6s up to 30 minutes until active_run finishes
                for (int i = 0; i < 300; i++) {
                    if (watchSeq.get() != mySeq) return;
                    Thread.sleep(6000);
                    if (watchSeq.get() != mySeq) return;
                    Engine cur = engine;
                    if (cur == null) return;
                    String reqPayload = new JSONObject()
                        .put("method", "GET")
                        .put("path", "/api/groups/" + groupId)
                        .toString();
                    String raw = cur.business(peerId, reqPayload);
                    JSONObject outer = new JSONObject(raw);
                    if (outer.optInt("status", 0) != 200) continue;
                    JSONObject data = outer.optJSONObject("data");
                    if (data == null) continue;
                    JSONObject activeRun = data.optJSONObject("active_run");
                    JSONObject grp = data.optJSONObject("group");
                    String status = grp != null ? grp.optString("status", "") : "";
                    if (activeRun == null && !"running".equals(status)) {
                        String snippet = "";
                        boolean blocked = false;
                        JSONArray msgs = data.optJSONArray("messages");
                        if (msgs != null) {
                            for (int idx = msgs.length() - 1; idx >= 0; idx--) {
                                JSONObject m = msgs.optJSONObject(idx);
                                if (m == null) continue;
                                if ("user".equals(m.optString("sender_type"))) continue;
                                String rid = m.optString("run_id", "");
                                if (!expectedRunId.isEmpty() && !rid.isEmpty() && !expectedRunId.equals(rid)) {
                                    continue;
                                }
                                snippet = m.optString("content", "").replaceAll("\\s+", " ").trim();
                                if (snippet.length() > 140) snippet = snippet.substring(0, 140) + "…";
                                JSONObject meta = m.optJSONObject("meta");
                                if (meta != null && meta.optBoolean("goal_blocked", false)) blocked = true;
                                break;
                            }
                        }
                        if (watchSeq.get() == mySeq) {
                            stopWatchForeground();
                            postTaskDoneNotification(safeName, snippet, blocked);
                        }
                        return;
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (watchSeq.get() == mySeq) stopWatchForeground();
            }
        }, "edca-task-watcher");
        t.setDaemon(true);
        t.start();
    }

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
                watchSeq.incrementAndGet();
                stopWatchForeground();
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
            if ("watch".equals(action)) {
                startBackgroundTaskWatcher(
                    args.optString("peerId", ""),
                    args.optString("groupId", ""),
                    args.optString("groupName", ""),
                    args.optString("runId", "")
                );
                return new JSONObject().put("ok", true).toString();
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
