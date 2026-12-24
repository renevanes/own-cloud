#!/usr/bin/env python3
"""Welke versie krijgen de clouds van klanten?  rustig.py uitgaven.json rustig.json PROEFVERSIE HUIDIGE [NU]

Schrijft de versie die "rustig" moet worden, of niets als alles blijft zoals het is. Een versie is rustig als:
  - hij minstens zeven dagen uit is;
  - de proefcloud (de cloud van de eigenaar, die elke versie meteen neemt) antwoordt en deze versie of een nieuwere draait;
  - hij niet in rustig.json bij "tegenhouden" staat: [{"van": "1.140", "tot": "1.143", "reden": "..."}].
"meteen" in rustig.json slaat de week over, voor een dringende herstelversie. "rustig" gaat nooit terug.
PROEFVERSIE en HUIDIGE mogen leeg zijn (de proefcloud antwoordt niet; er is nog geen rustige versie).
"""
import datetime
import json
import re
import sys

WEEK = datetime.timedelta(days=7)


def nummer(v):
    m = re.fullmatch(r"v?(\d+)\.(\d+)", (v or "").strip())
    return (int(m[1]), int(m[2])) if m else None


def moment(s):
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))


def kies(uitgaven, regels, proef, huidig, nu):
    uit = {}
    for u in uitgaven:
        n = nummer(u.get("tag_name"))
        if n and u.get("published_at") and not u.get("draft") and not u.get("prerelease"):
            uit[n] = moment(u["published_at"])
    dicht = []
    for r in regels.get("tegenhouden") or []:
        van, tot = nummer(r.get("van")), nummer(r.get("tot"))
        if not van or not tot or van > tot:
            sys.exit(f"Onleesbare regel bij tegenhouden: {r}")
        dicht.append((van, tot))
    kan = []
    if regels.get("meteen"):
        m = nummer(regels["meteen"])
        if not m:
            sys.exit(f"Onleesbare versie bij meteen: {regels['meteen']!r}")
        if m in uit:
            kan.append(m)
        else:
            print(f"Versie {regels['meteen']} (meteen) is nog niet uit", file=sys.stderr)
    if nummer(proef):
        kan += [n for n, t in uit.items() if nu - t >= WEEK and n <= nummer(proef)]
    else:
        print("De proefcloud antwoordt niet; alleen 'meteen' telt", file=sys.stderr)
    kan = [n for n in kan if not any(a <= n <= b for a, b in dicht) and n > (nummer(huidig) or (0, 0))]
    return max(kan) if kan else None


if __name__ == "__main__":
    if len(sys.argv) < 5:
        sys.exit("Gebruik: rustig.py uitgaven.json rustig.json PROEFVERSIE HUIDIGE [NU]")
    with open(sys.argv[1], encoding="utf-8") as f:
        uitgaven = json.load(f)
    with open(sys.argv[2], encoding="utf-8") as f:
        regels = json.load(f)
    nu = moment(sys.argv[5]) if len(sys.argv) > 5 else datetime.datetime.now(datetime.timezone.utc)
    v = kies(uitgaven, regels, sys.argv[3], sys.argv[4], nu)
    if v:
        print(f"{v[0]}.{v[1]}")
