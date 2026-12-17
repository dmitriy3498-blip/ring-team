package ru.ringteam.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Фоновая служба режима модема: проверки ключей и источников идут через
 * это устройство, а не через сервер.
 *
 * Цикл: /api/app/modem/poll → задачи → XrayChecker (xray вшит в APK) →
 * /api/app/modem/results. Незакрываемое уведомление показывает счётчик
 * проверок. Если сервер недоступен — служба просто ждёт связи.
 */
public class ModemService extends Service {

    private static final String CHANNEL_ID = "ring_modem";
    private static final int NOTIFY_ID = 4771;
    private static final long POLL_INTERVAL_MS = 15_000;
    private static final long LOCAL_CYCLE_MS = 5 * 60_000;
    private static final int CONNECT_ATTEMPTS = 6;
    private static final long RETRY_INTERVAL_MS = 10_000;

    private Thread worker;
    private volatile boolean running;
    private volatile int lastStatus;
    /** Текст уведомления нужно вернуть к обычному после восстановления сети. */
    private volatile boolean connectionIssue;
    private final AtomicInteger checksDone = new AtomicInteger(0);
    private final AtomicInteger checksOk = new AtomicInteger(0);
    private final AtomicInteger portSeq = new AtomicInteger(0);
    private PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForegroundCompat();
        acquireWakeLock();
        running = true;
        if (worker == null || !worker.isAlive()) {
            worker = new Thread(this::loop, "ring-modem");
            worker.start();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (worker != null) {
            worker.interrupt();
        }
        releaseWakeLock();
        super.onDestroy();
    }

    /**
     * Android 15+ ограничивает время работы dataSync-службы. Система
     * вызывает этот метод — завершаемся аккуратно, без падения.
     * @Override появится при сборке под SDK 35, сейчас компилируемся под 34.
     */
    public void onTimeout(int startId) {
        updateNotification("Система остановила фоновую проверку — откройте приложение");
        stopSelf();
    }

    public void onTimeout(int startId, int fgsType) {
        onTimeout(startId);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void startForegroundCompat() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID,
                    "Режим модема", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Фоновые проверки ключей через это устройство");
            nm.createNotificationChannel(ch);
        }
        Notification n = buildNotification("Включён режим модема · проверок: 0");
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFY_ID, n,
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIFY_ID, n);
        }
    }

    private Notification buildNotification(String text) {
        android.app.Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            b = new android.app.Notification.Builder(this, CHANNEL_ID);
        } else {
            b = new android.app.Notification.Builder(this);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        b.setSmallIcon(android.R.drawable.stat_sys_upload)
                .setContentTitle("Ring Team · Режим модема")
                .setContentText(text)
                .setContentIntent(PendingIntent.getActivity(this, 4771, open, flags))
                .setCategory(Notification.CATEGORY_SERVICE)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setShowWhen(false)
                .setOngoing(true)
                .setOnlyAlertOnce(true);
        return b.build();
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm == null) return;
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RingTeam:modem");
                wakeLock.setReferenceCounted(false);
            }
            if (!wakeLock.isHeld()) {
                // Продлеваем на каждом цикле: телефон не засыпает между poll.
                wakeLock.acquire(10 * 60_000L);
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
        }
    }

    private void updateNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.notify(NOTIFY_ID, buildNotification(
                "Включён режим модема · проверок: " + checksDone.get()
                        + " (рабочих: " + checksOk.get() + ")"));
    }

    private void updateNotification(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.notify(NOTIFY_ID, buildNotification(text));
    }

    private void loop() {
        int netFails = 0;
        while (running) {
            acquireWakeLock();
            try {
                JSONObject state = getSafe("/api/app/modem/poll");
                if (state == null) {
                    if (lastStatus == 401 || lastStatus == 403) {
                        // Токен устройства отозван — службе здесь делать нечего.
                        updateNotification("Устройство отвязано — режим модема остановлен");
                        stopSelf();
                        return;
                    }
                    if (lastStatus == 429) {
                        updateNotification("Сервер просит подождать — повтор через минуту");
                        Thread.sleep(60_000);
                        continue;
                    }
                    if (lastStatus == 404 || lastStatus == 405) {
                        // Сервер старой версии, но доступен: проверки всё
                        // равно идут на устройстве — локальный цикл.
                        connectionIssue = false;
                        updateNotification();
                        runLocalCycle();
                        Thread.sleep(LOCAL_CYCLE_MS);
                        continue;
                    }
                    // Сервер недоступен: 6 попыток с паузой 10 секунд.
                    connectionIssue = true;
                    netFails++;
                    if (netFails < CONNECT_ATTEMPTS) {
                        updateNotification("Нет связи с сервером — попытка "
                                + netFails + "/" + CONNECT_ATTEMPTS + "…");
                        Thread.sleep(RETRY_INTERVAL_MS);
                    } else {
                        // После первых попыток продолжаем держать в уведомлении
                        // именно состояние переподключения до успешного poll.
                        updateNotification("Нет связи с сервером — переподключение…");
                        Thread.sleep(30_000);
                        netFails = 0;
                    }
                    continue;
                }
                // getSafe() succeeded. The previous notification may still
                // say "reconnecting" because there were no tasks to report.
                // Restore the normal service status as soon as the poll works.
                if (connectionIssue) {
                    connectionIssue = false;
                    updateNotification();
                }
                netFails = 0;
                if (!state.optBoolean("enabled", false)) {
                    // Режим выключили — служба больше не нужна.
                    stopSelf();
                    return;
                }
                JSONArray tasks = state.optJSONArray("tasks");
                List<JSONObject> list = new ArrayList<>();
                if (tasks != null) {
                    for (int i = 0; i < tasks.length(); i++) {
                        JSONObject t = tasks.optJSONObject(i);
                        if (t != null) list.add(t);
                    }
                }
                if (!list.isEmpty()) {
                    runTasksAndReport(list);
                }
                Thread.sleep(POLL_INTERVAL_MS);
            } catch (InterruptedException e) {
                return;
            } catch (Exception e) {
                connectionIssue = true;
                updateNotification("Нет связи с сервером — повторю подключение");
                try {
                    Thread.sleep(POLL_INTERVAL_MS);
                } catch (InterruptedException ie) {
                    return;
                }
            } finally {
                releaseWakeLock();
            }
        }
    }

    /**
     * Выполнить задачи и отправить результаты.
     *
     * Сеть любая, где есть интернет (Wi-Fi или мобильная): ограничение
     * «только сотовая» снято — проверяем с того соединения, которое
     * реально использует устройство. Публичный IP сети уходит с
     * результатами (net_ip) — по нему видно, откуда шла проверка.
     */
    private void runTasksAndReport(List<JSONObject> list) {
        JSONArray results = new JSONArray();
        for (JSONObject task : list) {
            results.put(runTask(task));
        }
        JSONObject body = new JSONObject();
        try {
            body.put("results", results);
            // Публичный IP, с которого шли проверки (диагностика для админа,
            // как в «Связь Есть?» partner_network.ip).
            String ip = fetchPublicIp();
            if (ip != null) {
                body.put("net_ip", ip);
            }
        } catch (Exception ignored) {
        }
        if (!post("/api/app/modem/results", body)) {
            connectionIssue = true;
            updateNotification("Не удалось отправить результаты — повторю позже");
            return;
        }
        connectionIssue = false;
        updateNotification();
    }




    /** Публичный IPv4, с которого устройство выходит в интернет (эхо Яндекса). */
    private String fetchPublicIp() {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL("https://ipv4-internet.yandex.net/api/v0/ip").openConnection();
            c.setConnectTimeout(6000);
            c.setReadTimeout(6000);
            if (c.getResponseCode() == 200) {
                JSONObject j = new JSONObject(readAll(c.getInputStream()));
                String ip = j.optString("ip", "");
                return ip.isEmpty() ? null : ip;
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.disconnect();
        }
        return null;
    }

    /** Локальный цикл: берём источники из настроек парсера и проверяем ключи. */
    private void runLocalCycle() {
        try {
            JSONObject parser = get("/api/miniapp/parser");
            if (parser == null) {
                return;
            }
            JSONArray sources = parser.optJSONArray("sources");
            if (sources == null || sources.length() == 0) {
                return;
            }
            int limit = Math.min(sources.length(), 5);
            Set<String> keys = new LinkedHashSet<>();
            for (int i = 0; i < limit && keys.size() < 24; i++) {
                JSONObject src = sources.optJSONObject(i);
                String url = src == null ? sources.optString(i) : src.optString("url", "");
                if (url == null || url.isEmpty()) {
                    continue;
                }
                String body = fetchPlain(url);
                if (body == null) continue;
                keys.addAll(LinkTools.extractKeys(body));
            }
            if (keys.isEmpty()) {
                return;
            }
            int checked = 0;
            for (String key : keys) {
                if (!running || checked >= 24) break;
                int port = 20800 + (portSeq.incrementAndGet() % 500) * 2;
                JSONObject r = XrayChecker.checkKey(getApplicationContext(), key, port,
                        XrayChecker.taskKeyBudgetMs());
                if (r.optBoolean("ok", false)) {
                    checksOk.incrementAndGet();
                }
                checksDone.incrementAndGet();
                checked++;
            }
            if (checked > 0) {
                updateNotification();
            }
        } catch (Exception ignored) {
        }
    }

    /** Одна задача: keys — проверка ключей через xray, sources — чтение источников. */
    private JSONObject runTask(JSONObject task) {
        JSONObject out = new JSONObject();
        try {
            String id = task.optString("id", "");
            String kind = task.optString("kind", "");
            out.put("task_id", id);
            if ("keys".equals(kind)) {
                JSONArray keys = task.optJSONArray("keys");
                Set<String> unique = new LinkedHashSet<>();
                if (keys != null) {
                    for (int i = 0; i < keys.length() && unique.size() < 24; i++) {
                        String key = keys.optString(i, "").trim();
                        if (!key.isEmpty()) unique.add(key);
                    }
                }
                List<String> list = new ArrayList<>(unique);
                List<List<String>> buckets = new ArrayList<>();
                // 4 потока: 73 ключа ≈ 5–6 мин вместо 25 при трёх.
                for (int b = 0; b < Math.min(4, Math.max(1, list.size())); b++) {
                    buckets.add(new ArrayList<>());
                }
                for (int i = 0; i < list.size(); i++) {
                    buckets.get(i % buckets.size()).add(list.get(i));
                }

                final JSONArray[] slotResults = new JSONArray[buckets.size()];
                Thread[] threads = new Thread[buckets.size()];
                for (int b = 0; b < buckets.size(); b++) {
                    final int idx = b;
                    slotResults[idx] = new JSONArray();
                    threads[idx] = new Thread(() -> {
                        for (String key : buckets.get(idx)) {
                            if (!running) return;
                            int port = 20800 + (portSeq.incrementAndGet() % 500) * 2;
                            JSONObject r = XrayChecker.checkKey(getApplicationContext(), key, port,
                                    XrayChecker.taskKeyBudgetMs());
                            try {
                                JSONObject row = new JSONObject();
                                row.put("key", key);
                                row.put("ok", r.optBoolean("ok", false));
                                row.put("started", r.optBoolean("started", false));
                                row.put("ms", r.optLong("ms", 0));
                                String error = r.optString("error", "");
                                if (!error.isEmpty()) {
                                    row.put("error", error.length() > 300
                                            ? error.substring(error.length() - 300) : error);
                                }
                                synchronized (slotResults[idx]) {
                                    slotResults[idx].put(row);
                                }
                                checksDone.incrementAndGet();
                            } catch (Exception ignored) {
                            }
                        }
                    }, "ring-modem-" + idx);
                    threads[idx].start();
                }
                for (Thread t : threads) {
                    try {
                        // Бюджет ключа 14 c, 8 ключей на поток — с запасом 2 мин.
                        t.join(130_000);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                    }
                    if (t.isAlive()) {
                        t.interrupt();
                    }
                }

                JSONArray results = new JSONArray();
                Set<String> answered = new LinkedHashSet<>();
                for (JSONArray part : slotResults) {
                    synchronized (part) {
                        for (int i = 0; i < part.length(); i++) {
                            JSONObject row = part.optJSONObject(i);
                            if (row == null) continue;
                            String key = row.optString("key", "");
                            if (!key.isEmpty() && answered.add(key)) {
                                results.put(row);
                            }
                        }
                    }
                }
                // Каждый ключ должен получить строку ответа, иначе сервер
                // будет ждать таймаут и считать задачу потерянной.
                for (String key : list) {
                    if (answered.contains(key)) continue;
                    JSONObject row = new JSONObject();
                    row.put("key", key);
                    row.put("ok", false);
                    row.put("started", false);
                    row.put("ms", 0);
                    row.put("error", "проверка не завершилась за отведённое время");
                    results.put(row);
                }
                // Движок считается живым, только если xray запустился для
                // каждого ключа. Иначе сервер перепроверит ключи у себя,
                // а не покажет ложные «Рабочих: 0».
                boolean engineOk = !list.isEmpty() && results.length() == list.size();
                for (int i = 0; i < results.length() && engineOk; i++) {
                    JSONObject row = results.optJSONObject(i);
                    if (row == null || !row.optBoolean("started", false)) {
                        engineOk = false;
                    }
                }
                out.put("results", results);
                out.put("engine_ok", engineOk);
            } else if ("sources".equals(kind)) {
                JSONArray urls = task.optJSONArray("urls");
                Set<String> keys = new LinkedHashSet<>();
                int errors = 0;
                if (urls != null) {
                    for (int i = 0; i < urls.length() && keys.size() < 200; i++) {
                        String body = fetchPlain(urls.optString(i));
                        if (body == null) {
                            errors++;
                            continue;
                        }
                        keys.addAll(LinkTools.extractKeys(body));
                    }
                }
                JSONArray rows = new JSONArray();
                for (String key : keys) {
                    rows.put(key);
                }
                out.put("keys", rows);
                out.put("errors", errors);
            } else if ("url".equals(kind)) {
                String url = task.optString("url", "");
                int status = -1;
                long started = System.currentTimeMillis();
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(9000);
                    c.setReadTimeout(9000);
                    c.setInstanceFollowRedirects(false);
                    c.setRequestProperty("User-Agent", "RingTeamApp");
                    status = c.getResponseCode();
                } catch (Exception ignored) {
                } finally {
                    if (c != null) c.disconnect();
                }
                out.put("status", status);
                out.put("ms", System.currentTimeMillis() - started);
            }
        } catch (Exception e) {
            try {
                out.put("error", e.getMessage() == null ? "task error" : e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static String fetchPlain(String url) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(10000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "RingTeamApp");
            c.setRequestProperty("Accept-Encoding", "identity");
            int status = c.getResponseCode();
            if (status >= 400) {
                return null;
            }
            InputStream in = c.getInputStream();
            BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            char[] buf = new char[8192];
            int n;
            while ((n = r.read(buf)) > 0) {
                sb.append(buf, 0, n);
                if (sb.length() > 1024 * 1024) {
                    break;
                }
            }
            return sb.toString();
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ── HTTP к серверу с токеном устройства ─────────────────────────────

    private HttpURLConnection open(String path, boolean post) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(MainActivity.currentServer() + path).openConnection();
        c.setConnectTimeout(12000);
        c.setReadTimeout(20000);
        c.setRequestMethod(post ? "POST" : "GET");
        String token = MainActivity.currentToken();
        if (token != null && !token.isEmpty()) {
            c.setRequestProperty("X-App-Token", token);
        }
        if (post) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        }
        return c;
    }

    private JSONObject getSafe(String path) {
        try {
            return get(path);
        } catch (Exception e) {
            lastStatus = 0; // сеть недоступна
            return null;
        }
    }

    private JSONObject get(String path) throws Exception {
        HttpURLConnection c = open(path, false);
        try {
            int status = c.getResponseCode();
            lastStatus = status;
            if (status != 200) {
                return null;
            }
            return new JSONObject(readAll(c.getInputStream()));
        } finally {
            c.disconnect();
        }
    }

    private boolean post(String path, JSONObject body) {
        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection c = null;
            try {
                c = open(path, true);
                try (OutputStream os = c.getOutputStream()) {
                    os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = c.getResponseCode();
                if (status >= 200 && status < 300) {
                    return true;
                }
                lastStatus = status;
                if (status == 401 || status == 403) {
                    return false;
                }
            } catch (Exception e) {
                lastStatus = 0;
            } finally {
                if (c != null) c.disconnect();
            }
            try {
                Thread.sleep(1200);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return false;
    }

    private static String readAll(InputStream in) throws Exception {
        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        char[] buf = new char[8192];
        int n;
        while ((n = r.read(buf)) > 0) {
            sb.append(buf, 0, n);
        }
        return sb.toString();
    }

    /** Запуск/останов службы из MainActivity. */
    static void start(Context ctx, boolean enabled) {
        Intent intent = new Intent(ctx, ModemService.class);
        try {
            if (enabled) {
                if (Build.VERSION.SDK_INT >= 26) {
                    ctx.startForegroundService(intent);
                } else {
                    ctx.startService(intent);
                }
            } else {
                ctx.stopService(intent);
            }
        } catch (Exception e) {
            // Android 12+ может запретить старт foreground-службы из фона.
            // Пользователь увидит тост, а не падение приложения.
            try {
                android.widget.Toast.makeText(ctx,
                        "Не удалось запустить режим модема: " + e.getMessage(),
                        android.widget.Toast.LENGTH_LONG).show();
            } catch (Exception ignored) {
            }
        }
    }
}
