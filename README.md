# Ring Team Android

Исходники Android-клиента Ring Team и встроенного Mini App.

В этот репозиторий не входят сервер, Telegram-бот, база данных, Windows-клиент или личные настройки. Готовые APK находятся в [Releases](https://github.com/dmitriy3498-blip/ring-team/releases/latest).

## Состав

- `app-clients/android/` — нативная Android-оболочка, WebView-мост, offline crypto, режим модема beta и ручной APK build script.
- `app-clients/shared/login.html` — общий экран привязки устройства по одноразовому коду.
- `miniapp-deepseek/` — исходники Mini App и production bundle, который встраивается в APK.
- `app-clients/android/xray/libxray.so` — runtime Xray для beta режима модема.

Стабильный пакет: `ru.ringteam.app`. Beta пакет: `ru.ringteam.app.beta`.

## Сборка Mini App

Нужен Node.js 20+:

```bash
cd miniapp-deepseek
npm ci
npm run build
```

## Сборка APK

Ручной скрипт использует `aapt2`, `javac`, `d8`, `zipalign` и `apksigner`. Нужны Android SDK Platform 34, Build Tools и R8/D8 jar.

Пароль и путь к signing keystore не хранятся в репозитории. Перед сборкой задайте переменные:

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_JAR="$ANDROID_HOME/platforms/android-34/android.jar"
export D8_JAR="/path/to/r8.jar"
export KS="/path/to/ring-release.jks"
export KS_PASS='your-keystore-password'
export KS_ALIAS='ring'

cd app-clients/android
bash build.sh 7.1.19
BETA=1 bash build.sh 7.1.19
```

Стабильная сборка использует package `ru.ringteam.app`, beta — `ru.ringteam.app.beta`. Для воспроизведения beta режима нужен `app-clients/android/xray/libxray.so`.

## Проверка APK

```bash
aapt2 dump badging app-clients/android/out/RingTeam-7.1.19.apk
apksigner verify --print-certs app-clients/android/out/RingTeam-7.1.19.apk
bash app-clients/android/tests/run_tests.sh
```

Готовые APK и SHA-256 суммы опубликованы в release `v7.1.19`.
