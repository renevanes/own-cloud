#!/bin/bash
# Zet de bestanden voor het kastje bij de uitgave "kastje", met vaste namen zodat de site er altijd naar de nieuwste kan verwijzen.
# Alleen voor .github/workflows/kastje.yml, vanaf main.   kastje/uitgeven.sh <versie> <map>
#
# De bestanden die er staan blijven staan tot de nieuwe er helemaal zijn. Eerst komen de nieuwe erbij als "nieuw-…"; pas als GitHub van elk hetzelfde
# controlegetal geeft, wisselen de namen om. kastje.json gaat als eerste weg en komt als laatste terug: ontbreekt hij, dan zet `herstel` de vorige bestanden terug.
set -euo pipefail
NOGEENS="$(cd "$(dirname "$0")/.." && pwd)/scripts/nogeens.sh"; V=$1; cd "$2"; TAG=kastje; API="repos/$GITHUB_REPOSITORY/releases"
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

er() { gh api "$API/tags/$TAG" --jq '.assets[] | "\(.name) \(.id) \(.digest)"' > er.txt; }
nummer() { awk -v n="$1" '$1 == n { print $2 }' er.txt; }
noem() { "$NOGEENS" gh api -X PATCH "$API/assets/$1" -f name="$2" --silent; }
weg() { [ -z "$1" ] || gh api -X DELETE "$API/assets/$1" --silent; }
herstel() {
  local N; er
  if [ -n "$(nummer oud-kastje.json)" ] && [ -z "$(nummer kastje.json)" ]; then # breekt dit ook af, dan gaat de volgende keer hier verder
    for N in $(awk '/^oud-/ && $1 != "oud-kastje.json" { print substr($1, 5) }' er.txt) kastje.json; do weg "$(nummer "$N")"; noem "$(nummer "oud-$N")" "$N"; done
  fi
  er; for N in $(awk '/^(oud|nieuw)-/ { print $2 }' er.txt); do weg "$N"; done
}
herstel # van een vorige keer die halverwege stopte
NU=$(nummer kastje.json); [ -z "$NU" ] || NU=$(gh api -H "Accept: application/octet-stream" "$API/assets/$NU" | jq -r .versie)
# Een oude uitvoering die iemand opnieuw start, mag een nieuwer bestand niet vervangen.
[ -z "$NU" ] || [ "$(printf '%s\n' "$NU" "$V" | sort -V | tail -1)" = "$V" ] || { echo "::notice::Versie $NU staat er al en is nieuwer dan $V. Er verandert niets."; exit 0; }

trap 'echo "::error::Uitgeven lukte niet. De vorige bestanden blijven staan."; herstel' EXIT
BESTANDEN=(Eigen-Cloud-kastje-raspberry-pi.img.xz Eigen-Cloud-kastje-computer.img.xz SHA256SUMS kastje.json)
for N in "${BESTANDEN[@]}"; do ln -f "$N" "nieuw-$N"; done
gh release upload "$TAG" "${BESTANDEN[@]/#/nieuw-}"
er; for N in "${BESTANDEN[@]}"; do grep -qE "^nieuw-$N [0-9]+ sha256:$(sha256sum "$N" | cut -d' ' -f1)\$" er.txt || { echo "$N kwam niet goed aan" >&2; exit 1; }; done
[ -z "$(nummer kastje.json)" ] || noem "$(nummer kastje.json)" oud-kastje.json
for N in "${BESTANDEN[@]}"; do
  [ "$N" = kastje.json ] || [ -z "$(nummer "$N")" ] || noem "$(nummer "$N")" "oud-$N"
  noem "$(nummer "nieuw-$N")" "$N"
done
trap - EXIT
herstel || echo "::warning::De vorige bestanden staan er nog als oud-…; de volgende keer gaan ze weg."
echo "::notice::Versie $V staat bij de uitgave $TAG."
