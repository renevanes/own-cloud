#!/usr/bin/env bash
# Zet de gebouwde bestanden (computer/uit) bij de uitgave "computerprogramma". Alleen voor .github/workflows/computer.yml.
# De lijst programma.json gaat er als laatste bij, met een handtekening van de sleutel van Eigen Cloud: het programma voert alleen uit wat
# daarin staat (computer/bijwerken). Er draait hier geen code van anderen, omdat de sleutel hier is.   ANDROID_SLEUTEL=… uitgeven.sh 1.12
set -euo pipefail
V=$1; HIER="$(cd "$(dirname "$0")/.." && pwd)"; REPO="$(dirname "$HIER")"; TAG=computerprogramma
. "$REPO/scripts/app-sleutel.sh"
cd "$HIER/uit"
python3 - "$V" <<'PY'
import hashlib, json, os, sys
v = sys.argv[1]
def f(naam):
    d = open(naam, "rb").read()
    return {"naam": naam, "sha256": hashlib.sha256(d).hexdigest(), "grootte": len(d)}
n = f"Eigen-Cloud-{v}"
json.dump({"versie": v,
  # wat het programma zelf ophaalt om bij te werken
  "bestanden": {"windows-amd64": f(f"{n}-windows-amd64.exe"), "windows-arm64": f(f"{n}-windows-arm64.exe"), "linux-amd64": f(f"{n}-linux-amd64"), "linux-arm64": f(f"{n}-linux-arm64"), "mac": f(f"{n}-mac")},
  # wat iemand in de cloud ophaalt om te installeren (src/computers/programma.ts)
  "installeren": {"windows": f"{n}-windows-amd64.exe", "windows-arm": f"{n}-windows-arm64.exe", "mac": f"{n}.dmg", "linux-deb": f"{n}-amd64.deb", "linux-deb-arm": f"{n}-arm64.deb", "linux-rpm": f"{n}-x86_64.rpm", "linux-rpm-arm": f"{n}-aarch64.rpm"}},
  open("programma.json", "w"), indent=1)
for naam in json.load(open("programma.json"))["installeren"].values(): assert os.path.getsize(naam) > 1_000_000, naam
PY
sleutel_klaarzetten
{ printf 'eigen-cloud-computer\n'; cat programma.json; } > "$GEHEIM/wat"
openssl dgst -sha256 -sign "$GEHEIM/sleutel.pem" "$GEHEIM/wat" | base64 -w0 > programma.json.handtekening
# Past hij bij het certificaat dat in het programma zit? Zo niet, dan zou geen enkele computer nog bijwerken.
base64 -d programma.json.handtekening > "$GEHEIM/teken"
openssl x509 -in "$HIER/bijwerken/certificaat.pem" -pubkey -noout > "$GEHEIM/open.pem"
openssl dgst -sha256 -verify "$GEHEIM/open.pem" -signature "$GEHEIM/teken" "$GEHEIM/wat"
[ -z "${PROEF:-}" ] || exit 0

UITLEG="Het programma voor Windows, Mac en Linux dat mappen gelijk houdt met je Eigen Cloud. Haal het op in je cloud, bij Bestanden, Op je computer."
gh release view "$TAG" >/dev/null 2>&1 || gh release create "$TAG" --target "$GITHUB_SHA" --prerelease --latest=false --title "Eigen Cloud op je computer" --notes "$UITLEG"
gh release upload "$TAG" --clobber Eigen-Cloud-"$V"*
gh release upload "$TAG" --clobber programma.json.handtekening programma.json
# De laatste vier versies blijven staan: wie net begon met ophalen, kan dat afmaken.
gh release view "$TAG" --json assets --jq '.assets[].name' | grep '^Eigen-Cloud-' | sort -V > "$GEHEIM/alle"
HOUD=$(sed -E 's/^Eigen-Cloud-([0-9.]*[0-9]).*/\1/' "$GEHEIM/alle" | sort -Vu | tail -4)
while read -r N; do grep -qxF "$(sed -E 's/^Eigen-Cloud-([0-9.]*[0-9]).*/\1/' <<< "$N")" <<< "$HOUD" || gh release delete-asset "$TAG" "$N" --yes; done < "$GEHEIM/alle"
