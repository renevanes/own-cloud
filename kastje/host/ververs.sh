#!/bin/bash
# Eigen Cloud op een kastje thuis: haalt na het bijwerken ook dit deel (/opt/eigen/host) uit het programma dat nu draait. Dat programma is dan al
# goedgekeurd door eigen-update.sh. Klopt er iets niet, dan blijft alles zoals het was. "stil": zonder kastje.py opnieuw te starten. Een kastje dat bij een
# andere cloud hoort heeft zelf geen programma draaien; dat geeft het als tweede.
set -euo pipefail
ROOT="${EIGEN_ROOT:-/opt/eigen}"; UNITS="${EIGEN_UNITS:-/etc/systemd/system}"
BEELD=${2:-$(sed -nE 's/^    image: (\S+)  # eigen-app$/\1/p' "$ROOT/docker-compose.yml")}
[ -n "$BEELD" ] || exit 0
NIEUW="$ROOT/host.nieuw"; rm -rf "$NIEUW"; mkdir -m 755 "$NIEUW"
draai() { docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint "$1" "$BEELD" "${@:2}"; }
# Een oudere versie kent het kastje niet: dan valt er niets te verversen.
draai tar -C /app/kastje/host -cf - . 2>/dev/null | tar -C "$NIEUW" --no-same-owner -xf - 2>/dev/null || { rm -rf "$NIEUW"; exit 0; }
draai node -e 'import("/app/dist/cluster/cloudinit.js").then((m) => process.stdout.write(m.updaterScript()))' > "$NIEUW/eigen-update.sh"
bash -n "$NIEUW/eigen-update.sh"; bash -n "$NIEUW/ververs.sh"
for P in "$NIEUW"/*.py; do python3 -I -c 'import ast,sys; ast.parse(open(sys.argv[1]).read())' "$P"; done
! grep -q '"controle"' "$NIEUW/kastje.py" || timeout 60 python3 -I "$NIEUW/kastje.py" controle
[ "$(wc -c < "$NIEUW/eigen-update.sh")" -gt 1000 ]
chmod 755 "$NIEUW"/*.sh "$NIEUW/kastje.py"
if diff -rq "$NIEUW" "$ROOT/host" >/dev/null 2>&1; then rm -rf "$NIEUW"; exit 0; fi
rm -rf "$ROOT/host.oud"; [ ! -d "$ROOT/host" ] || mv "$ROOT/host" "$ROOT/host.oud"
mv "$NIEUW" "$ROOT/host"
cp "$ROOT"/host/systemd/* "$UNITS/"
systemctl daemon-reload
for U in "$ROOT"/host/systemd/*; do systemctl enable "$(basename "$U")" 2>/dev/null || true; done
[ "${1:-}" = stil ] || systemctl --no-block restart eigen-kastje.service
