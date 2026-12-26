#!/usr/bin/env python3
"""Naar welke versies mag een cloud terug?  terug.py rustig.json

Schrijft de waarde van het label nl.eigencloud.terug op het image (src/cluster/vorige.ts): de oudste versie die nog mag, en daarna
wat bij "tegenhouden" staat, bijvoorbeeld "1.172 1.180-1.183". De oudste is de hoogste van "terugTot" en "meteen".

  terug.py rustig.json dringend    schrijft nl.eigencloud.dringend: "dringendTot", of niets. Wie die versie of een oudere draait, werkt
                                   zo snel mogelijk bij, ook buiten de gekozen tijden (src/cluster/bijwerktijd.ts).
"""
import json
import sys

from rustig import nummer


def label(regels):
    oudste = [regels[k] for k in ("terugTot", "meteen") if regels.get(k)]
    dicht = [(r.get("van"), r.get("tot")) for r in regels.get("tegenhouden") or []]
    for v in oudste + [v for paar in dicht for v in paar]:
        if not nummer(v):
            sys.exit(f"Onleesbare versie in rustig.json: {v!r}")
    return " ".join(([max(oudste, key=nummer)] if oudste else []) + [f"{a}-{b}" for a, b in dicht])


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as f:
        regels = json.load(f)
    if sys.argv[2:] == ["dringend"]:
        v = regels.get("dringendTot") or ""
        if v and not nummer(v):
            sys.exit(f"Onleesbare versie in rustig.json: {v!r}")
        print(v)
    else:
        print(label(regels))
