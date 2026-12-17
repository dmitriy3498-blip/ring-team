package ru.ringteam.app;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Локальный «хостинг» встроенного миниапа.
 *
 * WebView открывает https://ringteam.local/index.html — все запросы к этому
 * домину перехватываются и обслуживаются из assets/miniapp (собранный
 * miniapp-deepseek/dist). Запросы к /api/* с веб-страницы не уходят в сеть:
 * их перехватывает fetch-шим и выполняет мост RingBridge.api() с токеном
 * устройства. Здесь же — резервный GET-прокси для прямых обращений.
 */
final class RingWeb {

    /** Виртуальный домин встроенного миниапа. */
    static final String LOCAL_HOST = "https://ringteam.local";

    private RingWeb() {
    }

    static WebResourceResponse intercept(WebResourceRequest request, Context context) {
        try {
            Uri uri = request.getUrl();
            if (uri == null || !LOCAL_HOST.equals("https://" + uri.getHost())) {
                return null; // не наше — обрабатывает сеть
            }
            String path = uri.getPath() == null ? "/" : uri.getPath();
            if (path.startsWith("/api/")) {
                // Прямой запрос мимо шима: проксируем как GET с токеном.
                return proxyGet(context, path, request);
            }
            String assetPath = assetFor(path);
            if (assetPath == null) {
                return notFound();
            }
            InputStream in = openAsset(context, assetPath);
            if (in == null) {
                return notFound();
            }
            return new WebResourceResponse(mimeFor(assetPath), charsetFor(assetPath), in);
        } catch (Exception e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return jsonStatus(404, "{\"error\":\"not found\"}");
    }

    private static String assetFor(String path) {
        if (path == null || path.isEmpty() || path.equals("/")) {
            return "miniapp/index.html";
        }
        String clean = path.startsWith("/") ? path.substring(1) : path;
        if (clean.startsWith("miniapp-dev/")) {
            clean = clean.substring("miniapp-dev/".length());
            if (clean.isEmpty()) {
                clean = "index.html";
            }
        }
        if (clean.equals("index.html")) {
            return "miniapp/index.html";
        }
        // Логотип и прочие статические файлы лежат в assets/miniapp/assets/...
        return "miniapp/" + clean;
    }

    private static InputStream openAsset(Context context, String path) {
        try {
            return context.getAssets().open(path);
        } catch (IOException e) {
            return null;
        }
    }

    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("html", "text/html");
        MIME.put("js", "application/javascript");
        MIME.put("mjs", "application/javascript");
        MIME.put("css", "text/css");
        MIME.put("json", "application/json");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("gif", "image/gif");
        MIME.put("svg", "image/svg+xml");
        MIME.put("webp", "image/webp");
        MIME.put("ico", "image/x-icon");
        MIME.put("woff", "font/woff");
        MIME.put("woff2", "font/woff2");
        MIME.put("ttf", "font/ttf");
        MIME.put("map", "application/json");
        MIME.put("txt", "text/plain");
    }

    private static String mimeFor(String path) {
        int dot = path.lastIndexOf('.');
        String ext = dot >= 0 ? path.substring(dot + 1).toLowerCase() : "";
        String mime = MIME.get(ext);
        return mime != null ? mime : "application/octet-stream";
    }

    private static String charsetFor(String path) {
        String mime = mimeFor(path);
        if (mime.startsWith("text/") || mime.contains("javascript")
                || mime.contains("json") || mime.contains("svg")) {
            return "utf-8";
        }
        return null;
    }

    /** Резервный GET-прокси на сервер с токеном устройства. */
    private static WebResourceResponse proxyGet(Context context, String path,
                                                WebResourceRequest request) {
        HttpURLConnection conn = null;
        try {
            String server = prefsServer(context);
            String token = prefsToken(context);
            URL url = new URL(server + path);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(20000);
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("X-App-Token", token);
            }
            int status = conn.getResponseCode();
            String body = readAll(status >= 400 ? conn.getErrorStream() : conn.getInputStream());
            String mime = conn.getContentType();
            if (mime == null || mime.isEmpty()) {
                mime = "application/json";
            }
            int semi = mime.indexOf(';');
            String charset = semi >= 0 ? mime.substring(semi + 1).replace("charset=", "").trim() : "utf-8";
            mime = semi >= 0 ? mime.substring(0, semi).trim() : mime;
            return new WebResourceResponse(mime, charset, status, reason(status), null,
                    new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            return jsonStatus(502, "{\"error\":\"offline\"}");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String reason(int status) {
        return status == 200 ? "OK" : "Error";
    }

    private static WebResourceResponse jsonStatus(int status, String json) {
        try {
            return new WebResourceResponse("application/json", "utf-8", status, reason(status),
                    null, new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            return null;
        }
    }

    private static String readAll(java.io.InputStream in) throws IOException {
        if (in == null) return "";
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int n;
        while ((n = in.read(buffer)) > 0) {
            out.write(buffer, 0, n);
        }
        return out.toString("UTF-8");
    }

    private static String prefsServer(Context context) {
        return context.getSharedPreferences("ring_team", Context.MODE_PRIVATE)
                .getString("server", "https://pozor.bond");
    }

    private static String prefsToken(Context context) {
        return context.getSharedPreferences("ring_team", Context.MODE_PRIVATE)
                .getString("token", "");
    }
}
