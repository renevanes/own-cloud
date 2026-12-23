#!/usr/bin/env bash
# Zet de eigen handtekening op een APK die Gradle met de openbare testsleutel ondertekende.
#   ANDROID_SLEUTEL=... scripts/app-ondertekenen.sh <app.apk> [map met certificaat.pem en overstap.lineage]
# Zonder die twee bestanden is de overstap nog niet gedaan en blijft de testhandtekening staan. Zijn ze er wel, dan is
# de sleutel verplicht: terug naar de testsleutel kan niet, want telefoons weigeren die versie.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
source "$REPO/scripts/app-sleutel.sh"
APK=${1:?Geef de APK}
MAP=${2:-$REPO/android/signing/eigen}
if [ ! -e "$MAP/certificaat.pem" ] && [ ! -e "$MAP/overstap.lineage" ]; then
  echo "::warning::De app is ondertekend met de OPENBARE testsleutel: de overstap is nog niet gedaan (android/signing/README.md)."
  exit 0
fi
[ -s "$MAP/certificaat.pem" ] && [ -s "$MAP/overstap.lineage" ] || { echo "::error::$MAP is onvolledig: certificaat.pem en overstap.lineage horen bij elkaar."; exit 1; }
[ -n "${ANDROID_SLEUTEL:-}" ] || { echo "::error::Het secret ANDROID_SLEUTEL ontbreekt. Zonder de eigen sleutel weigeren telefoons de nieuwe versie, dus er komt geen uitgave."; exit 1; }
SIGN=$(apksigner_pad)
sleutel_klaarzetten
if [ "$(openssl pkey -in "$GEHEIM/sleutel.pem" -pubout)" != "$(openssl x509 -in "$MAP/certificaat.pem" -noout -pubkey)" ]; then
  echo "::error::ANDROID_SLEUTEL past niet bij android/signing/eigen/certificaat.pem. Zet de oorspronkelijke sleutel terug."; exit 1
fi
# Android 8 kent geen opvolging en blijft de eerste handtekening zien; vanaf Android 9 (28) telt de eigen sleutel.
ROTATIE=(); "$SIGN" sign --help 2>&1 | grep -q -- --rotation-min-sdk-version && ROTATIE=(--rotation-min-sdk-version 28)
"$SIGN" sign --lineage "$MAP/overstap.lineage" ${ROTATIE[@]+"${ROTATIE[@]}"} \
  "${TEST_SLEUTEL[@]}" --next-signer --key "$GEHEIM/sleutel.pk8" --cert "$MAP/certificaat.pem" "$APK"
rm -f "$APK.idsig"
# Nakijken wat een telefoon met Android 9 of nieuwer ziet.
WIL=$(openssl x509 -in "$MAP/certificaat.pem" -outform DER | sha256sum | cut -d' ' -f1)
ZIET=$("$SIGN" verify --min-sdk-version 28 --print-certs "$APK")
grep -q "certificate SHA-256 digest: $WIL" <<<"$ZIET" || { echo "::error::De APK draagt de eigen handtekening niet."; exit 1; }
"$SIGN" verify "$APK" >/dev/null
echo "Ondertekend met de eigen sleutel van de app ($WIL)"
