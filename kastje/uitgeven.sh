#!/bin/bash
# Zet de bestanden voor het kastje bij de uitgave "kastje", met vaste namen zodat de site er altijd naar de nieuwste kan verwijzen.
# Alleen voor .github/workflows/kastje.yml, vanaf main.   kastje/uitgeven.sh <versie> <map>
set -euo pipefail
V=$1; cd "$2"; TAG=kastje
# Een kastje haalt bij de eerste start de cloud op die nu uit is. Die moet het kastje dus al kennen.
docker pull -q ghcr.io/renevanes/eigen-cloud:latest
docker run --rm --network none --entrypoint test ghcr.io/renevanes/eigen-cloud:latest -f /app/kastje/host/kastje.py || { echo "::notice::De nieuwste uitgave van de cloud kent het kastje nog niet. Start deze pijplijn opnieuw zodra die er is."; exit 0; }
for S in raspberry-pi computer; do mv "Eigen-Cloud-kastje-$V-$S.img.xz" "Eigen-Cloud-kastje-$S.img.xz"; mv "Eigen-Cloud-kastje-$V-$S.img.uitgepakt.sha256" "$S.uitgepakt"; done
python3 -I - "$V" <<'PY'
import hashlib, json, os, sys, time
def f(s):
    n = f"Eigen-Cloud-kastje-{s}.img.xz"; h = hashlib.sha256()
    with open(n, "rb") as b:
        while d := b.read(1 << 20): h.update(d)
    return {"naam": n, "sha256": h.hexdigest(), "grootte": os.path.getsize(n), "uitgepakt": open(f"{s}.uitgepakt").read().split()[0]}
json.dump({"versie": sys.argv[1], "gemaakt": time.strftime("%Y-%m-%d"), "raspberry-pi": f("raspberry-pi"), "computer": f("computer")}, open("kastje.json", "w"), indent=1)
PY
cat kastje.json; jq -r '."raspberry-pi", .computer | .sha256 + "  " + .naam' kastje.json > SHA256SUMS; sha256sum -c SHA256SUMS
UITLEG="Je eigen cloud op een Raspberry Pi of een kleine computer thuis. Het kastje heeft een netwerkkabel naar je router nodig; wifi werkt niet. Hoe je begint staat op https://renevanes.github.io/own-cloud/kastje.html"
gh release view "$TAG" >/dev/null 2>&1 || gh release create "$TAG" --target "$GITHUB_SHA" --prerelease --latest=false --title "Eigen Cloud op een kastje thuis" --notes "$UITLEG"
gh release edit "$TAG" --notes "$UITLEG" >/dev/null  # ook een uitgave die er al was krijgt de tekst van nu
gh release upload "$TAG" --clobber Eigen-Cloud-kastje-*.img.xz SHA256SUMS kastje.json
