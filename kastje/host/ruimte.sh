#!/bin/bash
# Het bestand voor het kastje is een paar GB; hier groeit het tot het hele kaartje of de hele schijf in gebruik is. Kan bij elke start, en doet meestal niets.
set -uo pipefail
DEEL=$(findmnt -no SOURCE /); NAAM=$(basename "$(readlink -f "$DEEL")")
NR=$(cat "/sys/class/block/$NAAM/partition" 2>/dev/null) || exit 0
SCHIJF=/dev/$(basename "$(readlink -f "/sys/class/block/$NAAM/..")")
growpart "$SCHIJF" "$NR" >/dev/null 2>&1 || true # niets te doen geeft ook een fout
resize2fs "$DEEL" >/dev/null 2>&1 || true
