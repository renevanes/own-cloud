#!/usr/bin/env bash
# Maakt de APK waarmee Google ziet dat de sleutel van de app van ons is (android/signing/GOOGLE.md, "Het bewijs").
#   ANDROID_SLEUTEL=... scripts/app-aanmelden.sh <stukje tekst van Google> <uitgegeven app.apk> <bewijs.apk> [map met certificaat.pem]
# Het stukje tekst komt in assets/adi-registration.properties. Het bewijs draagt alleen de eigen handtekening, dus zonder de oude
# testsleutel en de opvolging: zo kan er bij Google geen twijfel zijn om welke sleutel het gaat. Meldt zelf niets aan.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
source "$REPO/scripts/app-sleutel.sh"
STUKJE=$(printf '%s' "${1:?Geef het stukje tekst dat Google laat zien}" | tr -d '\r\n\t ')
APK=${2:?Geef de APK van een uitgave}
UIT=${3:?Waar moet het bewijs komen?}
CERT=${4:-$REPO/android/signing/eigen}/certificaat.pem
BESTAND=assets/adi-registration.properties
[[ $STUKJE =~ ^[A-Za-z0-9+/=_.:~-]{8,1000}$ ]] || { echo "::error::Dit lijkt niet op het stukje tekst van Google: verwacht letters en cijfers achter elkaar. Kopieer het opnieuw."; exit 1; }
[ -n "${ANDROID_SLEUTEL:-}" ] || { echo "::error::Het secret ANDROID_SLEUTEL ontbreekt."; exit 1; }
SIGN=$(apksigner_pad)
ALIGN="$(dirname "$SIGN")/zipalign"; [ -x "$ALIGN" ] || ALIGN=$(command -v zipalign) || { echo "zipalign ontbreekt (Android build-tools 36.0.0)" >&2; exit 1; }
sleutel_klaarzetten
[ "$(openssl pkey -in "$GEHEIM/sleutel.pem" -pubout)" = "$(openssl x509 -in "$CERT" -noout -pubkey)" ] \
  || { echo "::error::ANDROID_SLEUTEL past niet bij $CERT."; exit 1; }
mkdir -p "$GEHEIM/pak/assets"
printf '%s' "$STUKJE" > "$GEHEIM/pak/$BESTAND"
cp "$APK" "$GEHEIM/app.apk"
(cd "$GEHEIM/pak" && zip -q -X "$GEHEIM/app.apk" "$BESTAND")
"$ALIGN" -f -p 4 "$GEHEIM/app.apk" "$GEHEIM/recht.apk"
mkdir -p "$(dirname "$UIT")"
"$SIGN" sign --v4-signing-enabled false --key "$GEHEIM/sleutel.pk8" --cert "$CERT" --out "$UIT" "$GEHEIM/recht.apk"
chmod 644 "$UIT"
# Nakijken wat Google ziet: het stukje tekst, en op elke Android alleen de eigen sleutel.
[ "$(unzip -p "$UIT" "$BESTAND")" = "$STUKJE" ] || { echo "::error::Het stukje tekst staat niet goed in de APK."; exit 1; }
WIL=$(openssl x509 -in "$CERT" -outform DER | sha256sum | cut -d' ' -f1)
ZIET=$("$SIGN" verify --print-certs "$UIT" | sed -n 's/.*certificate SHA-256 digest: //p' | sort -u)
[ "$ZIET" = "$WIL" ] || { echo "::error::De APK draagt niet alleen de eigen handtekening."; exit 1; }
echo "Klaar om te uploaden bij Google. Sleutel (SHA-256): $(sed 's/../&:/g; s/:$//' <<<"${WIL^^}")"
