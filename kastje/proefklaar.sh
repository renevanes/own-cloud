#!/bin/bash
# Alleen voor de proef: laat een kopie van het bestand voor het kastje zijn programma's bij onze eigen plek ophalen, met de code van dit voorstel erin.
#   kastje/proefklaar.sh <bestand.img> <deel met alles> <adres van de plek> [extra regels voor daemon.json]
set -euo pipefail
LUS=$(losetup -fP --show "$1"); udevadm settle || true; M=$(mktemp -d)
mount "${LUS}p$2" "$M"
printf '{ "app": "%s/renevanes/eigen-cloud:latest", "caddy": "%s/renevanes/eigen-caddy:latest" }\n' "$3" "$3" > "$M/opt/eigen/beelden.json"
python3 -I - "$M/etc/docker/daemon.json" "$3" "${4:-{\}}" <<'PY'
import json, sys
f, plek, extra = sys.argv[1:4]
j = json.load(open(f)); j["insecure-registries"] = [plek]; j.update(json.loads(extra)); json.dump(j, open(f, "w"))
PY
rm -f "$M/opt/eigen/caddy.tar"; docker save "$3/renevanes/eigen-caddy:latest" -o "$M/opt/eigen/caddy.tar"
umount "$M"; losetup -d "$LUS"; rmdir "$M"
