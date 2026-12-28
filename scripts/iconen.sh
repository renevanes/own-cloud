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
microfoon=mic rekenblad=file-spreadsheet presentatie=presentation tegels=layout-grid compact=align-justify kolommen=columns-3 groot=grid-2x2 heel=gallery-vertical-end gesprek=messages-square toetsen=keyboard""".split()
# Getekend voor Eigen Cloud: dit staat niet in Lucide.
EIGEN = {"samenvatten": '<path d="M4 5h16"/><path d="M4 10h16"/><path d="M4 15h9"/><path d="m17 15 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"/>'}
regels = [f'  "{naam}": \'{binnen}\',' for naam, binnen in EIGEN.items()]
for paar in NAMEN:
    naam, lucide = paar.split("=")
    svg = (bron / f"{lucide}.svg").read_text()
    binnen = "".join(re.sub(r"\s+", " ", x).replace(" />", "/>") for x in re.findall(r"<(?:path|circle|rect|line|polyline|polygon|ellipse)\b[^>]*/>", svg))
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
