#!/usr/bin/env bash
# JVM-тесты разбора ключей режима модема (без Android-устройства).
# Использование: bash tests/run_tests.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${SDK:-${ANDROID_HOME:-}/platforms/android-34/android.jar}"
JSON_JAR="${JSON_JAR:?Set JSON_JAR to an org.json-compatible jar path}"
if [ ! -f "$SDK" ]; then
  echo "нет android.jar: $SDK" >&2
  exit 1
fi
if [ ! -f "$JSON_JAR" ]; then
  echo "нет org.json jar: $JSON_JAR" >&2
  exit 1
fi

OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

javac -encoding UTF-8 -source 8 -target 8 -nowarn \
  -cp "$SDK:$JSON_JAR" -d "$OUT" \
  "$ROOT/app/src/main/java/ru/ringteam/app/LinkTools.java" \
  "$ROOT/app/src/main/java/ru/ringteam/app/XrayChecker.java" \
  "$ROOT/tests/ModemEngineTest.java"

# org.json должен идти раньше android.jar: в android.jar лежат заглушки.
java -cp "$OUT:$JSON_JAR:$SDK" ru.ringteam.app.ModemEngineTest
