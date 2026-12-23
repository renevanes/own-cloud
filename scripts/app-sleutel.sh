# Gedeeld door app-overstap.sh en app-ondertekenen.sh (source dit bestand). Zet de geheime sleutel van de app uit
# ANDROID_SLEUTEL (base64 van een PKCS#8-RSA-sleutel) in een tijdelijke map die bij het stoppen verdwijnt.
# Toont nooit iets van de sleutel: de Actions-logs van deze repository zijn openbaar.
TEST_SLEUTEL=(--ks "$REPO/android/signing/test/eigen-cloud-test.p12" --ks-key-alias eigen-cloud-test --ks-pass pass:eigen-cloud-test)
# De testsleutel is openbaar. Hij mag alleen de overstap bewijzen: gegevens blijven staan, maar een app met de oude
# handtekening komt er nooit meer overheen en krijgt nergens toegang toe.
OUDE_RECHTEN=(--set-installed-data true --set-shared-uid false --set-permission false --set-rollback false --set-auth false)

apksigner_pad() {
  if [ -n "${APKSIGNER:-}" ]; then echo "$APKSIGNER"
  elif [ -x "${ANDROID_HOME:-/geen}/build-tools/34.0.0/apksigner" ]; then echo "$ANDROID_HOME/build-tools/34.0.0/apksigner"
  else command -v apksigner || { echo "apksigner ontbreekt (Android build-tools 34.0.0)" >&2; return 1; }; fi
}

sleutel_klaarzetten() {
  umask 077
  GEHEIM=$(mktemp -d)
  trap 'rm -rf "$GEHEIM"' EXIT
  printf '%s' "$ANDROID_SLEUTEL" | tr -d ' \r\n\t' | base64 -d > "$GEHEIM/sleutel.pk8" 2>/dev/null \
    && openssl pkey -inform DER -in "$GEHEIM/sleutel.pk8" -out "$GEHEIM/sleutel.pem" 2>/dev/null \
    && [ "$(openssl rsa -in "$GEHEIM/sleutel.pem" -noout -modulus 2>/dev/null | wc -c)" -ge 1024 ] \
    || { echo "ANDROID_SLEUTEL is geen geldige sleutel (minstens RSA 4096). Kopieer hem opnieuw, helemaal."; return 1; }
}
