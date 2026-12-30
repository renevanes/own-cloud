#!/usr/bin/env bash
# Maakt web/shared/iconen.js opnieuw uit de Lucide-iconen (ISC-licentie). Alleen nodig als er een icoon bij komt:
# voeg hieronder "naam=lucide-naam" toe en draai dit script. De Dienst heeft een eigen kopie (web-dienst/iconen.js).
set -euo pipefail
cd "$(dirname "$0")/.."
VERSIE=1.95.0
MAP=${LUCIDE:-}
if [ -z "$MAP" ]; then
  MAP=$(mktemp -d); trap 'rm -rf "$MAP"' EXIT
  (cd "$MAP" && npm pack --silent "lucide-static@$VERSIE" >/dev/null && tar xzf ./*.tgz)
  MAP="$MAP/package"
  LUCIDE="$MAP" "$0"; exit
fi
python3 -I - "$MAP/icons" web/shared/iconen.js <<'PY'
import re, sys, pathlib
bron, doel = map(pathlib.Path, sys.argv[1:])
NAMEN = """mail=mail agenda=calendar foto=image persoon=user-round personen=users-round contacten=book-user server=server meer=menu
uit=log-out inbox=inbox verzonden=send archief=archive schrijf=square-pen spam=shield-alert prullenbak=trash-2 ster=star
label=tag bijlage=paperclip links=chevron-left rechts=chevron-right antwoord=reply allen=reply-all doorsturen=forward ongelezen=mail-open
plus=plus zoek=search upload=upload download=download sluit=x vink=check let-op=triangle-alert herhaal=repeat plek=map-pin
kaart=map speel=play telefoon=smartphone delen=share-2 wissel=arrow-left-right slot=lock weergave=sliders-horizontal
gezond=activity klok=history offline=wifi-off pakket=package opslag=hard-drive fout=bug bel=bell sleutel=key-round
wereld=globe bon=receipt ververs=refresh-cw verhuis=truck extern=arrow-up-right regels=list-filter overzicht=layout-dashboard
vraag=message-circle bericht=megaphone euro=euro kaartje=ticket palet=palette recht=scale logboek=scroll-text
lijst=clipboard-check
radio=radio nieuws=newspaper boek=book-open bladwijzer=bookmark voorlezen=volume-2 muzieklijst=list-music bedrijf=building-2 goed=circle-check mis=circle-alert maan=moon wolk=cloud kosten=wallet
huis=house puntjes=ellipsis ophalen=cloud-download map=folder bestand=file tekst=file-text geluid=music film=clapperboard
map-erbij=folder-plus map-in=folder-input link=link computer=laptop
taken=list-checks notitie=sticky-note vast=pin zon=sun
assistent=sparkles stop=square scan=scan-text camera=camera draai=rotate-cw
kopieer=copy plak=clipboard-paste print=printer oog=eye pauze=pause inloggen=log-in instellingen=settings vingerafdruk=fingerprint
stekker=plug los=unplug aanuit=power persoon-erbij=user-plus terugdraai=undo-2 hulp=life-buoy terug=arrow-left verder=arrow-right
verboden=ban koop=shopping-cart betaal=credit-card beveiligd=shield-check wekker=alarm-clock vergroot=maximize
bewaar=save opmaak=type vet=bold cursief=italic opsomming=list
vraagteken=circle-question-mark info=info bord=square-kanban deur=door-open tabel=table
microfoon=mic rekenblad=file-spreadsheet presentatie=presentation tegels=layout-grid compact=align-justify kolommen=columns-3 groot=grid-2x2 heel=gallery-vertical-end gesprek=messages-square toetsen=keyboard koud=snowflake
munt=coins spaarpot=piggy-bank paraplu=umbrella bliksem=zap altijd=infinity kroon=crown lamp=lightbulb meter=gauge
lagen=layers hand=hand hart=heart taal=languages letters=a-large-small sorteer=arrow-down-a-z gereedschap=wrench hamer=gavel medaille=award
handtekening=signature zandloper=hourglass werk=briefcase-business route=route dubbel=combine schemer=sun-moon minder=trending-down
vlag=flag atoom=atom verloop=chart-line hoeken=square-round-corner verband=waypoints kopjes=heading wiki=library-big
citaat=text-quote code=code doorhalen=strikethrough genummerd=list-ordered inspringen=list-indent-increase uitspringen=list-indent-decrease streep=separator-horizontal inhoud=table-of-contents omlaag=chevron-down omhoog=arrow-up sjabloon=layout-template min=minus""".split()
# Getekend voor Eigen Cloud: dit staat niet in Lucide.
EIGEN = {"samenvatten": '<path d="M4 5h16"/><path d="M4 10h16"/><path d="M4 15h9"/><path d="m17 15 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"/>'}
# Een vlak achter de lijnen (klasse v), dat alleen te zien is bij een stijl die het kleurt: de hoeveelste vorm van de tekening zelf, of een eigen vorm.
VLAK = {"mail": "M2 7l8.99 5.73a2 2 0 0 0 2.02 0L22 7v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z", "agenda": "M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "foto": "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21h13a2 2 0 0 0 2-2z",
  "tegels": "M14 4a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1zM3 15a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z", "taken": "M2 3h8.5v8H2z", "klok": "M12 12V3a9 9 0 0 1 9 9z", "wekker": "M12 13V5a8 8 0 0 1 8 8z",
  "tabel": "M3 9V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4z", "pakket": "M3.29 7 12 12v10a2 2 0 0 1-1-.27l-7-4A2 2 0 0 1 3 16V8a2 2 0 0 1 .29-1z", "opslag": "M2 12h20v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z", "kosten": "M3 6.5h17a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2z",
  "telefoon": "M6 14h12v6a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z", "verhuis": "M2 6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v12H3a1 1 0 0 1-1-1z", "kaart": "M9 3.24 15 5.76v15l-6-2.53z", "overzicht": "M3 4a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM14 13a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1z",
  "inbox": "M2 12h6l2 3h4l2-3h6v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z", "bord": "M3 5a2 2 0 0 1 2-2h5v18H5a2 2 0 0 1-2-2z",
  "persoon": 0, "personen": 1, "contacten": 1, "server": 1, "notitie": 0, "assistent": 0, "huis": 0, "bedrijf": 4, "instellingen": 1, "gesprek": 0, "zon": 0, "bon": 2, "boek": 1, "bladwijzer": 0, "bestand": 0, "tekst": 0, "bel": 1, "delen": 1, "stekker": 2, "palet": 0,
  "computer": 0, "camera": 1, "speel": 0, "lijst": 0, "bericht": 0, "map": 0, "slot": 0, "wolk": 0, "beveiligd": 0, "film": 2, "nieuws": 3, "deur": 3, "archief": 0, "verzonden": 0, "prullenbak": 2, "spam": 0, "koop": 1}
def met_vlak(naam, vormen):
    v = VLAK.get(naam)
    if isinstance(v, str): return [f'<path class="v" stroke="none" d="{v}"/>'] + vormen
    if v is None: return vormen
    return [re.sub(r"^<(\w+)", r'<\1 class="v"', vormen[v])] + vormen[:v] + vormen[v + 1:]  # vooraan, anders valt een lijn eronder weg
regels = [f'  "{naam}": \'{binnen}\',' for naam, binnen in EIGEN.items()]
for paar in NAMEN:
    naam, lucide = paar.split("=")
    svg = (bron / f"{lucide}.svg").read_text()
    binnen = "".join(met_vlak(naam, [re.sub(r"\s+", " ", x).replace(" />", "/>") for x in re.findall(r"<(?:path|circle|rect|line|polyline|polygon|ellipse)\b[^>]*/>", svg)]))
    regels.append(f"  {naam!r}: '{binnen}',".replace(f"{naam!r}", f'"{naam}"'))
doel.write_text('''/**
 * Alle iconen van Eigen Cloud: één set, één lijndikte. Gemaakt door scripts/iconen.sh; niet met de hand wijzigen.
 * De tekeningen komen van Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors.
 */
const TEKENING = {
''' + "\n".join(regels) + '''
};

/** Een icoon als SVG-tekst. Het is versiering: de tekst of het aria-label van de knop vertelt wat hij doet. */
export const icoon = (naam, klas = "") => `<svg class="ic${klas ? ` ${klas}` : ""}" viewBox="0 0 24 24" aria-hidden="true">${TEKENING[naam] ?? ""}</svg>`;

/** Het beeldmerk: een wolk met een slakkenhuis erin. */
export const MERK = '<svg class="merk" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="13"/><path class="wolk" d="M33.5 34.8H20.5a10.8 10.8 0 1 1 10.3-13.9h2.7a6.95 6.95 0 1 1 0 13.9Z"/><path class="huis" d="M20.5 29.2a5.2 5.2 0 1 1 5.2-5.2c0 1.5-1.2 2.6-2.6 2.6s-2.6-1.1-2.6-2.6"/></svg>';

/** Vult elke <i data-icoon="naam"> in de pagina met zijn icoon, en <i data-merk> met het beeldmerk. */
export function vulIconen(root = document) {
  for (const el of root.querySelectorAll("[data-icoon]")) el.outerHTML = icoon(el.dataset.icoon, el.className);
  for (const el of root.querySelectorAll("[data-merk]")) el.outerHTML = MERK;
}
''')
PY
cp web/shared/iconen.js web/shared/knopiconen.js web/shared/schermlezer.js web/shared/tooltip.js web-dienst/   # de Dienst draait los van de cloud
