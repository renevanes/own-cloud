#!/usr/bin/env python3
"""De kern-interface als één blok voor een andere app (Tools gebruikt web/src/volgorde.txt).

  python3 kern/hulp/web.py --contract <script van de app> [--deel kop|vooraf|scripts] [--uit bestand]
  python3 kern/hulp/web.py --vensters --naam <naam van de app> [--uit bestand]

--vensters geeft de vaste vensters (melding, voortgang, ongedaan maken, menu, slotscherm, vraag) uit
kern/hulp/vensters.html, voor in de <body>; __APP__ wordt de naam van de app. Tools heeft dezelfde stukken in
web/src/vensters.html (tests/kern/controle.py bewaakt dat ze gelijk blijven).

Schrijft <style>…</style> met de opmaak (rollen.css, iconen.css, werking.css: de werking van de kern; de look zet de
app in haar eigen opmaak erna), het script van vooraf.html (het thema vóór de eerste weergave) en per script een
<script>…</script> van de kern, in de volgorde van kern/web/volgorde.txt; op de plek 'contract' komt het script van de
app (kernApp, kernHaak, kernWsSkip). __KERN_VERSIE__ wordt de versie uit kern/VERSION.
Plaats: --deel kop (de opmaak) in de <head>, vóór de eigen opmaak van de app (die wint dan); --deel vooraf vooraan in
de <body>, ná alle opmaak (thCss zet alleen opmaak vast die er al is, ook die van de app); --deel scripts onderaan de
<body>, na de vaste vensters en vóór de eigen scripts (de scripts zoeken de vensters meteen op).
Zonder --deel komen de drie achter elkaar, voor een pagina zonder eigen opmaak in de <head>.
"""
import argparse, os, re, sys

KERN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def volgorde():
    with open(os.path.join(KERN, "web", "volgorde.txt"), encoding="utf-8") as f:
        return [r.strip() for r in f if r.strip() and not r.startswith("#")]


def blok(contract, deel=None):
    with open(os.path.join(KERN, "VERSION"), encoding="utf-8") as f:
        versie = f.read().strip()
    css, js, vooraf = [], [], []
    for p in volgorde():
        if p == "contract":
            with open(contract, encoding="utf-8") as f:
                js.append(f.read())
            continue
        with open(os.path.join(KERN, "web", p), encoding="utf-8") as f:
            t = f.read().replace("__KERN_VERSIE__", versie)
        if p.endswith(".html"):
            # vooraf.html: het thema vóór de eerste weergave (één <script>), als eerste script van het blok
            m = re.fullmatch(r"\s*<script>\n?(.*?)</script>\s*", t, re.S)
            if not m:
                sys.exit(p + ": verwacht precies één <script>")
            vooraf.append(m.group(1))
            continue
        (css if p.endswith(".css") else js).append(t)
    for t in js + vooraf:
        if "</script" in t.lower():
            sys.exit("</script in een script: kan niet in het blok")
    for t in css:
        if "</style" in t.lower():
            sys.exit("</style in de opmaak: kan niet in het blok")
    # Elk script in een eigen <script>: een fout in één bestand houdt de andere niet tegen.
    scr = lambda l: "".join("<script>\n" + t + "\n</script>\n" for t in l)
    delen = {"kop": "<style>\n" + "\n".join(css) + "\n</style>\n", "vooraf": scr(vooraf), "scripts": scr(js)}
    return delen[deel] if deel else "".join(delen.values())


def vensters(naam):
    if not naam or any(t in naam for t in '<>&"\''):
        sys.exit("--naam: gewone tekst")
    with open(os.path.join(KERN, "hulp", "vensters.html"), encoding="utf-8") as f:
        return f.read().replace("__APP__", naam)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--contract")
    a.add_argument("--vensters", action="store_true")
    a.add_argument("--naam")
    a.add_argument("--deel", choices=("kop", "vooraf", "scripts"))
    a.add_argument("--uit")
    o = a.parse_args()
    if o.vensters:
        b = vensters(o.naam)
    elif o.contract:
        b = blok(o.contract, o.deel)
    else:
        a.error("--contract of --vensters")
    if o.uit:
        with open(o.uit, "w", encoding="utf-8") as f:
            f.write(b)
    else:
        sys.stdout.write(b)
