#!/usr/bin/env python3
"""Mag deze uitgave "latest" worden?  is-nieuwste.py VERSIE HUIDIGE...  ->  true of false

Alleen als geen van de versies die nu "latest" zijn (servers: ghcr.io, telefoons: GitHub) nieuwer is. Zo gaat "latest"
nooit terug, ook niet als een oudere pijplijn opnieuw draait. Een versie die niet te lezen is, laat de uitgave stoppen.
"""
import re
import sys


def nummer(v):
    m = re.fullmatch(r"v?(\d+)\.(\d+)", v.strip())
    if not m:
        sys.exit(f"Onleesbare versie: {v!r}")
    return int(m[1]), int(m[2])


if len(sys.argv) < 3:
    sys.exit("Gebruik: is-nieuwste.py VERSIE HUIDIGE...")
deze, *huidig = map(nummer, sys.argv[1:])
print("true" if all(deze >= h for h in huidig) else "false")
