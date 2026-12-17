package ru.ringteam.app;

import android.content.Context;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;

/**
 * Мост между встроенным миниапом и приложением.
 *
 * crypto() — офлайн-шифровка/дешифровка (работает без интернета),
 * api() — все обращения к серверу: миниап присылает запрос, мост выполняет
 * его с токеном устройства и возвращает ответ через window.__ringApiCb.
 */
public class RingBridge {

    /**
     * Синхронная офлайн-крипто (быстро, без сети).
     * op: "encrypt" | "decrypt", args — JSON.
     */
    @JavascriptInterface
    public String crypto(String op, String args) {
        try {
            JSONObject a = new JSONObject(args == null ? "{}" : args);
            if ("encrypt".equals(op)) {
                return OfflineCrypto.encrypt(a.optString("format", "crypt5"),
                        a.optString("text", ""), a.optString("name", ""));
            }
            if ("decrypt".equals(op)) {
                return OfflineCrypto.decrypt(a.optString("link", ""));
            }
            return "{\"error\":\"unknown op\"}";
        } catch (Exception e) {
            return "{\"error\":\"crypto failed\"}";
        }
    }

    /**
     * Сохранение файла (экспорт ссылок). WebView не умеет скачивать blob,
     * поэтому миниап присылает содержимое — сохраняем в «Загрузки».
     */
    @JavascriptInterface
    public String saveFile(final String name, final String content) {
        try {
            Context ctx = MainActivity.appContext();
            if (ctx == null) {
                return "{\"ok\":false,\"error\":\"no context\"}";
            }
            String safeName = (name == null || name.isEmpty() ? "ring-encrypt.json" : name)
                    .replaceAll("[^A-Za-z0-9._-]", "_");
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                android.content.ContentValues values = new android.content.ContentValues();
                values.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(android.provider.MediaStore.Downloads.MIME_TYPE, "application/json");
                android.net.Uri uri = ctx.getContentResolver()
                        .insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    return "{\"ok\":false,\"error\":\"insert failed\"}";
                }
                try (OutputStream os = ctx.getContentResolver().openOutputStream(uri)) {
                    os.write(content == null ? new byte[0] : content.getBytes(StandardCharsets.UTF_8));
                }
                return "{\"ok\":true,\"name\":" + JSONObject.quote(safeName) + "}";
            }
            java.io.File dir = new java.io.File(ctx.getFilesDir(), "exports");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            java.io.File out = new java.io.File(dir, safeName);
            try (OutputStream os = new java.io.FileOutputStream(out)) {
                os.write(content == null ? new byte[0] : content.getBytes(StandardCharsets.UTF_8));
            }
            return "{\"ok\":true,\"name\":" + JSONObject.quote(safeName)
                    + ",\"path\":" + JSONObject.quote(out.getAbsolutePath()) + "}";
        } catch (Exception e) {
            return "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        }
    }

    /**
     * Адрес сервера, к которому привязано приложение — для внешних ссылок
     * (документация и т.п.), которые нельзя строить от ringteam.local.
     */
    @JavascriptInterface
    public String server() {
        return MainActivity.currentServer();
    }

    /**
     * Бета-сборка? В бете работает переключатель режима модема.
     * Миниап читает через RingTeamNative.isBeta().
     */
    @JavascriptInterface
    public String isBeta() {
        return RingFlavor.BETA ? "1" : "0";
    }

    /**
     * Включить/выключить фоновую службу режима модема.
     * Аргумент: "1" (включить) или "0" (выключить).
     */
    @JavascriptInterface
    public void modem(final String flag) {
        MainActivity.runOnUi(() -> MainActivity.setModemMode("1".equals(flag)));
    }

    /**
     * Асинхронный запрос к серверу от миниапа.
     * id — номер запроса; ответ уйдёт в window.__ringApiCb(id, status, body).
     * status 0 — сервер недоступен (шим превращает это в "Failed to fetch",
     * после чего миниап переходит в офлайн-режим).
     */
    @JavascriptInterface
    public void api(final double id, final String method, final String path,
                    final String headersJson, final String body) {
        final long reqId = (long) id;
        new Thread(() -> {
            int status = 0;
            String respBody = "";
            HttpURLConnection conn = null;
            try {
                String server = MainActivity.currentServer();
                URL url = new URL(server + (path == null ? "" : path));
                conn = (HttpURLConnection) url.openConnection();
                String m = method == null ? "GET" : method.toUpperCase();
                conn.setRequestMethod(m);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                if (body != null && !body.isEmpty()) {
                    conn.setDoOutput(true);
                }
                if (headersJson != null && !headersJson.isEmpty()) {
                    JSONObject headers = new JSONObject(headersJson);
                    Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String name = keys.next();
                        if (name.equalsIgnoreCase("host")
                                || name.equalsIgnoreCase("content-length")
                                || name.equalsIgnoreCase("connection")) {
                            continue;
                        }
                        conn.setRequestProperty(name, headers.optString(name, ""));
                    }
                }
                String token = MainActivity.currentToken();
                if (token != null && !token.isEmpty()) {
                    conn.setRequestProperty("X-App-Token", token);
                }
                if (body != null && !body.isEmpty()) {
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body.getBytes(StandardCharsets.UTF_8));
                    }
                }
                status = conn.getResponseCode();
                respBody = readAll(status >= 400 ? conn.getErrorStream() : conn.getInputStream());
            } catch (Exception e) {
                status = 0;
                respBody = e.getMessage() == null ? "offline" : e.getMessage();
            } finally {
                if (conn != null) conn.disconnect();
            }
            final int fStatus = status;
            final String fBody = respBody;
            MainActivity.runOnUi(() -> {
                android.webkit.WebView w = MainActivity.currentWebView();
                if (w != null) {
                    w.evaluateJavascript("window.__ringApiCb(" + reqId + ","
                            + fStatus + "," + JSONObject.quote(fBody) + ")", null);
                }
            });
        }, "ring-api").start();
    }

    private static String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) {
                sb.append(line);
            }
        }
        return sb.toString();
    }
}
