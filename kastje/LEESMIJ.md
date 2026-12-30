# Eigen Cloud op een kastje thuis

Een kant-en-klaar bestand voor een Raspberry Pi (4 of 5) of een kleine computer. Je zet het op een kaartje, sluit het kastje met een netwerkkabel aan op je
router (wifi werkt niet op het kastje), en opent het met de app. Er is geen aanbieder, geen domein en geen abonnement nodig. Je hoeft nergens op in te
loggen en geen opdrachten te typen.

## Wat waar draait

| | |
|---|---|
| `host/` | Het deel buiten de containers, op het kastje in `/opt/eigen/host`. `kastje.py` maakt het certificaat, haalt de cloud op en start hem, koppelt een schijf aan, en zet op een aangesloten beeldscherm hoe je erbij komt |
| `host/compose.yml` | De twee containers: de cloud zelf (dezelfde als op een server) en Caddy als voordeur |
| `host/muur.nft` | Van buiten kan alleen het web, en alleen vanaf je eigen netwerk |
| `bouw.sh` | Maakt het bestand uit Raspberry Pi OS Lite of Debian 13, met hun eigen controlegetal |
| `proef.sh`, `proefklaar.sh`, `test/kastje/proef.ts` | Zet het echte bestand aan in een nagebootst kastje en doet alles wat iemand thuis doet |
| `uitgeven.sh` | Zet de bestanden bij de uitgave `kastje` op GitHub |
| `src/kastje`, `web/kastje`, `web/features/kastje.js` | Het deel in de cloud: de eerste start, en het scherm Je kastje |

## De eerste keer

1. Caddy zit in het bestand en start meteen. Wie het kastje opent ziet hoe ver het ophalen is, ook zonder internet.
2. `kastje.py` haalt de nieuwste cloud op (ongeveer 600 MB). Lukt dat niet, dan blijft hij het proberen.
3. De cloud ziet dat er nog geen instellingen zijn (`KASTJE=1` en geen `cluster.json`) en laat alleen `web/kastje` zien. Wie daar als eerste een naam en
   wachtwoord kiest is de eigenaar; daarna is dat scherm er niet meer. Dat kan alleen op je eigen netwerk.
4. Het kastje maakt zelf zijn sleutels. De herstelsleutel staat ook in `cluster.json`, naast de hoofdsleutel die net zoveel opent, zodat je hem later nog kunt
   bekijken (met je wachtwoord, bij Je kastje).

## Zeker weten dat het jouw kastje is

Een kastje heeft geen domein, dus ook geen gewoon certificaat. Het maakt er één keer zelf een en houdt dat. De app onthoudt de vingerafdruk (SHA-256) en praat
daarna met geen ander. De controlecode is het begin van die vingerafdruk (40 bits, in letters en cijfers): die staat op een aangesloten scherm en bij Je
kastje, zodat je kunt vergelijken. Het kastje meldt zich op je netwerk als `_eigen-cloud._tcp` (mDNS). Daar staat niets geheims in.

## Verder op een nieuw kastje

Is het kastje stuk, dan zet je een nieuw kaartje in een (ander) kastje, met de back-upschijf eraan. Bij de eerste start kies je *Ik heb al een back-up* en vul je de
herstelsleutel in (`src/kastje/terug.ts`). Het kastje koppelt de schijf aan, opent er `admin-config.enc` mee, en gaat verder als dezelfde cloud: zelfde wachtwoord, zelfde
herstelsleutel, zelfde schijf. De gegevens zelf komen terug zoals na elke andere storing (CLUSTER.md). Het nieuwe kastje heeft wel een eigen certificaat, dus de app koppel je opnieuw.

## Hoe de app erbij komt

- **Vinden.** Op het startscherm: Ja, een kastje thuis. `Kastje.java` vraagt het netwerk wie er een kastje is (mDNS), dan de router naar de naam `eigencloud`,
  en als dat allebei niets geeft kijkt hij op de adressen van je eigen netwerk. Een code scannen van het scherm van het kastje kan ook
  (`eigencloud://kastje?a=<adres in huis>&v=<vingerafdruk>`), net als het adres intypen. De app vraagt altijd eerst of het klopt, met de controlecode erbij.
- **De lijn.** Android kent het certificaat van een kastje niet, en een webweergave kan geen eigen certificaat vertrouwen zonder offline werken kwijt te raken.
  Daarom luistert de app op de telefoon zelf op `http://127.0.77.x:poort` en stuurt hij alles versleuteld door naar het kastje (`KastjeLijn.java`), alleen
  als de vingerafdruk klopt. Voor de rest van de app is het een gewone cloud op een adres dat nooit verandert. Is de poort bezet door een andere app, dan gaat er
  niets heen (`Kastje.klaar`). Een website die zijn eigen naam naar dat adres laat wijzen wordt geweigerd.
- **Verhuisd.** Geeft de router het kastje een ander adres, dan zoekt de app het zelf op, aan de vingerafdruk.
- **Het adres voor een ander.** In de app is `location.origin` bij een kastje dus niet het adres dat een ander apparaat nodig heeft. Laat je een adres zien of
  maak je een link, neem dan `cloudAdres()` (`web/shared/cloudadres.js`), en op de server `publicBase(req)`.

## De afspraak tussen cloud en kastje

De cloud draait in een container zonder rechten en kan het kastje maar vier dingen vragen, via de map `brug`: een schijf gebruiken, een schijf loskoppelen,
opnieuw starten en uitzetten. `kastje.py` vertrouwt niet wat daar staat: het kijkt zelf of de schijf er is, volgt geen verwijzingen, en voert niets uit wat
niet op zijn lijst staat. `host.ts` en `kastje.py` moeten dezelfde woorden kennen; verander je er een, laat de oude dan nog een tijd werken, want ze worden
niet op hetzelfde moment bijgewerkt.

Een schijf wordt nooit gewist of opnieuw ingedeeld. De map eronder staat op slot: is de schijf eruit, dan kan een back-up niet stilletjes op het kaartje komen.

## Bijwerken

De cloud werkt zichzelf bij zoals op een server (`eigen-update.sh`). Daarna haalt `ververs.sh` het deel buiten de containers uit die nieuwe, goedgekeurde
versie. Debian en Docker krijgen hun beveiligingsupdates vanzelf, met zo nodig 's nachts een herstart. Het bestand zelf hoeft dus nooit opnieuw op een kaartje.

## Wat het (nog) niet doet

- Onderweg kun je er niet bij, en links die je deelt werken alleen thuis.
- Mail ontvangen en versturen kan niet zonder domein. Mail uit andere postvakken laten ophalen wel.
- De gegevens op het kaartje zijn niet versleuteld: wie het kastje meeneemt kan erbij. De back-up op de schijf is dat wel.
- Alleen met een netwerkkabel, niet via wifi.
- Er is één kastje. Een tweede als reserve kan niet.

## Zelf bouwen en proberen

`.github/workflows/kastje.yml` doet dit bij elk voorstel dat het kastje raakt. Op een Linux-computer, als root: `kastje/bouw.sh pc /tmp/uit proef`. Alleen
het deel buiten de containers proberen kan zonder root: `npm test -- test/kastje-host.test.ts`.
