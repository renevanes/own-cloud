#!/usr/bin/env bash
# Speelt de overstap naar een eigen sleutel na op een aangesloten (nagebootste) Android, met een wegwerpsleutel.
#   android/signing/proef/proef.sh <app-release.apk zoals Gradle hem maakt, dus met de testsleutel>
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../../.." && pwd)"
APP=nl.eigencloud.app; BT="$ANDROID_HOME/build-tools/36.0.0"
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
cp "$1" "$W/oud.apk"; cp "$1" "$W/nieuw.apk"; cp "$1" "$W/vreemd.apk"
wegwerp() { openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -outform DER 2>/dev/null | openssl pkcs8 -inform DER -topk8 -nocrypt -outform DER | base64 -w0; }
ANDROID_SLEUTEL=$(wegwerp); export ANDROID_SLEUTEL
"$REPO/scripts/app-overstap.sh" "$W/eigen"
"$REPO/scripts/app-ondertekenen.sh" "$W/nieuw.apk" "$W/eigen"
"$REPO/scripts/app-aanmelden.sh" PROEFSTUKJE0123456789 "$W/nieuw.apk" "$W/bewijs.apk" "$W/eigen"   # kijkt zelf na of alleen de eigen sleutel erop staat
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$W/v.pem"
openssl req -new -x509 -key "$W/v.pem" -subj /CN=vreemd -days 100 -out "$W/v.crt"
openssl pkcs8 -in "$W/v.pem" -topk8 -nocrypt -outform DER -out "$W/v.pk8"
"$BT/apksigner" sign --key "$W/v.pk8" --cert "$W/v.crt" "$W/vreemd.apk"

mkdir "$W/k"
javac -nowarn --release 11 -cp "$ANDROID_HOME/platforms/android-37.0/android.jar" -d "$W/k" \
  "$HERE/Proef.java" "$REPO/android/app/src/main/java/nl/eigencloud/app/Ondertekening.java"
"$BT/d8" --min-api 26 --lib "$ANDROID_HOME/platforms/android-37.0/android.jar" --output "$W/proef.jar" $(find "$W/k" -name '*.class')

FOUT=0
klopt() { if [ "$2" = "$3" ]; then echo "✓ $1"; else echo "✗ $1: '$2', verwacht '$3'"; FOUT=1; fi; }
zet() { local uit; uit=$(adb install -r "$W/$1.apk" 2>&1) && grep -q Success <<<"$uit" && echo ja || { echo "nee"; echo "  $uit" | tail -2 >&2; }; }
maker() { adb shell "CLASSPATH=/data/local/tmp/proef.jar app_process / $APP.Proef /data/local/tmp/$1.apk" 2>&1 | tr -d '\r' | tee "$W/uit" | sed -n 's/^MAKER=//p'; grep -q MAKER "$W/uit" || cat "$W/uit" >&2; }
uid() { local d; d=$(adb shell dumpsys package $APP | tr -d '\r' | grep -oE '(userId|appId)=[0-9]+'); echo "${d%%$'\n'*}"; }  # geen grep -m1: die breekt de pijp af

adb root >/dev/null; sleep 5; adb wait-for-device
echo "Android $(adb shell getprop ro.build.version.release)"
for f in oud nieuw vreemd bewijs; do adb push "$W/$f.apk" /data/local/tmp/ >/dev/null; done
adb push "$W/proef.jar" /data/local/tmp/ >/dev/null; adb shell chmod 644 /data/local/tmp/*.apk /data/local/tmp/proef.jar
adb uninstall $APP >/dev/null 2>&1 || true
klopt "app met de testsleutel installeren" "$(zet oud)" ja
adb shell "mkdir -p /data/data/$APP/files && echo blijft > /data/data/$APP/files/proef"
VOOR=$(uid)
klopt "de updater accepteert de opvolger" "$(maker nieuw)" true
klopt "de updater weigert een vreemde sleutel" "$(maker vreemd)" false
klopt "Android weigert een vreemde sleutel" "$(zet vreemd)" nee
klopt "Android werkt bij naar de eigen sleutel" "$(zet nieuw)" ja
klopt "de gegevens staan er nog" "$(adb shell cat /data/data/$APP/files/proef | tr -d '\r')" blijft
klopt "zelfde app-gebruiker (dus ook de sleutelkluis van Android)" "$(uid)" "$VOOR"
klopt "de updater accepteert een volgende versie" "$(maker nieuw)" true
klopt "de updater weigert de oude testsleutel" "$(maker oud)" false
klopt "Android weigert de oude testsleutel" "$(zet oud)" nee
klopt "volgende versie met de eigen sleutel" "$(zet nieuw)" ja
klopt "het bewijs voor Google is een gewone volgende versie" "$(zet bewijs)" ja
adb shell am start -W -n "$(adb shell cmd package resolve-activity --brief $APP | tail -1 | tr -d '\r')" >/dev/null; sleep 3
klopt "de app start" "$(adb shell pidof $APP >/dev/null && echo ja)" ja
[ $FOUT = 0 ] && echo "PASS overstap" || { echo "FAIL overstap"; exit 1; }
