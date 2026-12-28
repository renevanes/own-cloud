#!/usr/bin/env bash
# Geeft de stijlen uit bij de uitgave "stijlen" van deze repository: elk pakket als eigen bestand, en als laatste de lijst stijlen.json met de
# handtekening van Eigen Cloud. Clouds halen ze daar op (src/stijlen/winkel.ts). Alleen voor .github/workflows/stijlen.yml. Er draait hier geen
# code van anderen, omdat de sleutel hier is.   ANDROID_SLEUTEL=… stijlen-uitgeven.sh [map]     Alleen maken, niets uitgeven: PROEF=1
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"; UIT="${1:-$REPO/build/stijlen}"; TAG=stijlen; CERT="${EIGEN_CERTIFICAAT:-$REPO/android/signing/eigen/certificaat.pem}"
. "$REPO/scripts/app-sleutel.sh"
mkdir -p "$UIT"
if [ -z "${PROEF:-}" ]; then
  cd "$REPO"
  gh release view "$TAG" >/dev/null 2>&1 || gh release create "$TAG" --target "$GITHUB_SHA" --prerelease --latest=false --title "Stijlen voor Eigen Cloud" \
    --notes "Hoe de app eruitziet. Je cloud haalt ze hier zelf op: kies er een in de app, bij Meer, Stijlen."
  gh release view "$TAG" --json assets --jq '.assets[].name' > "$UIT/er.txt"
  rm -f "$UIT/nu.json"; if grep -qx stijlen.json "$UIT/er.txt"; then gh release download "$TAG" -p stijlen.json -O "$UIT/nu.json"; fi
fi
node "$REPO/scripts/stijlen.mjs" pak "$UIT"
sleutel_klaarzetten
openssl dgst -sha256 -sign "$GEHEIM/sleutel.pem" -out "$UIT/handtekening" "$UIT/lijst.txt"
# Past hij bij het certificaat dat de clouds kennen? Zo niet, dan zou geen enkele cloud nog een stijl ophalen.
openssl x509 -in "$CERT" -pubkey -noout > "$GEHEIM/open.pem"
openssl dgst -sha256 -verify "$GEHEIM/open.pem" -signature "$UIT/handtekening" "$UIT/lijst.txt"
node "$REPO/scripts/stijlen.mjs" bundel "$UIT"
[ -z "${PROEF:-}" ] || exit 0
while read -r N; do gh release upload "$TAG" --clobber "$UIT/$N"; done < "$UIT/nieuw.txt"
gh release upload "$TAG" --clobber "$UIT/stijlen.json"
# Van elke stijl blijven de laatste twee versies staan: een cloud die net de vorige lijst las, kan die dan nog ophalen.
sort -V "$UIT/er.txt" "$UIT/nieuw.txt" | uniq | grep -E '^[a-z]+-[0-9]+\.json$' | awk -F- '{ rij[$1] = rij[$1] " " $0; n[$1]++ } END { for (s in rij) { split(rij[s], a, " "); for (i = 1; i <= n[s] - 2; i++) print a[i] } }' |
  while read -r N; do gh release delete-asset "$TAG" "$N" --yes; done
