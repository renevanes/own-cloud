#!/usr/bin/env bash
# Probeert een opdracht hooguit vier keer, met steeds iets langer ertussen. Voor stappen van een uitgave die een dienst van buiten nodig hebben:
# versie 1.255 (27-12-2026) ging niet door omdat ghcr.io bij de laatste stap één keer geen antwoord gaf.
# Alleen voor opdrachten die je zonder gevolgen kunt herhalen. Een opdracht met een pijp: scripts/nogeens.sh bash -c 'echo "$X" | …'
set -uo pipefail
for poging in 1 2 3 4; do
  "$@" && exit 0
  code=$?
  [ "$poging" = 4 ] && break
  wacht=$(( poging * ${NOGEENS_WACHT:-10} ))
  echo "::warning::Poging $poging lukte niet (code $code); over $wacht seconden nog eens." >&2
  sleep "$wacht"
done
exit "$code"
