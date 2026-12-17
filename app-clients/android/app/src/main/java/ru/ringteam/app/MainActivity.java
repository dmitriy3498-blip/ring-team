package ru.ringteam.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.ViewGroup;
import android.view.Window;
import android.view.inputmethod.InputMethodManager;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Ring Team — клиент Ring Encrypt.
 *
 * Приложение не хранит пароль: в Mini App (Настройки → Приложения) берётся
 * одноразовый код, здесь он меняется на токен устройства, и дальше всё
 * общение идёт по этому токену.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "ring_team";
    private static final String KEY_TOKEN = "token";
    private static final String KEY_SERVER = "server";
    private static final String DEFAULT_SERVER = "https://pozor.bond";

    private static final int BG = 0xFF101116;
    private static final int CARD = 0xFF1A1B22;
    private static final int TEXT = 0xFFF3F1FA;
    private static final int MUTED = 0xFFA09DAB;
    private static final int ACCENT = 0xFFC0A5FA;
    private static final int FIELD = 0xFF14151B;

    private FrameLayout root;
    private WebView web;
    private View login;
    private ProgressBar spinner;
    private View loading;
    private long webLoadStartedAt;
    private TextView status;
    private Button connectBtn;
    private SharedPreferences prefs;
    private long lastSessionCheck;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        instance = this;
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);

        // Android 15+ принудительно рисует контент под системными панелями.
        // Отступаем ровно на высоту статус-бара, выреза и навбара, чтобы
        // шапка входа не уезжала под «шторку».
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
            root.requestApplyInsets();
        }

        spinner = new ProgressBar(this);
        FrameLayout.LayoutParams sp = new FrameLayout.LayoutParams(dp(28), dp(28));
        sp.gravity = Gravity.CENTER;
        spinner.setLayoutParams(sp);
        spinner.setVisibility(View.GONE);
        root.addView(spinner);

        // Брендированный оверлей загрузки миниапа: показывается поверх WebView,
        // пока страница не отрисована, и плавно исчезает на onPageFinished.
        loading = getLayoutInflater().inflate(R.layout.view_loading, root, false);
        loading.setVisibility(View.GONE);
        root.addView(loading);

        if (token().isEmpty()) {
            showLogin("");
        } else {
            showWeb();
        }

        // Ссылка happ:// / incy:// / v2ray:// / v2raytun://, по которой открыли приложение.
        handleIncomingLink(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingLink(intent);
    }

    // ── вход по коду ────────────────────────────────────────────────────

    private WebView loginWeb;

    private void showLogin(String message) {
        removeWeb();
        destroyLogin();

        loginWeb = new WebView(this);
        loginWeb.setBackgroundColor(BG);
        WebSettings s = loginWeb.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        loginWeb.setWebChromeClient(new WebChromeClient());
        loginWeb.addJavascriptInterface(new LoginBridge(), "RingTeamNative");
        loginWeb.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (message != null && !message.isEmpty()) {
                    view.evaluateJavascript(
                            "window.__onClaim(false," + JSONObject.quote(message) + ")", null);
                }
            }
        });

        String html = readAsset("login.html")
                .replace("__SERVER__", serverUrl())
                .replace("__VERSION__", versionName())
                .replace("__LOGO__", "file:///android_asset/logo.png")
                .replace("__MESSAGE__", "");
        loginWeb.loadDataWithBaseURL("file:///android_asset/", html, "text/html", "UTF-8", null);

        login = loginWeb;
        root.addView(loginWeb, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void destroyLogin() {
        if (loginWeb != null) {
            root.removeView(loginWeb);
            loginWeb.destroy();
            loginWeb = null;
        }
        login = null;
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            return out.toString("UTF-8");
        } catch (Exception e) {
            return "<html><body style=\"background:#101116;color:#f3f1fa;"
                    + "font-family:sans-serif;padding:24px\">Не удалось загрузить экран входа.</body></html>";
        }
    }

    public class LoginBridge {
        @JavascriptInterface
        public void claim(String server, String code) {
            String srv = normalizeServer(server);
            String raw = (code == null ? "" : code).replaceAll("[^A-Za-z0-9]", "");
            if (raw.length() != 8) {
                loginResult(false, "Введите код из 8 символов");
                return;
            }
            if (!srv.startsWith("https://")) {
                loginResult(false, "Адрес сервера должен начинаться с https://");
                return;
            }
            MainActivity.this.claim(srv, raw);
        }
    }

    private void loginResult(boolean ok, String message) {
        runOnUiThread(() -> {
            if (loginWeb != null) {
                loginWeb.evaluateJavascript(
                        "window.__onClaim(" + ok + ","
                                + JSONObject.quote(message == null ? "" : message) + ")", null);
            }
        });
    }

    private void verifySession() {
        final String current = token();
        if (current.isEmpty()) return;
        final long now = System.currentTimeMillis();
        if (now - lastSessionCheck < 2000) return;
        lastSessionCheck = now;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(serverUrl() + "/api/app/ping").openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                conn.setRequestProperty("X-App-Token", current);
                int http = conn.getResponseCode();
                if (http == 401 || http == 403) {
                    runOnUiThread(() -> {
                        prefs.edit().remove(KEY_TOKEN).apply();
                        removeWeb();
                        showLogin("Приложение отвязано — привяжите его заново");
                    });
                }
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private Drawable accentButton() {
        GradientDrawable normal = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{0xFFC0A5FA, 0xFFA5C6BC});
        normal.setCornerRadius(dp(12));
        GradientDrawable pressed = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{0xFFB797EC, 0xFF91B7A8});
        pressed.setCornerRadius(dp(12));
        GradientDrawable disabled = new GradientDrawable();
        disabled.setColor(0xFF302A3A);
        disabled.setCornerRadius(dp(12));
        StateListDrawable states = new StateListDrawable();
        states.addState(new int[]{android.R.attr.state_enabled, android.R.attr.state_pressed}, pressed);
        states.addState(new int[]{android.R.attr.state_enabled}, normal);
        states.addState(new int[]{}, disabled);
        return states;
    }

    private TextView label(String value) {
        TextView t = new TextView(this);
        t.setText(value.toUpperCase());
        t.setTextColor(0xFF8D8799);
        t.setTextSize(9f);
        t.setLetterSpacing(0.12f);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private LinearLayout stepRow(int number, String value) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.TOP);
        TextView num = new TextView(this);
        num.setText(String.valueOf(number));
        num.setTextColor(0xFF241A31);
        num.setTextSize(11f);
        num.setTypeface(Typeface.DEFAULT_BOLD);
        num.setGravity(Gravity.CENTER);
        GradientDrawable numBg = new GradientDrawable();
        numBg.setColor(ACCENT);
        numBg.setCornerRadius(dp(99));
        num.setBackground(numBg);
        row.addView(num, new LinearLayout.LayoutParams(dp(22), dp(22)));
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextColor(0xFFB0AAB8);
        text.setTextSize(12f);
        text.setLineSpacing(dp(2), 1f);
        LinearLayout.LayoutParams lpText = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        lpText.leftMargin = dp(10);
        row.addView(text, lpText);
        return row;
    }

    private void add(LinearLayout parent, View child, int topMargin) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(topMargin);
        parent.addView(child, lp);
    }

    private void addCard(LinearLayout parent, View child, int topMargin, int heightDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                heightDp > 0 ? dp(heightDp) : ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(topMargin);
        parent.addView(child, lp);
    }

    private LinearLayout.LayoutParams matchWidthWrap() {
        return new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private LinearLayout.LayoutParams topWrap(int topMargin) {
        LinearLayout.LayoutParams lp = matchWidthWrap();
        lp.topMargin = dp(topMargin);
        return lp;
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception ignored) {
            return "1.0.0";
        }
    }

    private EditText field(String hint) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setHintTextColor(0xFF56637A);
        e.setTextColor(TEXT);
        e.setTextSize(14f);
        e.setSingleLine(true);
        e.setPadding(dp(14), 0, dp(14), 0);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(FIELD);
        bg.setCornerRadius(dp(13));
        bg.setStroke(dp(1), 0xFF233143);
        e.setBackground(bg);
        return e;
    }

    private void claim(String server, String code) {
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = openJson(server + "/api/app/claim");
                JSONObject body = new JSONObject();
                body.put("code", code);
                body.put("platform", "android");
                body.put("name", "Ring Team · " + android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL);
                write(conn, body.toString());
                int status = conn.getResponseCode();
                String text = read(status >= 400 ? conn.getErrorStream() : conn.getInputStream());
                if (status == 200) {
                    JSONObject j = new JSONObject(text);
                    String token = j.optString("token", "");
                    if (token.isEmpty()) throw new IllegalStateException("Пустой ответ сервера");
                    prefs.edit()
                            .putString(KEY_TOKEN, token)
                            .putString(KEY_SERVER, server)
                            .apply();
                    runOnUiThread(this::showWeb);
                } else if (status == 429) {
                    loginResult(false, "Слишком много попыток. Подождите и возьмите новый код.");
                } else if (status == 401 || status == 403) {
                    loginResult(false, "Аккаунт или устройство заблокированы.");
                } else {
                    loginResult(false, "Код неверный или истёк. Возьмите новый в Mini App.");
                }
            } catch (Exception e) {
                loginResult(false, "Нет связи с сервером: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private void fail(String message) {
        runOnUiThread(() -> {
            setBusy(false, message);
            if (login != null) login.setAlpha(1f);
        });
    }

    private void setBusy(boolean busy, String message) {
        if (connectBtn != null) {
            connectBtn.setEnabled(!busy);
            connectBtn.setText(busy ? "Проверяем код…" : "Привязать устройство");
        }
        if (status != null) {
            status.setTextColor(busy ? MUTED : 0xFFFCA5A5);
            status.setText(message);
        }
        spinner.setVisibility(busy ? View.VISIBLE : View.GONE);
    }

    private void toastStatus(String message) {
        if (status != null) {
            status.setTextColor(0xFFFCA5A5);
            status.setText(message);
        }
    }

    // ── основной экран ──────────────────────────────────────────────────

    /** Плавно показывает брендированный оверлей загрузки и запускает пульсацию. */
    private void showLoading() {
        if (loading == null) return;
        webLoadStartedAt = System.currentTimeMillis();
        loading.bringToFront();
        loading.setVisibility(View.VISIBLE);
        loading.setAlpha(0f);
        loading.animate().alpha(1f).setDuration(180).start();
        View pulse = loading.findViewById(R.id.loading_pulse);
        if (pulse != null) {
            pulse.animate().scaleX(1.12f).scaleY(1.12f).setDuration(1400)
                    .setInterpolator(new android.view.animation.AccelerateDecelerateInterpolator())
                    .withEndAction(() -> pulse.animate().scaleX(0.92f).scaleY(0.92f)
                            .setDuration(1400).start())
                    .start();
        }
    }

    /** Прячет оверлей не раньше минимального времени показа, чтобы не мигал. */
    private void hideLoading() {
        if (loading == null || loading.getVisibility() != View.VISIBLE) return;
        long elapsed = System.currentTimeMillis() - webLoadStartedAt;
        long remaining = Math.max(0, 420 - elapsed);
        loading.postDelayed(() -> {
            if (loading == null) return;
            loading.animate().alpha(0f).setDuration(220).withEndAction(() -> {
                if (loading != null) loading.setVisibility(View.GONE);
            }).start();
        }, remaining);
    }

    private void showWeb() {
        destroyLogin();
        setBusy(false, "");
        showLoading();

        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " RingTeamApp/" + versionName());
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new RingBridge(), "RingTeamNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                android.net.Uri uri = request == null ? null : request.getUrl();
                if (uri == null) return false;
                String host = uri.getHost() == null ? "" : uri.getHost();
                if ("ringteam.local".equals(host)) return false; // наш миниап
                // Всё внешнее — в системный браузер, чтобы не уводить миниап
                // из приложения (кнопка «Открыть», страницы статусов и т.п.).
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view,
                                                              WebResourceRequest request) {
                return RingWeb.intercept(request, MainActivity.this);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                spinner.setVisibility(View.GONE);
                hideLoading();
                deliverIncomingLink();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                spinner.setVisibility(View.GONE);
                hideLoading();
            }
        });

        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Миниап вшит в приложение (assets/miniapp) — страница открывается
        // локально, а все данные по-прежнему приходят с сервера через мост.
        String url = RingWeb.LOCAL_HOST + "/index.html?token=" + token();
        web.loadUrl(url);
        verifySession();
    }

    // ── ссылки happ://, incy://, v2ray://, v2raytun:// ───────────────────

    private String pendingLink;

    private void handleIncomingLink(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null) return;
        String scheme = data.getScheme() == null ? "" : data.getScheme().toLowerCase();
        boolean known = scheme.equals("happ") || scheme.equals("incy")
                || scheme.equals("v2ray") || scheme.equals("v2raytun");
        if (!known) return;
        pendingLink = data.toString();
        deliverIncomingLink();
    }

    /** Передаёт ссылку в миниап: тот открывает страницу дешифровки. */
    private void deliverIncomingLink() {
        if (pendingLink == null || web == null) return;
        final String link = pendingLink;
        pendingLink = null;
        final String js = "window.__RING_INCOMING_LINK__=" + JSONObject.quote(link)
                + ";window.dispatchEvent(new CustomEvent('ring-incoming-link',"
                + "{detail:" + JSONObject.quote(link) + "}));";
        runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript(js, null);
        });
    }

    private void hideKeyboard(View view) {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null && view != null) {
                imm.hideSoftInputFromWindow(view.getWindowToken(), 0);
            }
        } catch (Exception ignored) {
        }
    }

    private void removeWeb() {
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
    }

    // ── меню ────────────────────────────────────────────────────────────

    private void askServer() {
        AlertDialog.Builder b = new AlertDialog.Builder(this);
        b.setTitle("Настройки подключения");
        b.setItems(new String[]{"Отвязать приложение", "Сменить адрес сервера"}, (d, which) -> {
            if (which == 0) {
                prefs.edit().remove(KEY_TOKEN).apply();
                removeWeb();
                showLogin("Приложение отвязано");
            } else {
                prefs.edit().remove(KEY_TOKEN).apply();
                removeWeb();
                showLogin("");
            }
        });
        b.setNegativeButton("Отмена", null);
        b.show();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!token().isEmpty()) verifySession();
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        if (web != null) {
            web.evaluateJavascript(
                    "(function(){try{return window.__ringNativeBack ? !!window.__ringNativeBack() : false;}catch(e){return false;}})()",
                    value -> {
                        if (!"true".equals(value)) {
                            runOnUiThread(this::showExitMenu);
                        }
                    });
            return;
        }
        showExitMenu();
    }

    private void showExitMenu() {
        new AlertDialog.Builder(this)
                .setTitle("Ring Team")
                .setItems(new String[]{"Отвязать приложение", "Закрыть"}, (d, which) -> {
                    if (which == 0) {
                        prefs.edit().remove(KEY_TOKEN).apply();
                        removeWeb();
                        showLogin("Приложение отвязано");
                    } else {
                        finish();
                    }
                })
                .setNegativeButton("Отмена", null)
                .show();
    }

    // ── сеть ────────────────────────────────────────────────────────────

    private HttpURLConnection openJson(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        c.setRequestProperty("Accept", "application/json");
        return c;
    }

    private void write(HttpURLConnection c, String json) throws Exception {
        try (OutputStream os = c.getOutputStream()) {
            os.write(json.getBytes(StandardCharsets.UTF_8));
        }
    }

    private String read(InputStream in) throws Exception {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }

    // ── мелочи ──────────────────────────────────────────────────────────

    // Статический доступ для RingBridge/RingWeb (мост живёт в отдельном потоке).
    static String currentServer() {
        return instance == null ? DEFAULT_SERVER : instance.serverUrl();
    }

    static String currentToken() {
        return instance == null ? "" : instance.token();
    }

    static WebView currentWebView() {
        return instance == null ? null : instance.web;
    }

    static void runOnUi(Runnable r) {
        if (instance != null) {
            instance.runOnUiThread(r);
        }
    }

    private static MainActivity instance;
    private static boolean modemModeOn;
    private static boolean modemStartPending;

    static Context appContext() {
        return instance == null ? null : instance.getApplicationContext();
    }

    /**
     * Режим модема: включает/выключает фоновую службу проверок.
     * При включении запрашивает отключение оптимизации батареи.
     */
    static void setModemMode(boolean enabled) {
        if (!RingFlavor.BETA) {
            // В стабильной сборке режим модема всегда выключен: никаких
            // запросов уведомлений/оптимизации батареи и никакой службы —
            // даже если сервер говорит enabled (состояние общее с бетой).
            enabled = false;
        }
        final Context ctx = appContext();
        if (ctx == null) return;
        if (enabled && !XrayChecker.supported(ctx)) {
            android.widget.Toast.makeText(ctx,
                    "Режим модема недоступен: устройство не поддерживается",
                    android.widget.Toast.LENGTH_LONG).show();
            return;
        }
        if (enabled == modemModeOn) {
            // Синхронизация вызывается при каждом открытии настроек. Повторный
            // старт безопасен и восстанавливает notification, если Android
            // успел остановить foreground-службу.
            if (enabled) {
                ensureModemService(ctx);
            } else {
                ModemService.start(ctx, false);
            }
            return;
        }
        modemModeOn = enabled;
        if (!enabled) {
            modemStartPending = false;
        }
        if (enabled && instance != null) {
            if (!ensureModemService(ctx)) {
                return;
            }
            android.widget.Toast.makeText(ctx, "Режим модема включён",
                    android.widget.Toast.LENGTH_SHORT).show();
            return;
        }
        ModemService.start(ctx, false);
        android.widget.Toast.makeText(ctx,
                "Режим модема выключен",
                android.widget.Toast.LENGTH_SHORT).show();
    }

    /** Возвращает false, если запуск отложен до ответа permission dialog. */
    private static boolean ensureModemService(Context ctx) {
        if (instance != null && Build.VERSION.SDK_INT >= 33
                && instance.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                        != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            // Start the foreground service after the permission callback.
            // Starting it in the same turn as requestPermissions() caused
            // the first foreground notification to be lost on some Android
            // 13/14 devices.
            modemStartPending = true;
            instance.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 7001);
            return false;
        }
        ModemService.start(ctx, true);
        return true;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != 7001 || !RingFlavor.BETA || !modemStartPending) return;
        modemStartPending = false;
        final Context ctx = appContext();
        if (ctx == null || !modemModeOn) return;
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                        != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            android.widget.Toast.makeText(this,
                    "Разрешите уведомления Ring Team, чтобы видеть режим модема",
                    android.widget.Toast.LENGTH_LONG).show();
        }
        ModemService.start(ctx, true);
        android.widget.Toast.makeText(this, "Режим модема включён",
                android.widget.Toast.LENGTH_SHORT).show();
    }

    private String token() {
        return prefs.getString(KEY_TOKEN, "");
    }

    private String serverUrl() {
        return normalizeServer(prefs.getString(KEY_SERVER, DEFAULT_SERVER));
    }

    private static String normalizeServer(String raw) {
        String s = (raw == null ? "" : raw.trim());
        if (s.isEmpty()) return DEFAULT_SERVER;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "https://" + s;
        return s;
    }

    private LinearLayout.LayoutParams matchWidth(int height) {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
