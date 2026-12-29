# Zekerheid: waar je gegevens staan

Eén belofte: **jouw gegevens blijven van jou en blijven bereikbaar.** Vier vaste woorden maken dat toetsbaar:

| Woord | Vraag in de app | Waar het oordeel vandaan komt |
|---|---|---|
| Continuïteit | Blijft het werken? | `src/zekerheid/plekken.ts`: wat gebeurt er als een stad, land of cloudbedrijf wegvalt |
| Betrouwbaarheid | Raak ik niets kwijt? | aantal volledige kopieën bij verschillende bedrijven, en of terughalen echt is getest |
| Onafhankelijkheid | Van wie hangt het af? | eigenaar en recht per aanbieder (SOEVEREINITEIT.md); de zwakste schakel telt |
| Keuzevrijheid | Kan ik weg als ik wil? | server verhuizen, alles downloaden, zelf draaien |

Regels voor het scherm (Instellingen, Waar alles staat):

- Nooit mooier dan het is. De derde server telt niet mee als plek met gegevens. Wat de plekken nog delen (land, Europese regels, adres,
  herstelsleutel, programma) staat erbij.
- Werkt door betekent: na het wegvallen blijft een meerderheid van de servers over, met minstens één volledige kopie.
- Geen IP-adressen, namen van servers of sleutels: iedereen in de cloud kan dit lezen, gasten niet.

Het scherm heeft drie weergaven van dezelfde plekken: Tekening (opent vooraan, in de stijl van het uitlegfilmpje), Kaart (waar alles staat) en Lijst
(de details per plek, zonder kaart). De
tekening staat in `web/features/cloudtekening.js`, de kaart in `cloudkaart.js`. Die gebruikt dezelfde landkaart en gebaren als de foto's
(`landkaart.js`, `web/kaart`), dus er gaat niets naar een kaartdienst van buiten. Beide krijgen alleen plekken uit `/api/zekerheid`. Meer dan twee back-ups: de rest
staat achter `+1`, maar wat het niet doet staat altijd in beeld. Wat er nog niet is (reserve, scheidsrechter, back-up) staat er als leeg vak.
Elke plek heeft zijn rol als badge, op de kaart en in de lijst; een tik opent de uitleg van die rol (`OVER` in `zekerheid.js`). UpCloud noemt bij
opslag alleen een regio; `UPCLOUD_OPSLAG` in `src/zekerheid/routes.ts` maakt daar de stad van, zodat een back-up in dezelfde stad als een server
niet als extra plek telt.
De derde server heet voor mensen overal "scheidsrechter"; in de code blijft het `witness` of `getuige`.

## Kopie thuis

Een NAS haalt de versleutelde back-up zelf op via WebDAV (`/dav/thuis/`, alleen lezen, met een eigen wachtwoord van de eigenaar). Er hoeft thuis
geen poort open. In de map staat `LEESMIJ.txt` met de opdracht om alles terug te halen (`src/zekerheid/terughalen.ts`); daarvoor is alleen de
herstelsleutel nodig, geen cloud en geen GitHub: het programma zelf staat in de map `programma` (CLUSTER.md, *Het programma in je eigen opslag*). De kopie thuis is een extra, geen vervanging: thuis kan er brand zijn, worden ingebroken of staat de NAS uit.
Na zeven dagen zonder volledige kopie waarschuwt Gezondheid.

Synology, QNAP en TrueNAS: de stappen komen uit hun eigen documentatie (nagekeken op 25-12-2026) en zijn niet op een echte NAS geprobeerd.
