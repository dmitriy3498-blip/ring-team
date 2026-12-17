#!/usr/bin/env bash
# Ring Team APK — ручная сборка (aapt2 + javac + d8 + zipalign + apksigner).
# Использование:
#   bash build.sh [versionName] [versionCode]      — стабильная сборка
#   BETA=1 bash build.sh [versionName] [versionCode] — бета (другой package:
#       ru.ringteam.app.beta, имя «Ring Team Beta», тумблер модема активен)
set -euo pipefail

BETA="${BETA:-0}"

ROOT="$(cd "$(dirname "$0")" && pwd)"
SRC="$ROOT/app/src/main"
OUT="$ROOT/out"
AAPT2="${AAPT2:-aapt2}"
D8_JAR="${D8_JAR:?Set D8_JAR to the R8/D8 jar path}"
APKSIGNER="${APKSIGNER:-apksigner}"
ZIPALIGN="${ZIPALIGN:-zipalign}"
SDK="${ANDROID_JAR:-${ANDROID_HOME:-}/platforms/android-34/android.jar}"
KS="${KS:?Set KS to a release keystore path}"
KS_PASS="${KS_PASS:?Set KS_PASS to the release keystore password}"
KS_ALIAS="${KS_ALIAS:-ring}"

VER="${1:-7.1.0}"
# versionCode из версии: 7.1.1 -> 70101 (старые сборки 7.0.0 имели код 70000,
# код должен только расти, иначе Android не поставит APK поверх)
if [ -n "${3:-}" ]; then
  CODE="$3"
else
  CODE=$(python3 - "$VER" <<'PYEOF'
import sys
parts = (sys.argv[1].split('.') + ['0', '0'])[:3]
print(int(parts[0]) * 10000 + int(parts[1]) * 100 + int(parts[2]))
PYEOF
)
fi

# Название приложения с версией (под иконкой) и флейвор — обновляем из
# сборки, чтобы не расходилось с versionName. В бете — свой package
# (ru.ringteam.app.beta), чтобы ставилась отдельным приложением.
STRINGS="$SRC/res/values/strings.xml"
MANIFEST="$SRC/AndroidManifest.xml"
FLAVOR_JAVA="$SRC/java/ru/ringteam/app/RingFlavor.java"
if [ "$BETA" = "1" ]; then
  APP_PKG="ru.ringteam.app.beta"
  APP_LABEL="Ring Team Beta [$VER]"
  OUT_NAME="RingTeam-$VER-beta"
  VER_NAME="$VER-beta"
else
  APP_PKG="ru.ringteam.app"
  APP_LABEL="Ring Team [$VER]"
  OUT_NAME="RingTeam-$VER"
  VER_NAME="$VER"
fi
python3 - "$STRINGS" "$VER" "$APP_LABEL" "$MANIFEST" "$APP_PKG" "$FLAVOR_JAVA" "$BETA" <<'PYEOF'
import re, sys
strings_path, ver, label, manifest_path, pkg, flavor_path, beta = sys.argv[1:8]
xml = open(strings_path, encoding='utf-8').read()
xml = re.sub(r'(<string name="app_name">)[^<]*(</string>)',
             r'\g<1>' + label + r'\g<2>', xml)
open(strings_path, 'w', encoding='utf-8').write(xml)
mani = open(manifest_path, encoding='utf-8').read()
mani = re.sub(r'package="[^"]+"', 'package="' + pkg + '"', mani, count=1)
if pkg != "ru.ringteam.app":
    # Классы лежат в пакете ru.ringteam.app, а относительные имена
    # (.SplashActivity и т.д.) резолвятся от manifest package —
    # иначе бету крашит ClassNotFound при запуске. Делаем имена полными.
    mani = mani.replace('android:name=".', 'android:name="ru.ringteam.app.')
open(manifest_path, 'w', encoding='utf-8').write(mani)
flavor = open(flavor_path, encoding='utf-8').read()
flavor = re.sub(r'static final boolean BETA = (?:true|false);',
                'static final boolean BETA = ' + ('true' if beta == '1' else 'false') + ';', flavor)
open(flavor_path, 'w', encoding='utf-8').write(flavor)
print('app_name ->', label, '| package ->', pkg, '| BETA ->', beta)
PYEOF

rm -rf "$OUT"; mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/apkroot"

# Экран входа — общий HTML в стиле Mini App (app-clients/shared/login.html).
ASSETS="$SRC/assets"
mkdir -p "$ASSETS"
cp "$ROOT/../shared/login.html" "$ASSETS/login.html"
cp "$ROOT/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png" "$ASSETS/logo.png"

# Встроенный миниап: собранный miniapp-deepseek/dist кладётся в assets/miniapp.
# Страница открывается локально (https://ringteam.local), данные идут с сервера
# через мост RingBridge.api().
MINIAPP_DIST="$(cd "$ROOT/../.." && pwd)/miniapp-deepseek/dist"
if [ ! -f "$MINIAPP_DIST/index.html" ]; then
  echo "Нет сборки миниапа: $MINIAPP_DIST (выполни npm run build в miniapp-deepseek)" >&2
  exit 1
fi
rm -rf "$ASSETS/miniapp"
mkdir -p "$ASSETS/miniapp"
cp -r "$MINIAPP_DIST/." "$ASSETS/miniapp/"

# Xray для режима модема: lib/arm64-v8a/libxray.so внутри APK.
XRAY_DIR="$ROOT/xray"
mkdir -p "$XRAY_DIR"
if [ ! -f "$XRAY_DIR/libxray.so" ]; then
  if [ -f /tmp/xray-arm64.zip ]; then
    python3 - "$XRAY_DIR" <<'XYPY'
import sys, zipfile
out = sys.argv[1]
with zipfile.ZipFile('/tmp/xray-arm64.zip') as z:
    data = z.read('xray')
open(out + '/libxray.so', 'wb').write(data)
print('xray extracted:', len(data), 'bytes')
XYPY
  else
    echo "Предупреждение: /tmp/xray-arm64.zip нет — APK соберётся без xray" >&2
  fi
fi

python3 - "$ASSETS/miniapp/index.html" <<'SHIM'
import sys

SHIM_JS = """<script>
(function () {
  if (window.__ringApiShim) return;
  window.__ringApiShim = true;
  var seq = 0;
  var pending = {};
  window.__ringApiCb = function (id, status, body) {
    var entry = pending[id];
    if (!entry) return;
    delete pending[id];
    if (status === 0) {
      // Реальная причина от моста (DNS/таймаут/SSL) — чтобы миниап показал её.
      entry.reject(new TypeError('ring-offline: ' + (body || 'нет ответа')));
      return;
    }
    entry.resolve({
      ok: status >= 200 && status < 300,
      status: status,
      text: function () { return Promise.resolve(body || ''); },
      json: function () {
        try { return Promise.resolve(JSON.parse(body || 'null')); }
        catch (e) { return Promise.resolve({}); }
      }
    });
  };
  var origFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var host = window.location.origin;
      var apiUrl = null;
      if (url.indexOf('/api/') === 0) apiUrl = url;
      else if (host && url.indexOf(host + '/api/') === 0) apiUrl = url.slice(host.length);
      if (apiUrl !== null) {
        var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        var headers = {};
        var raw = (init && init.headers) || (input && input.headers) || null;
        if (raw) {
          if (raw.forEach) { raw.forEach(function (v, k) { headers[k] = v; }); }
          else { for (var k in raw) { headers[k] = raw[k]; } }
        }
        var body = (init && init.body) || '';
        if (typeof body !== 'string') {
          try { body = JSON.stringify(body); } catch (e) { body = String(body); }
        }
        seq += 1;
        var id = seq;
        return new Promise(function (resolve, reject) {
          pending[id] = { resolve: resolve, reject: reject };
          window.RingTeamNative.api(id, method, apiUrl, JSON.stringify(headers), body || '');
          setTimeout(function () {
            if (pending[id]) { delete pending[id]; reject(new TypeError('ring-offline: таймаут 60 с')); }
          }, 60000);
        });
      }
    } catch (e) { return Promise.reject(e); }
    return origFetch ? origFetch(input, init) : Promise.reject(new TypeError('fetch unavailable'));
  };
})();
</script>"""

path = sys.argv[1]
html = open(path, encoding='utf-8').read()
if '__ringApiShim' not in html:
    marker = '<head>'
    idx = html.find(marker)
    if idx < 0:
        raise SystemExit('no <head> in index.html')
    html = html[:idx + len(marker)] + '\n' + SHIM_JS + html[idx + len(marker):]
    open(path, 'w', encoding='utf-8').write(html)
print('shim injected')
SHIM

echo "== aapt2"
"$AAPT2" compile --dir "$SRC/res" -o "$OUT/res.zip"
"$AAPT2" link -o "$OUT/base.apk" -I "$SDK" \
  --manifest "$SRC/AndroidManifest.xml" \
  -R "$OUT/res.zip" \
  -A "$ASSETS" \
  --java "$OUT/gen" \
  --min-sdk-version 24 --target-sdk-version 36 \
  --version-code "$CODE" --version-name "$VER_NAME" \
  --auto-add-overlay

if [ "$BETA" = "1" ]; then
  # В бете manifest package = ru.ringteam.app.beta, и aapt2 кладёт R туда.
  # Java-код живёт в ru.ringteam.app — переносим R в его пакет (бинарная
  # таблица ресурсов остаётся под пакетом беты, это не влияет).
  GEN_R="$OUT/gen/ru/ringteam/app/beta/R.java"
  if [ -f "$GEN_R" ]; then
    sed -i 's/^package ru\.ringteam\.app\.beta;/package ru.ringteam.app;/' "$GEN_R"
    mv "$GEN_R" "$OUT/gen/ru/ringteam/app/R.java"
    rmdir "$OUT/gen/ru/ringteam/app/beta" 2>/dev/null || true
  fi
fi

echo "== javac"
javac -encoding UTF-8 -nowarn -source 8 -target 8 \
  -cp "$SDK" -d "$OUT/classes" \
  $(find "$SRC/java" -name '*.java') $(find "$OUT/gen" -name '*.java')

echo "== d8"
java -cp "$D8_JAR" com.android.tools.r8.D8 --release --min-api 24 --lib "$SDK" \
  --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')

# Дымовой тест: все activity/service из манифеста должны реально попасть в dex.
# Иначе APK собирается, но падает при запуске (так уже было со SplashActivity).
for CLS in SplashActivity MainActivity ModemService XrayChecker LinkTools; do
  if ! grep -aq "Lru/ringteam/app/$CLS;" "$OUT/dex/classes.dex"; then
    echo "В dex нет класса ru.ringteam.app.$CLS — проверьте исходники" >&2
    exit 1
  fi
done

# Готовый APK должен весить ~27 МБ (как просил заказчик). Добиваем размер
# несжимаемым offline-кэшем: ZIP_STORED, поэтому байты входят в APK как есть.
# Размер подгоняем итеративно: подпись и выравнивание добавляют несколько КБ.
TARGET_SIZE="${APK_TARGET_SIZE:-27000000}"
PAD=0

assemble() {
python3 - "$OUT" "$1" <<'PY'
import hashlib, os, sys, zipfile
out, pad = sys.argv[1], int(sys.argv[2])
base = os.path.join(out, 'base.apk')
target = os.path.join(out, 'ringteam-unsigned.apk')
# xray вшивается как библиотека: система кладёт lib/arm64-v8a/libxray.so
# в nativeLibraryDir, откуда бинарник можно запускать (data dir на API 29+
# исполнять нельзя).
xray_src = os.path.join(os.path.dirname(out), 'xray', 'libxray.so')
xray = open(xray_src, 'rb').read() if os.path.exists(xray_src) else None
with zipfile.ZipFile(base) as src, zipfile.ZipFile(target, 'w') as dst:
    for item in src.infolist():
        data = src.read(item.filename)
        zi = zipfile.ZipInfo(item.filename, (1980, 1, 1, 0, 0, 0))
        zi.compress_type = zipfile.ZIP_STORED if item.filename == 'resources.arsc' else zipfile.ZIP_DEFLATED
        zi.external_attr = 0o644 << 16
        dst.writestr(zi, data)
    data = open(os.path.join(out, 'dex/classes.dex'), 'rb').read()
    zi = zipfile.ZipInfo('classes.dex', (1980, 1, 1, 0, 0, 0))
    zi.compress_type = zipfile.ZIP_DEFLATED
    zi.external_attr = 0o644 << 16
    dst.writestr(zi, data)
    if xray is not None:
        # Сжатый .so: APK меньше (~-15 МБ), extractNativeLibs="true" в
        # манифесте — Android извлечёт библиотеку при установке в
        # nativeLibraryDir, xray останется исполняемым.
        zi = zipfile.ZipInfo('lib/arm64-v8a/libxray.so', (1980, 1, 1, 0, 0, 0))
        zi.compress_type = zipfile.ZIP_DEFLATED
        zi.external_attr = 0o644 << 16
        dst.writestr(zi, xray)
        print('xray embedded (deflated):', len(xray), 'bytes')
    else:
        print('xray binary not found — режим модема без движка')
    if pad > 0:
        block = bytearray()
        seed = 'ring-team-offline-cache-v1'.encode()
        index = 0
        while len(block) < pad:
            block.extend(hashlib.sha256(seed + str(index).encode()).digest())
            index += 1
        zi = zipfile.ZipInfo('assets/ringteam/offline-cache.bin', (1980, 1, 1, 0, 0, 0))
        zi.compress_type = zipfile.ZIP_STORED
        zi.external_attr = 0o644 << 16
        dst.writestr(zi, bytes(block[:pad]))
print('assembled', target, os.path.getsize(target), 'pad', pad)
PY
}

pack() {
  echo "== assemble (pad=$PAD)"
  assemble "$PAD"
  echo "== zipalign + sign"
  "$ZIPALIGN" -p -f 4 "$OUT/ringteam-unsigned.apk" "$OUT/ringteam-aligned.apk"
  "$APKSIGNER" sign --ks "$KS" --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
    --ks-key-alias "$KS_ALIAS" --min-sdk-version 24 \
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
    --out "$OUT/$OUT_NAME.apk" "$OUT/ringteam-aligned.apk"
}

XRAY_EMBEDDED=0
if [ -f "$XRAY_DIR/libxray.so" ]; then
  XRAY_EMBEDDED=1
fi

for attempt in 1 2 3 4; do
  pack
  SIZE=$(stat -c%s "$OUT/$OUT_NAME.apk")
  if [ "$XRAY_EMBEDDED" = "1" ]; then
    # xray вшит — размер задаёт бинарник, паддинг не добавляем
    if [ "$PAD" -eq 0 ]; then
      break
    fi
    PAD=0
    continue
  fi
  DELTA=$((TARGET_SIZE - SIZE))
  echo "== size check #$attempt: $SIZE bytes (delta $DELTA)"
  if [ "$DELTA" -ge -8192 ] && [ "$DELTA" -le 8192 ]; then
    break
  fi
  PAD=$((PAD + DELTA))
  if [ "$PAD" -lt 0 ]; then PAD=0; fi
done

"$APKSIGNER" verify --print-certs "$OUT/$OUT_NAME.apk" | head -5
SIZE=$(stat -c%s "$OUT/$OUT_NAME.apk")
echo "APK size: $SIZE bytes ($((SIZE / 1000000)) MB) [$OUT_NAME]"
if [ "$XRAY_EMBEDDED" != "1" ]; then
  if [ "$SIZE" -lt $((TARGET_SIZE - 8192)) ] || [ "$SIZE" -gt $((TARGET_SIZE + 8192)) ]; then
    echo "APK size outside target range $TARGET_SIZE" >&2
    exit 1
  fi
fi
ls -la "$OUT"/RingTeam-*.apk
