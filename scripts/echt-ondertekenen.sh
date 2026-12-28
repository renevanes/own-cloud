#!/usr/bin/env bash
# Zet de handtekening van Eigen Cloud onder een echtheidskenmerk (scripts/echtheid.mjs): dezelfde sleutel als de Android-app, zie
# android/signing/README.md. Er draait hier geen code van anderen, omdat de sleutel hier is.   ANDROID_SLEUTEL=… echt-ondertekenen.sh <map>
# Lukt het niet, dan gaat de uitgave door op de verklaring van GitHub alleen: ook dan werken servers gewoon bij.
set -uo pipefail
MAP=$1; REPO="$(cd "$(dirname "$0")/.." && pwd)"; CERT="${EIGEN_CERTIFICAAT:-$REPO/android/signing/eigen/certificaat.pem}"
. "$REPO/scripts/app-sleutel.sh"
rm -f "$MAP/handtekening"
onderteken() {
  [ -n "${ANDROID_SLEUTEL:-}" ] || { echo "ANDROID_SLEUTEL ontbreekt"; return 1; }
  sleutel_klaarzetten || return 1
  openssl dgst -sha256 -sign "$GEHEIM/sleutel.pem" -out "$GEHEIM/teken" "$MAP/kenmerk.txt" || return 1
  # Past hij bij het certificaat? Zo niet, dan kennen de servers deze sleutel niet.
  openssl x509 -in "$CERT" -pubkey -noout > "$GEHEIM/open.pem" && openssl dgst -sha256 -verify "$GEHEIM/open.pem" -signature "$GEHEIM/teken" "$MAP/kenmerk.txt" || return 1
  base64 -w0 "$GEHEIM/teken" > "$MAP/handtekening"
}
if onderteken; then echo "Ondertekend met de sleutel van Eigen Cloud"
else rm -f "$MAP/handtekening"; echo "::warning::Onze eigen handtekening lukte niet. Deze versie heeft alleen de verklaring van GitHub. Kijk naar het secret ANDROID_SLEUTEL (android/signing/README.md)."; fi
