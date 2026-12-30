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

**Terug naar een eerdere dag.** `terughalen.ts` vraagt van welke dag je cloud moet zijn, bijvoorbeeld van vlak voor een inbraak. Zonder vragen: `VOOR="20-12-2026 14:30"`.
Dan telt alleen wat op dit apparaat toen ook al binnen was: de datum in de naam van een back-up schrijft de cloud zelf, maar wanneer hij binnenkwam houdt het
apparaat bij. Is er niets anders, dan gaat het toch door en zegt het programma dat (`OOK_LATER=1` slaat deze vraag over). Is een deel niet te openen, dan volgt
het nieuwste dat wel klopt.

**Wat later overschreven wordt.** Een back-up op een eigen machine zet de vorige inhoud 30 dagen opzij (`.oud`), en `kopiemap.ts` kiest daaruit de versie die echt
klopt. Een NAS doet dat niet uit zichzelf. Daarom staat bij de stappen per merk ook hoe je momentopnamen aanzet; terughalen kan dan uit de map in zo'n momentopname.

**Op een kastje thuis.** Een kastje (kastje/LEESMIJ.md) kan hetzelfde doen zonder NAS. De eigenaar zegt in de app dat het kastje van hem is en kiest in de cloud wat het gaat doen
(`src/kastjes`). Aanmelden geeft nog nergens toegang toe; pas na die keuze, met zijn wachtwoord, mag het kastje bij de versleutelde kopie (`/api/thuiskastje/…`) en bij niets anders.
Het geheim van het kastje hangt niet aan het wachtwoord van de eigenaar, zoals bij een NAS: na een nieuw wachtwoord loopt de kopie door. Weghalen werkt meteen; de versleutelde kopie blijft op de schijf staan.
Wat in de cloud weg of anders is, bewaart het kastje zo lang als bij Regels staat (`kastje-bewaren`), en nooit korter dan dertig dagen: dat bewaakt het kastje zelf, ook als iemand de cloud overneemt.

**Nieuwe sleutels** (Bij een inbraak): een kastje meld je opnieuw aan; het begint dan in een nieuwe map en laat de oude staan. De NAS krijgt een nieuw wachtwoord en een nieuwe lege map. De oude map gaat alleen open met het oude herstelblad.

Synology, QNAP en TrueNAS: de stappen komen uit hun eigen documentatie (ophalen nagekeken op 25-12-2026, momentopnamen op 30-12-2026) en zijn niet op een echte
NAS geprobeerd. Tests: `test/zekerheid.test.ts` en `test/terughalen-moment.test.ts`.

## Kopie op je telefoon

De Android-app haalt dezelfde versleutelde back-up op (`src/zekerheid/telefoonkopie.ts`, `Kopie.java`, `android/core/…/kopie`). Voor wie zonder cloud toch bij
de eigen gegevens wil, bijvoorbeeld met één server. Het staat uit tot de eigenaar het aanzet bij Instellingen, Telefoon.

- **Halen, niet brengen.** 's Nachts, op wifi en aan de lader, elke nacht of elke week. De telefoon vraagt een lijst, haalt wat er nog niet is en gaat verder
  waar hij was. De indeling is die van de kopie thuis, dus met de herstelsleutel is hij ook op een computer terug te halen.
- **Wat erin gaat.** De nieuwste volledige back-up van de database altijd: daar staan alle mail als tekst, de agenda, contacten, taken en notities in. Te kiezen:
  bijlagen, bestanden, kleine foto's, foto's op ware grootte, en de originele mails (alleen nodig om mail weer in een cloud te zetten).
- **Hoeveel ruimte.** De eigenaar kiest een grens; het voorstel is hooguit de helft van wat er vrij is, en er blijft altijd 1 GB vrij. Past niet alles, dan
  kiest de cloud het nieuwste: eerst bestanden en bijlagen, dan kleine foto's, originele mails en grote foto's (`voorTelefoon`). Loopt de telefoon vol, dan
  geeft de kopie bij de volgende ronde ruimte terug. Past zelfs de database niet, dan blijft staan wat er stond en zegt Gezondheid het.
- **Weggegooid in de cloud** blijft nog 30 dagen op de telefoon, zolang er ruimte is. Van de database blijven de nieuwste, een van ongeveer een week en een van
  ongeveer een maand oud, en op zijn hoogst vijf. Dat gaat naar de klok van de telefoon, niet naar de datum die de cloud erbij zet.
- **De telefoon gelooft de cloud niet blind** (`KopieRonde.java`). Staat er onder dezelfde naam ineens een andere inhoud, dan houdt hij 30 dagen wat hij had.
  Is er in één keer meer dan 30 procent weg (en minstens 50 bestanden), is de database ineens meer dan de helft kleiner, of heeft de cloud andere sleutels, dan
  raakt hij niets aan. Hij vraagt het eerst aan jou en Gezondheid zegt het ook.
- **Weghalen vraagt de telefoon zelf** (`KopieVraag.java`): een scherm uit de cloud kan de kopie niet stilletjes weggooien of kleiner maken.
- **Sleutels.** Na het wachtwoord en de tweede inlogcode krijgt de telefoon twee afgeleide sleutels om te lezen, nooit de herstelsleutel. Ze liggen op
  slot in de beveiligde hardware van de telefoon (`KopieSlot.java`): die geeft ze pas na je vingerafdruk, gezicht of pincode, ook aan de app zelf. Zonder
  schermvergrendeling gaat hij niet aan. Haal je die er later af, dan vervalt het slot en blijft de herstelsleutel over.
- **Openen** kan zonder cloud en zonder internet, vanaf het startscherm van de app (`KopieActivity.java`, `www/kopie.html`). Alleen lezen, en alleen wat van de
  eigenaar is, ook al zit de hele cloud erin. De Kluis en Wachtwoordkluis gaan er niet open.
- **Kwijt?** Afsluiten bij Toestellen, loskoppelen of de app opnieuw instellen haalt de sleutels weg, zodra de telefoon verbinding heeft. Niemand kan de kopie op de
  telefoon dan nog openen. De versleutelde bestanden blijven nog 30 dagen staan, want dat afsluiten kan ook van een inbreker komen; de herstelsleutel opent ze
  (startscherm van de app, "Versleutelde kopie van je vorige cloud openen"). Zelf meteen weghalen kan altijd.
- Het is een extra, geen vervanging van de back-up: een telefoon raakt sneller stuk of kwijt dan een server. In "Waar alles staat" telt hij dus niet mee als plek.
- **Tests**: `test/telefoonkopie.test.ts` (met de echte Java-code tegen een cloud), `KopieRegelTest.java`, `test/browser/telefoonkopie.spec.ts`. Niet geprobeerd
  op een echte telefoon.

## Zelfcontrole

De app loopt zelf na of alles op je telefoon echt werkt (Instellingen, Hulp, Zelfcontrole). Er wordt alleen gekeken: er verandert niets, en wat uit staat gaat niet aan.

| Wat | Hoe | Waar |
| --- | --- | --- |
| Verbinding, op de achtergrond | De weg die de app zelf neemt, en de tijden waarop Android hem liet werken | `Zelfcontrole.java`, `ZelfRegels.java` |
| Foto's | De SHA-256 van de 40 nieuwste tegen de cloud, en er één terughalen: byte voor byte gelijk | idem, `POST /api/zelfcontrole/fotos` |
| Agenda, contacten | Na een gewone ronde: staat aan twee kanten hetzelfde? | `CalendarSync.inCloud`/`hier`, `ContactsSync` |
| Mail, meebeslissen, bijwerken, meldingen | Wat de pagina zelf kan vragen | `web/features/zelfcontrole.js` (`KIJK`) |
| Kopie | Vingerafdruk, de database nalopen en de inhoud van een paar bestanden | `KopieActivity.java` (`NAKIJKEN`) |
| Zonder internet | Vliegtuigstand aan, en alles openen via de service worker; daarna kijken of de cloud terugkomt | `web/features/zelfcontrole.js` (`proefZonder`) |
| Herstelblad | In Beheer: met wat op het blad staat de kluis uit de opslag halen, zonder iets te veranderen | `proefBlad` in `src/console/herstelsleutel.ts`, `#bladproef` |

- Elke uitkomst is een stand (goed, let, mis, uit, doen, later) met een code en getallen. De webapp maakt er een zin van, dus een onderdeel erbij is een regel in `DELEN`, de zinnen in `ZINNEN`, en
  een functie in `KIJK` of een uitkomst uit de app. `test/zelfcontrole.test.ts` faalt als een code geen zin heeft.
- De cloud bewaart de laatste uitslag per toestel (`src/zelfcontrole`), alleen voor die persoon. In het logboek komt alleen welke onderdelen niet goed zijn, en alleen als dat veranderde.
- Grenzen: video's en foto's boven 200 MB worden niet nagekeken. Weten we niet sinds wanneer foto's meegaan (een app van voor deze versie), dan telt niet mee wat ouder is dan de oudste gevonden foto.

