package ru.ringteam.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Проверка ключей через собственный xray (режим модема).
 *
 * Бинарник лежит в APK как lib/arm64-v8a/libxray.so — система кладёт его
 * в nativeLibraryDir, откуда его можно запускать (data dir на API 29+
 * исполнять нельзя). Для каждого ключа собирается конфиг xray с локальным
 * SOCKS-входом, процесс запускается, через прокси запрашивается
 * generate_204 — ответ 200/204 означает рабочий ключ.
 *
 * Важно: ключи из подписок бывают очень разными (reality, ws, grpc,
 * httpupgrade, xhttp, alpn, IPv6, base64url). Парсер ниже собирает для
 * xray корректный streamSettings и не падает на незнакомых полях.
 */
public final class XrayChecker {

    private static final String[] TEST_URLS = {
            "http://cp.cloudflare.com/generate_204",
            "http://connectivitycheck.gstatic.com/generate_204",
            "https://www.gstatic.com/generate_204"
    };
    private static final long START_WAIT_MS = 6000;
    private static final long KEY_DEADLINE_MS = 25000;
    private static final long TASK_KEY_BUDGET_MS = 14000;
    private static final int HTTP_TIMEOUT_MS = 4500;
    private static final int MAX_ERROR_CHARS = 400;

    private XrayChecker() {
    }

    /** Бюджет одного ключа внутри пакетной задачи: 24 ключа / 3 потока. */
    static long taskKeyBudgetMs() {
        return TASK_KEY_BUDGET_MS;
    }

    /** Путь к бинарнику или null, если ABI не поддерживается. */
    public static String binaryPath(android.content.Context ctx) {
        String dir = ctx.getApplicationInfo().nativeLibraryDir;
        if (dir == null) {
            return null;
        }
        File f = new File(dir, "libxray.so");
        if (!f.exists()) {
            return null;
        }
        if (!f.canExecute()) {
            // На некоторых прошивках после установки теряется execute-бит.
            // Попробовать вернуть его не вредно; если нельзя — честно null.
            if (!f.setExecutable(true, false)) {
                return null;
            }
        }
        return f.getAbsolutePath();
    }

    public static boolean supported(android.content.Context ctx) {
        return binaryPath(ctx) != null;
    }

    /** Проверяет один ключ. Возвращает {ok, ms, started, error}. */
    public static JSONObject checkKey(android.content.Context ctx, String key, int socksPort) {
        return checkKey(ctx, key, socksPort, KEY_DEADLINE_MS);
    }

    /**
     * Проверяет ключ с ограничением времени. Пакет из 24 ключей делится на
     * 3 потока — при бюджете 14 c задача гарантированно укладывается в
     * серверный таймаут 150 c, даже если все ключи мертвы.
     */
    static JSONObject checkKey(android.content.Context ctx, String key, int socksPort, long budgetMs) {
        long started = System.currentTimeMillis();
        long deadline = started + Math.max(2000, budgetMs);
        if (socksPort <= 0 || socksPort > 65535) {
            return fail("некорректный порт проверки", started, false);
        }
        String bin = binaryPath(ctx);
        if (bin == null) {
            return fail("xray недоступен на этом устройстве", started, false);
        }
        JSONObject outbound = outboundForKey(key);
        if (outbound == null) {
            return fail("не удалось разобрать ключ", started, false);
        }

        Process process = null;
        File cfg = null;
        LogCollector logs = null;
        boolean engineStarted = false;
        try {
            JSONObject config = buildConfig(socksPort, outbound);
            cfg = new File(ctx.getCacheDir(),
                    "modem-" + socksPort + "-" + System.nanoTime() + ".json");
            try (OutputStream os = new FileOutputStream(cfg)) {
                os.write(config.toString().getBytes(StandardCharsets.UTF_8));
            }

            ProcessBuilder pb = new ProcessBuilder(bin, "run", "-c", cfg.getAbsolutePath());
            pb.redirectErrorStream(true);
            process = pb.start();
            logs = new LogCollector(process.getInputStream());
            logs.start();

            long startBudget = Math.min(START_WAIT_MS, Math.max(0, deadline - System.currentTimeMillis()));
            if (!waitForPort(process, socksPort, startBudget)) {
                return fail("xray не открыл порт проверки" + tail(logs), started, false);
            }
            engineStarted = true;

            int code = -1;
            String lastError = "нет ответа через прокси";
            outer:
            for (String testUrl : TEST_URLS) {
                for (int attempt = 0; attempt < 2; attempt++) {
                    long left = deadline - System.currentTimeMillis();
                    if (left < 500) {
                        break outer;
                    }
                    if (!process.isAlive()) {
                        lastError = "xray завершился с кодом " + process.exitValue();
                        break outer;
                    }
                    code = probeThroughSocks(testUrl, socksPort,
                            (int) Math.min(HTTP_TIMEOUT_MS, left));
                    if (code == 200 || code == 204) {
                        break outer;
                    }
                    if (code > 0) {
                        lastError = "HTTP " + code + " от " + testUrl;
                        break; // следующий тестовый адрес
                    }
                    try {
                        Thread.sleep(300);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        return fail("прервано", started, engineStarted);
                    }
                }
            }

            if (code == 200 || code == 204) {
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("started", true);
                res.put("ms", System.currentTimeMillis() - started);
                return res;
            }
            return fail(lastError + tail(logs), started, engineStarted);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return fail("прервано", started, engineStarted);
        } catch (Exception e) {
            String message = e.getMessage() == null ? "ошибка проверки" : e.getMessage();
            return fail(message + tail(logs), started, engineStarted);
        } finally {
            quit(process);
            if (logs != null) {
                logs.interrupt();
            }
            if (cfg != null && cfg.exists()) {
                //noinspection ResultOfMethodCallIgnored
                cfg.delete();
            }
        }
    }

    private static JSONObject fail(String message, long started, boolean engineStarted) {
        JSONObject res = new JSONObject();
        try {
            res.put("ok", false);
            res.put("started", engineStarted);
            res.put("ms", System.currentTimeMillis() - started);
            String text = message == null ? "ошибка" : message;
            if (text.length() > MAX_ERROR_CHARS) {
                text = text.substring(text.length() - MAX_ERROR_CHARS);
            }
            res.put("error", text);
        } catch (Exception ignored) {
        }
        return res;
    }

    private static String tail(LogCollector logs) {
        if (logs == null) {
            return "";
        }
        try {
            Thread.sleep(120);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        String text = logs.tail();
        return text.isEmpty() ? "" : ": " + text;
    }

    private static boolean waitForPort(Process process, int port, long timeoutMs) {
        if (timeoutMs <= 0) {
            return false;
        }
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            if (!process.isAlive()) {
                return false;
            }
            Socket socket = new Socket();
            try {
                socket.connect(new InetSocketAddress("127.0.0.1", port), 250);
                return true;
            } catch (Exception ignored) {
            } finally {
                try {
                    socket.close();
                } catch (Exception ignored) {
                }
            }
            try {
                Thread.sleep(120);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return false;
    }

    /** GET через локальный SOCKS5. Возвращает HTTP-код или -1. */
    private static int probeThroughSocks(String testUrl, int socksPort, int timeoutMs) {
        HttpURLConnection conn = null;
        int timeout = Math.max(500, timeoutMs);
        try {
            Proxy proxy = new Proxy(Proxy.Type.SOCKS,
                    new InetSocketAddress("127.0.0.1", socksPort));
            conn = (HttpURLConnection) new URL(testUrl).openConnection(proxy);
            conn.setConnectTimeout(timeout);
            conn.setReadTimeout(timeout);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", "RingTeamModem/1.0");
            conn.setRequestProperty("Connection", "close");
            return conn.getResponseCode();
        } catch (Exception e) {
            return -1;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static void quit(Process process) {
        if (process == null) {
            return;
        }
        try {
            process.destroy();
            if (!process.waitFor(900, TimeUnit.MILLISECONDS)) {
                process.destroyForcibly();
            }
        } catch (Exception ignored) {
            process.destroyForcibly();
        }
    }

    /** Читает stdout xray в фоне, чтобы процесс не встал на заполненном pipe. */
    private static final class LogCollector extends Thread {
        private static final int LIMIT = 3000;
        private final InputStream in;
        private final StringBuilder buffer = new StringBuilder();

        LogCollector(InputStream in) {
            super("ring-xray-log");
            setDaemon(true);
            this.in = in;
        }

        @Override
        public void run() {
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(in, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    synchronized (buffer) {
                        buffer.append(line).append('\n');
                        if (buffer.length() > LIMIT) {
                            buffer.delete(0, buffer.length() - LIMIT);
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }

        String tail() {
            String text;
            synchronized (buffer) {
                text = buffer.toString().trim();
            }
            if (text.length() > MAX_ERROR_CHARS) {
                text = text.substring(text.length() - MAX_ERROR_CHARS);
            }
            return text.replace('\n', ' ').replace('\r', ' ').trim();
        }
    }

    // ── конфиг xray ─────────────────────────────────────────────────────

    static JSONObject buildConfig(int socksPort, JSONObject outbound) throws Exception {
        JSONObject log = new JSONObject();
        log.put("loglevel", "warning");

        JSONObject inbound = new JSONObject();
        inbound.put("listen", "127.0.0.1");
        inbound.put("port", socksPort);
        inbound.put("protocol", "socks");
        JSONObject inboundSettings = new JSONObject();
        inboundSettings.put("auth", "noauth");
        inboundSettings.put("udp", false);
        inbound.put("settings", inboundSettings);
        JSONObject sniffing = new JSONObject();
        sniffing.put("enabled", true);
        JSONArray destOverride = new JSONArray();
        destOverride.put("http");
        destOverride.put("tls");
        sniffing.put("destOverride", destOverride);
        inbound.put("sniffing", sniffing);

        JSONArray inbounds = new JSONArray();
        inbounds.put(inbound);
        JSONArray outbounds = new JSONArray();
        outbounds.put(outbound);

        JSONObject root = new JSONObject();
        root.put("log", log);
        // DNS резолвит сам core — через те же сокеты, что и проверки
        // (привязаны к мобильной сети); 'localhost' — системный резолвер
        // как последний рубеж. По опыту «Связь Есть?»: без явного dns-блока
        // ключ с DNS-зависимым сервером даёт ложный «нерабочий».
        JSONObject dns = new JSONObject();
        JSONArray dnsServers = new JSONArray();
        dnsServers.put("8.8.8.8");
        dnsServers.put("1.1.1.1");
        dnsServers.put("localhost");
        dns.put("servers", dnsServers);
        dns.put("queryStrategy", "UseIPv4");
        root.put("dns", dns);
        root.put("inbounds", inbounds);
        root.put("outbounds", outbounds);
        return root;
    }

    /**
     * mux= из ссылки — применяем только когда он явно включён
     * (порт из «Связь Есть?», build_xray_config._applyMux).
     */
    static void applyMux(JSONObject outbound, java.util.Map<String, String> p) throws Exception {
        String mux = p.get("mux");
        if (!"1".equals(mux) && !"true".equals(mux) && !"on".equals(mux)) {
            return;
        }
        JSONObject m = new JSONObject();
        m.put("enabled", true);
        int concurrency = 8;
        try {
            concurrency = Integer.parseInt(p.getOrDefault("muxConcurrency", "8"));
        } catch (Exception ignored) {
        }
        m.put("concurrency", concurrency);
        outbound.put("mux", m);
    }

    // ── разбор ссылок-ключей ────────────────────────────────────────────

    /** Возвращает outbound для vless/vmess/trojan/ss или null. */
    static JSONObject outboundForKey(String key) {
        if (key == null) return null;
        String k = key.trim();
        try {
            if (k.startsWith("{")) return jsonOutbound(k);
            if (k.startsWith("vless://")) return vlessOutbound(k);
            if (k.startsWith("vmess://")) return vmessOutbound(k);
            if (k.startsWith("trojan://")) return trojanOutbound(k);
            if (k.startsWith("ss://")) return ssOutbound(k);
        } catch (Exception ignored) {
        }
        return null;
    }

    /** JSON-конфиг Xray (полный конфиг или одиночный outbound) → outbound.
     *  Ключи в json_mode=raw приходят конфигом одной строкой. */
    private static JSONObject jsonOutbound(String text) {
        try {
            Object obj = new org.json.JSONTokener(text).nextValue();
            JSONObject cfg = (obj instanceof JSONObject) ? (JSONObject) obj : null;
            if (cfg == null && obj instanceof org.json.JSONArray) {
                org.json.JSONArray arr = (org.json.JSONArray) obj;
                for (int i = 0; i < arr.length() && cfg == null; i++) {
                    cfg = arr.optJSONObject(i);
                }
            }
            if (cfg == null) return null;
            if (isProxyOutbound(cfg)) return cfg;
            org.json.JSONArray obs = cfg.optJSONArray("outbounds");
            if (obs != null) {
                for (int i = 0; i < obs.length(); i++) {
                    JSONObject ob = obs.optJSONObject(i);
                    if (isProxyOutbound(ob)) return ob;
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    /** Настоящий прокси-outbound (не freedom/blackhole/api/dns). */
    private static boolean isProxyOutbound(JSONObject ob) {
        if (ob == null) return false;
        String proto = ob.optString("protocol", "");
        if (!"vless".equals(proto) && !"vmess".equals(proto)
                && !"trojan".equals(proto) && !"shadowsocks".equals(proto)) {
            return false;
        }
        JSONObject st = ob.optJSONObject("settings");
        if (st == null) return false;
        return st.optJSONArray("vnext") != null || st.optJSONArray("servers") != null;
    }

    private static JSONObject vlessOutbound(String link) throws Exception {
        String rest = stripFragment(link.substring("vless://".length()));
        Map<String, String> p = new HashMap<>();
        rest = cutQuery(rest, p);
        int at = rest.lastIndexOf('@');
        if (at <= 0) return null;
        String id = pctDecode(rest.substring(0, at));
        HostPort hp = parseHostPort(rest.substring(at + 1));
        if (id.isEmpty() || hp == null) return null;

        JSONObject user = new JSONObject();
        user.put("id", id);
        String encryption = p.get("encryption");
        user.put("encryption", encryption == null || encryption.isEmpty() ? "none" : encryption);
        String flow = p.get("flow");
        if (flow != null && !flow.isEmpty()) {
            user.put("flow", flow);
        }
        JSONArray users = new JSONArray();
        users.put(user);

        JSONObject vnext = new JSONObject();
        vnext.put("address", hp.host);
        vnext.put("port", hp.port);
        vnext.put("users", users);
        JSONObject settings = new JSONObject();
        settings.put("vnext", new JSONArray().put(vnext));

        JSONObject outbound = new JSONObject();
        outbound.put("protocol", "vless");
        outbound.put("settings", settings);
        outbound.put("streamSettings", buildStream(p, hp.host, "none"));
        applyMux(outbound, p);
        return outbound;
    }

    private static JSONObject trojanOutbound(String link) throws Exception {
        String rest = stripFragment(link.substring("trojan://".length()));
        Map<String, String> p = new HashMap<>();
        rest = cutQuery(rest, p);
        int at = rest.lastIndexOf('@');
        if (at <= 0) return null;
        String password = pctDecode(rest.substring(0, at));
        HostPort hp = parseHostPort(rest.substring(at + 1));
        if (password.isEmpty() || hp == null) return null;

        JSONObject server = new JSONObject();
        server.put("address", hp.host);
        server.put("port", hp.port);
        server.put("password", password);
        JSONObject settings = new JSONObject();
        settings.put("servers", new JSONArray().put(server));

        JSONObject outbound = new JSONObject();
        outbound.put("protocol", "trojan");
        outbound.put("settings", settings);
        outbound.put("streamSettings", buildStream(p, hp.host, "tls"));
        applyMux(outbound, p);
        return outbound;
    }

    private static JSONObject vmessOutbound(String link) throws Exception {
        String payload = stripFragment(link.substring("vmess://".length()));
        String decoded = LinkTools.decodeBase64Text(payload);
        if (decoded == null) return null;
        JSONObject j = new JSONObject(decoded.trim());
        String add = j.optString("add", "").trim();
        int port = parsePort(String.valueOf(j.opt("port")));
        String id = j.optString("id", "").trim();
        if (add.isEmpty() || port <= 0 || id.isEmpty()) return null;

        Map<String, String> p = new HashMap<>();
        String net = j.optString("net", "tcp");
        p.put("type", net);
        String tls = j.optString("tls", "");
        p.put("security", tls.isEmpty() ? "none" : tls);
        putIf(p, "sni", j.optString("sni", ""));
        putIf(p, "host", j.optString("host", ""));
        putIf(p, "path", j.optString("path", ""));
        putIf(p, "fp", j.optString("fp", ""));
        putIf(p, "headertype", j.optString("type", ""));
        putIf(p, "pbk", j.optString("pbk", ""));
        putIf(p, "sid", j.optString("sid", ""));
        putIf(p, "spx", j.optString("spx", ""));
        if (j.optBoolean("allowInsecure", false) || "1".equals(j.optString("allowInsecure"))) {
            p.put("allowinsecure", "1");
        }
        Object alpn = j.opt("alpn");
        if (alpn instanceof JSONArray) {
            p.put("alpn", alpn.toString());
        } else if (alpn != null) {
            putIf(p, "alpn", String.valueOf(alpn));
        }

        JSONObject user = new JSONObject();
        user.put("id", id);
        user.put("alterId", j.optInt("aid", 0));
        String scy = j.optString("scy", "auto");
        user.put("security", scy == null || scy.isEmpty() ? "auto" : scy);
        JSONArray users = new JSONArray();
        users.put(user);
        JSONObject vnext = new JSONObject();
        vnext.put("address", add);
        vnext.put("port", port);
        vnext.put("users", users);
        JSONObject settings = new JSONObject();
        settings.put("vnext", new JSONArray().put(vnext));

        JSONObject outbound = new JSONObject();
        outbound.put("protocol", "vmess");
        outbound.put("settings", settings);
        outbound.put("streamSettings", buildStream(p, add, "none"));
        applyMux(outbound, p);
        return outbound;
    }

    private static JSONObject ssOutbound(String link) throws Exception {
        String rest = stripFragment(link.substring("ss://".length()));
        Map<String, String> p = new HashMap<>();
        rest = cutQuery(rest, p);
        String userInfo;
        String hostPort;
        int at = rest.lastIndexOf('@');
        if (at > 0) {
            userInfo = rest.substring(0, at);
            hostPort = rest.substring(at + 1);
        } else {
            String decoded = LinkTools.decodeBase64Text(rest);
            if (decoded == null) return null;
            int at2 = decoded.lastIndexOf('@');
            if (at2 <= 0) return null;
            userInfo = decoded.substring(0, at2);
            hostPort = decoded.substring(at2 + 1);
        }

        String method;
        String password;
        if (userInfo.indexOf(':') >= 0) {
            int colon = userInfo.indexOf(':');
            method = pctDecode(userInfo.substring(0, colon));
            password = pctDecode(userInfo.substring(colon + 1));
        } else {
            String decoded = LinkTools.decodeBase64Text(userInfo);
            if (decoded == null) return null;
            int colon = decoded.indexOf(':');
            if (colon <= 0) return null;
            method = decoded.substring(0, colon);
            password = decoded.substring(colon + 1);
        }
        HostPort hp = parseHostPort(hostPort);
        if (method.isEmpty() || password.isEmpty() || hp == null) return null;

        JSONObject server = new JSONObject();
        server.put("address", hp.host);
        server.put("port", hp.port);
        server.put("method", method);
        server.put("password", password);
        JSONObject settings = new JSONObject();
        settings.put("servers", new JSONArray().put(server));

        JSONObject outbound = new JSONObject();
        outbound.put("protocol", "shadowsocks");
        outbound.put("settings", settings);
        return outbound;
    }

    private static JSONObject buildStream(Map<String, String> p, String host,
                                          String defaultSecurity) throws Exception {
        String network = lower(p.get("type"), "tcp");
        if ("http".equals(network)) {
            network = "h2";
        } else if ("splithttp".equals(network)) {
            network = "xhttp";
        }
        String security = lower(p.get("security"), defaultSecurity);
        if ("xtls".equals(security)) {
            security = "tls";
        }
        if (security == null || "none".equals(security)) {
            security = "";
        }

        JSONObject stream = new JSONObject();
        stream.put("network", network);
        String sni = firstNonEmpty(p.get("sni"), p.get("peer"), host);
        String fp = p.get("fp");
        String alpn = p.get("alpn");

        if ("reality".equals(security)) {
            String publicKey = firstNonEmpty(p.get("pbk"), p.get("publickey"));
            if (publicKey.isEmpty()) {
                throw new IllegalArgumentException("reality без publicKey");
            }
            JSONObject reality = new JSONObject();
            if (!sni.isEmpty()) reality.put("serverName", sni);
            reality.put("fingerprint", fp == null || fp.isEmpty() ? "chrome" : fp);
            reality.put("publicKey", publicKey);
            putIf(reality, "shortId", firstNonEmpty(p.get("sid"), p.get("shortid")));
            putIf(reality, "spiderX", firstNonEmpty(p.get("spx"), p.get("spiderx")));
            stream.put("security", "reality");
            stream.put("realitySettings", reality);
        } else if ("tls".equals(security)) {
            JSONObject tls = new JSONObject();
            if (!sni.isEmpty()) tls.put("serverName", sni);
            if (fp != null && !fp.isEmpty()) tls.put("fingerprint", fp);
            JSONArray protocols = alpnArray(alpn);
            if (protocols != null) tls.put("alpn", protocols);
            if (truthy(p.get("allowinsecure")) || truthy(p.get("insecure"))
                    || truthy(p.get("skip-cert-verify"))) {
                tls.put("allowInsecure", true);
            }
            stream.put("security", "tls");
            stream.put("tlsSettings", tls);
        }

        String path = p.get("path");
        String hostHeader = firstNonEmpty(p.get("host"), p.get("hostheader"));
        if ("ws".equals(network)) {
            JSONObject ws = new JSONObject();
            if (path != null && !path.isEmpty()) ws.put("path", path);
            if (!hostHeader.isEmpty()) {
                JSONObject headers = new JSONObject();
                headers.put("Host", hostHeader);
                ws.put("headers", headers);
            }
            if (p.get("ed") != null) {
                try {
                    ws.put("maxEarlyData", Integer.parseInt(p.get("ed")));
                } catch (Exception ignored) {
                }
            }
            putIf(ws, "earlyDataHeaderName", p.get("eh"));
            if (ws.length() > 0) stream.put("wsSettings", ws);
        } else if ("httpupgrade".equals(network)) {
            JSONObject hu = new JSONObject();
            if (path != null && !path.isEmpty()) hu.put("path", path);
            if (!hostHeader.isEmpty()) hu.put("host", hostHeader);
            if (hu.length() > 0) stream.put("httpupgradeSettings", hu);
        } else if ("xhttp".equals(network)) {
            JSONObject xhttp = new JSONObject();
            if (path != null && !path.isEmpty()) xhttp.put("path", path);
            if (!hostHeader.isEmpty()) xhttp.put("host", hostHeader);
            putIf(xhttp, "mode", p.get("mode"));
            if (xhttp.length() > 0) stream.put("xhttpSettings", xhttp);
        } else if ("grpc".equals(network)) {
            JSONObject grpc = new JSONObject();
            String service = firstNonEmpty(p.get("servicename"), p.get("path"));
            if (!service.isEmpty()) grpc.put("serviceName", service);
            if ("multi".equalsIgnoreCase(p.get("mode"))) grpc.put("multiMode", true);
            if (grpc.length() > 0) stream.put("grpcSettings", grpc);
        } else if ("h2".equals(network)) {
            JSONObject http = new JSONObject();
            if (path != null && !path.isEmpty()) http.put("path", path);
            if (!hostHeader.isEmpty()) http.put("host", new JSONArray().put(hostHeader));
            if (http.length() > 0) stream.put("httpSettings", http);
        } else if ("tcp".equals(network)) {
            if ("http".equalsIgnoreCase(p.get("headertype"))) {
                JSONObject header = new JSONObject();
                header.put("type", "http");
                JSONObject request = new JSONObject();
                JSONArray paths = new JSONArray();
                paths.put(path == null || path.isEmpty() ? "/" : path);
                request.put("path", paths);
                JSONObject headers = new JSONObject();
                if (!hostHeader.isEmpty()) headers.put("Host", new JSONArray().put(hostHeader));
                request.put("headers", headers);
                header.put("request", request);
                JSONObject tcp = new JSONObject();
                tcp.put("header", header);
                stream.put("tcpSettings", tcp);
            }
        } else if ("kcp".equals(network)) {
            JSONObject kcp = new JSONObject();
            JSONObject header = new JSONObject();
            header.put("type", firstNonEmpty(p.get("headertype"), "none"));
            kcp.put("header", header);
            putIf(kcp, "seed", p.get("path"));
            stream.put("kcpSettings", kcp);
        } else if ("quic".equals(network)) {
            JSONObject quic = new JSONObject();
            putIf(quic, "security", p.get("quicsecurity"));
            putIf(quic, "key", p.get("key"));
            JSONObject header = new JSONObject();
            header.put("type", firstNonEmpty(p.get("headertype"), "none"));
            quic.put("header", header);
            stream.put("quicSettings", quic);
        } else {
            throw new IllegalArgumentException("неизвестная сеть: " + network);
        }
        return stream;
    }

    private static JSONArray alpnArray(String raw) throws Exception {
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        String text = raw.trim();
        if (text.startsWith("[")) {
            JSONArray parsed = new JSONArray(text);
            return parsed.length() == 0 ? null : parsed;
        }
        JSONArray out = new JSONArray();
        for (String part : text.split(",")) {
            String item = part.trim();
            if (!item.isEmpty()) out.put(item);
        }
        return out.length() == 0 ? null : out;
    }

    private static final class HostPort {
        final String host;
        final int port;

        HostPort(String host, int port) {
            this.host = host;
            this.port = port;
        }
    }

    private static HostPort parseHostPort(String raw) {
        if (raw == null) return null;
        String hp = raw.trim();
        int slash = hp.indexOf('/');
        if (slash > 0) hp = hp.substring(0, slash);
        if (hp.isEmpty()) return null;
        String host;
        String portText = "";
        if (hp.startsWith("[")) {
            int end = hp.indexOf(']');
            if (end <= 1) return null;
            host = hp.substring(1, end);
            if (end + 1 < hp.length() && hp.charAt(end + 1) == ':') {
                portText = hp.substring(end + 2);
            }
        } else {
            int colon = hp.lastIndexOf(':');
            if (colon > 0) {
                host = hp.substring(0, colon);
                portText = hp.substring(colon + 1);
            } else {
                host = hp;
            }
        }
        int port = parsePort(portText);
        if (port <= 0) {
            port = 443;
        }
        if (host.isEmpty()) return null;
        return new HostPort(host, port);
    }

    private static int parsePort(String raw) {
        if (raw == null) return -1;
        String digits = raw.replaceAll("[^0-9]", "");
        if (digits.isEmpty()) return -1;
        try {
            int port = Integer.parseInt(digits);
            return port > 0 && port <= 65535 ? port : -1;
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static String stripFragment(String value) {
        int hash = value.indexOf('#');
        return hash >= 0 ? value.substring(0, hash) : value;
    }

    private static String cutQuery(String value, Map<String, String> out) {
        int q = value.indexOf('?');
        if (q < 0) return value;
        String query = value.substring(q + 1);
        value = value.substring(0, q);
        for (String part : query.split("&")) {
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            String key = pctDecode(part.substring(0, eq)).toLowerCase(Locale.ROOT);
            String val = pctDecode(part.substring(eq + 1));
            out.put(key, val);
        }
        return value;
    }

    private static String pctDecode(String value) {
        if (value == null) return "";
        try {
            // '+' в query — пробел, но в base64/path он может быть значимым.
            return java.net.URLDecoder.decode(value.replace("+", "%2B"), "UTF-8");
        } catch (Exception e) {
            return value;
        }
    }

    private static String firstNonEmpty(String... values) {
        if (values != null) {
            for (String value : values) {
                if (value != null && !value.trim().isEmpty()) {
                    return value.trim();
                }
            }
        }
        return "";
    }

    private static String lower(String value, String fallback) {
        if (value == null || value.trim().isEmpty()) return fallback;
        return value.trim().toLowerCase(Locale.ROOT);
    }

    private static boolean truthy(String value) {
        if (value == null) return false;
        String v = value.trim();
        return "1".equals(v) || "true".equalsIgnoreCase(v)
                || "yes".equalsIgnoreCase(v) || "on".equalsIgnoreCase(v);
    }

    private static void putIf(JSONObject object, String key, String value) throws Exception {
        if (value != null && !value.trim().isEmpty()) {
            object.put(key, value);
        }
    }

    private static void putIf(Map<String, String> map, String key, String value) {
        if (value != null && !value.trim().isEmpty()) {
            map.put(key, value);
        }
    }
}
