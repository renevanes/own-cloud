#!/usr/bin/env bash
# Controleert zonder Android-bouwgereedschap of de app-code compileert: javac tegen de API-stubs van Android 37
# (android.jar uit het SDK-platform) en de Java 11-standaardbibliotheek.
#   ANDROID_JAR=/pad/naar/android.jar android/compile-check.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
JAR="${ANDROID_JAR:-${ANDROID_HOME:-$HOME/Android/Sdk}/platforms/android-37.0/android.jar}"
# Zonder Android SDK (bijv. in de sandbox van een agent): overslaan met een waarschuwing; de CI bouwt de app altijd
# echt (gradle lint + assemble). REQUIRE_ANDROID_JAR=1 maakt een ontbrekende SDK een fout.
if [ ! -f "$JAR" ]; then
  if [ "${REQUIRE_ANDROID_JAR:-}" = "1" ]; then echo "FAIL compile-check: $JAR ontbreekt"; exit 1; fi
  echo "OVERGESLAGEN compile-check: geen android.jar ($JAR). De CI controleert de app."; exit 0
fi
OUT="$HERE/build/compile-check"
rm -rf "$OUT"; mkdir -p "$OUT/stubs-src/nl/eigencloud/app" "$OUT/classes"
# R zoals Android hem maakt, met alleen de namen: uit de bestanden, de kleuren en de @+id's.
RES="$HERE/app/src/main/res"
velden() { sort -u | sed 's/.*/public static final int & = 1;/' | tr '\n' ' '; }
{
  echo "package nl.eigencloud.app; public final class R {"
  for soort in drawable layout font; do echo "public static final class $soort { $(ls "$RES/$soort" | sed 's/\..*//' | velden) }"; done
  echo "public static final class mipmap { $(ls "$RES/mipmap-anydpi-v26" | sed 's/\..*//' | velden) }"
  echo "public static final class color { $(grep -rhoP '<color name="\K\w+' "$RES/values" | velden) }"
  echo "public static final class style { $(grep -rhoP '<style name="\K[\w.]+' "$RES/values" | tr . _ | velden) }"
  echo "public static final class id { $(grep -rhoP '@\+id/\K\w+' "$RES/layout" | velden) }"
  echo "}"
} > "$OUT/stubs-src/nl/eigencloud/app/R.java"
cat > "$OUT/stubs-src/nl/eigencloud/app/BuildConfig.java" <<'J'
package nl.eigencloud.app;
public final class BuildConfig { public static final String VERSION_NAME = "0.0.0"; public static final int VERSION_CODE = 1; public static final String UPDATE_REPO = "x/y"; public static final String UPDATE_IMAGE = "x/y-app"; public static final String DIENST_URL = ""; public static final String CLOUD_URL = ""; }
J
set +e
javac -Xlint:all -Xlint:-options -Xlint:-deprecation -Xlint:-serial -Werror --release 11 -classpath "$JAR" -encoding UTF-8 -d "$OUT/classes" \
  $(find "$HERE/core/src/main/java" "$HERE/../kern/java" "$HERE/app/src/main/java" "$OUT/stubs-src" -name '*.java') > "$OUT/javac.log" 2>&1
rc=$?
set -e
grep -v '^Picked up' "$OUT/javac.log" || true
if [ $rc -ne 0 ]; then echo "FAIL compile-check"; exit 1; fi
echo "PASS compile-check (app + kern tegen Android API 37)"
