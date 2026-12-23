#!/usr/bin/env bash
# Eenmalig: maakt de twee OPENBARE bestanden die bij de eigen sleutel van de app horen.
#   ANDROID_SLEUTEL=... scripts/app-overstap.sh <map>
#     certificaat.pem    het certificaat van de eigen sleutel
#     overstap.lineage   bewijs dat de testsleutel de eigen sleutel als opvolger aanwijst (APK Signature Scheme v3)
# Vastleggen in android/signing/eigen/ is het moment van de overstap. Uitleg: android/signing/README.md
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
source "$REPO/scripts/app-sleutel.sh"
MAP=${1:?Geef de map voor de twee bestanden}
[ -n "${ANDROID_SLEUTEL:-}" ] || { echo "ANDROID_SLEUTEL is leeg: zet eerst het secret in GitHub."; exit 1; }
SIGN=$(apksigner_pad)
sleutel_klaarzetten
mkdir -p "$MAP"
openssl req -new -x509 -sha256 -key "$GEHEIM/sleutel.pem" -days 10950 -subj "/O=Eigen Cloud/CN=Eigen Cloud" -out "$MAP/certificaat.pem"
rm -f "$MAP/overstap.lineage"
"$SIGN" rotate --out "$MAP/overstap.lineage" \
  --old-signer "${TEST_SLEUTEL[@]}" "${OUDE_RECHTEN[@]}" \
  --new-signer --key "$GEHEIM/sleutel.pk8" --cert "$MAP/certificaat.pem"
chmod 644 "$MAP/certificaat.pem" "$MAP/overstap.lineage"
openssl x509 -in "$MAP/certificaat.pem" -noout -fingerprint -sha256
