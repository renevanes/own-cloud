# Eigen Cloud op een kastje thuis

Een kant-en-klaar bestand voor een Raspberry Pi (4 of 5) of een kleine computer. Je zet het op een kaartje, sluit het kastje met een netwerkkabel aan op je
router (wifi werkt niet op het kastje), en opent het met de app. Er is geen aanbieder, geen domein en geen abonnement nodig. Je hoeft nergens op in te
loggen en geen opdrachten te typen.

Zo'n kastje wordt een eigen, nieuwe cloud, of het gaat iets doen voor een cloud die je al hebt (hieronder, "Bij een cloud die je al hebt"). Dat hoef je niet
van tevoren te kiezen: het bestand is voor iedereen hetzelfde en er zit niets geheims in.

## Wat waar draait

| | |
|---|---|
| `host/` | Het deel buiten de containers, op het kastje in `/opt/eigen/host`. `kastje.py` maakt het certificaat, haalt de cloud op en start hem, koppelt een schijf aan, en zet op een aangesloten beeldscherm hoe je erbij komt |
| `host/koppeling.py`, `rollen.py`, `kopie.py`, `schijf.py` | Een kastje bij een cloud die er al is: aanmelden, vragen wat het moet doen, een kopie bewaren, en de schijf daarvoor |
| `host/basis.py` | Wat die delen allemaal nodig hebben, en wat deze computer aankan |
| `host/start` | Waarmee een computer start van zijn vaste schijf, terwijl het systeem op de stick staat |
| `host/compose.yml` | De twee containers: de cloud zelf (dezelfde als op een server) en Caddy als voordeur |
| `host/muur.nft` | Van buiten kan alleen het web, en alleen vanaf je eigen netwerk |
| `bouw.sh` | Maakt het bestand uit Raspberry Pi OS Lite of Debian 13, met hun eigen controlegetal |
| `proef.sh`, `proefklaar.sh`, `test/kastje/proef.ts` | Zet het echte bestand aan in een nagebootst kastje en doet alles wat iemand thuis doet |
| `proef-kopie.sh`, `test/kastje/kopie.ts` | Hetzelfde met een nagebootste computer van vijftien jaar oud, die een kopie bewaart van een cloud die er al is |
| `test/toestel/kastje.ts`, `test/toestel/kastje-huis.sh` | De echte app op een nagebootste telefoon en het echte bestand samen op één netwerk, met twee echte clouds: vinden, aanmelden, en wat er misgaat bij een ander certificaat, een verlopen code of een kastje dat al van een ander is (`.github/workflows/kastje-app.yml`) |
| `src/kastjes` | Het deel in die cloud: aanmelden, de taak, en wat het kastje vertelt |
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

## Bij een cloud die je al hebt

Een kastje dat nog van niemand is zegt dat op je netwerk (`vrij=1`), en in `/kastje-stand.json` wat het aankan. Daarna:

1. **Is dit van jou?** De app van de eigenaar ziet het kastje thuis en vraagt dat, met de controlecode erbij.
2. **Aanmelden.** Bij ja haalt de app in de cloud een code op die één keer werkt, tien minuten geldt en alleen bij dit certificaat past. Die geeft hij met het
   adres van de cloud aan `POST /kastje/aanmelden`, over de lijn met precies dit certificaat. Het kastje maakt zelf een geheim en meldt zich bij de cloud. Het
   wachtwoord van de eigenaar komt er niet aan te pas.
3. **De taak.** Het kastje vraagt elke minuut zelf aan de cloud wat het moet doen; van buiten kan er niemand bij. Het antwoord is een woord uit een vaste lijst
   (`rollen.py`) met een paar getallen, nooit een opdracht of een programma. De eigenaar kiest in de cloud, met zijn wachtwoord, ook als hij niet thuis is.
4. **Vertellen.** In dezelfde vraag staat hoe het gaat: de computer, de schijven, hoe ver de kopie is. Een scherm aan het kastje is niet nodig.

Vanaf dat moment heet het op je netwerk `_eigen-kastje._tcp`. Zo ziet een andere app het nog wel, en kan die zeggen dat het al van iemand is; bij welke cloud
het hoort staat er niet. Was een ander je voor, zet het bestand dan opnieuw op de stick: dan is het weer van niemand. Die ander kreeg nooit iets van jou.

Weghalen in de cloud werkt meteen. Het kastje hoort dat zelf (`410`), vergeet zijn geheim en is weer vrij. De versleutelde kopie blijft op de schijf.

Bijwerken doet zo'n kastje zelf, elke week, uit dezelfde bron als altijd (`beelden.json`). De cloud kan daar geen andere plek voor opgeven.

### Wat een computer aankan

`machine()` in `basis.py`. Een eigen cloud vraagt SSE4.2 (elke processor vanaf ongeveer 2009, maar niet elke Atom) of ARM, en 2 GB. Een kopie bewaren kan op elke
64-bits computer met 1 GB: dat deel is gewoon Python. Kan een computer geen eigen cloud aan, dan haalt hij die ook niet op en zegt hij wat er wel kan.

### Een kopie van je cloud

`kopie.py` haalt op wat ook een NAS krijgt (ZEKERHEID.md, "Kopie thuis"), dus terughalen gaat op dezelfde manier. Op de schijf staat `kopie-<nummer>` met de kopie, en
ernaast de lijst van wat erin zit met een controlegetal. Elke zes uur een ronde; daarna leest hij een deel terug om te kijken of het nog klopt.

- **Wat weg is.** Verdwijnt iets uit de cloud of verandert het, dan gaat het hier opzij met een einddatum. Hoelang kiest de eigenaar bij Regels; het kastje zelf houdt
  minstens dertig dagen aan, en een einddatum kan alleen naar achteren. Is er ineens meer dan 30% weg, dan is het een half jaar. Weet het kastje niet zeker hoe laat het
  is, dan gaat er niets weg.
- **De tijd.** Een oude computer met een lege batterij weet niet hoe laat het is. Zet de tijdserver hem niet goed, dan vraagt het kastje het aan drie vaste sites, en
  twee daarvan moeten het eens zijn (`tijd_zeker` in `basis.py`). Nooit aan de cloud: wie die overneemt kon de bewaartijd anders laten verlopen.
- **De database.** Naar elke dag van die tijd kun je terug: elke week een volledige back-up, met alle wijzigingen ertussen.
- **Vol.** Dan komt er niets nieuws bij, en zegt Gezondheid hoeveel er te weinig is. Er gaat nooit iets weg wat nog niet over zijn datum is, en de laatste volledige
  kopie dus ook niet. Past niet alles, dan gaat de nieuwste back-up van de database voor.
- **Nieuwe sleutels** (na een inbraak): een nieuwe map. De oude blijft minstens een half jaar, en gaat pas weg als de nieuwe compleet is.

### Een schijf voor de kopie

Een schijf wissen gebeurt alleen hier, en alleen als de eigenaar dat voor precies deze schijf goedvond: hij ziet de naam en de grootte. Het kastje kijkt alles zelf na. Het
wist nooit de schijf waar het op draait, nooit een schijf in gebruik, nooit twee keer voor hetzelfde ja, en **nooit een schijf waar al een kopie op staat**, ook niet als de
cloud daarom vraagt. Wie de cloud overneemt kan zo de kopie niet laten wissen. Een schijf met een kopie erop gaat gewoon verder.

Op de gewiste schijf komt ook een klein deel om van te starten. Een oude computer kiest de stick namelijk niet uit zichzelf. Eerst zoekt hij de stick; ziet hij die
pas later, dan start het systeem met de kernel die op de schijf staat. Zit de stick er niet in, dan staat dat in gewone taal op het scherm, en gaat het vanzelf verder als hij er
weer in zit. Een nieuwere computer (UEFI) krijgt de stick vooraan in zijn eigen lijst.

Wat er met de hand overblijft: de allereerste keer moet de computer van de stick starten. Vaak is dat één keer het opstartmenu (F11, F12 of Esc). Wil je dat hij na een
stroomstoring vanzelf aangaat, dan staat dat ook in de BIOS ("Restore on AC Power Loss").

### Een taak erbij

Een regel in `rollen.py` en in `src/kastjes/rollen.ts`, en in `machine()` wat hij van de computer vraagt. Een taak is een draad met `stop()`, `nu_meteen()` en
`stand()`. De cloud laat alleen zien wat in beide lijsten staat en wat dit kastje zelf zegt aan te kunnen.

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

Een schijf voor de back-up van een eigen cloud wordt nooit gewist of opnieuw ingedeeld. De map eronder staat op slot: is de schijf eruit, dan kan een back-up niet stilletjes op het kaartje komen.

## Bijwerken

De cloud werkt zichzelf bij zoals op een server (`eigen-update.sh`). Daarna haalt `ververs.sh` het deel buiten de containers uit die nieuwe, goedgekeurde
versie. Debian en Docker krijgen hun beveiligingsupdates vanzelf, met zo nodig 's nachts een herstart. Het bestand zelf hoeft dus nooit opnieuw op een kaartje.

## Wat het (nog) niet doet

- Onderweg kun je er niet bij, en links die je deelt werken alleen thuis.
- Mail ontvangen en versturen kan niet zonder domein. Mail uit andere postvakken laten ophalen wel.
- De gegevens op het kaartje zijn niet versleuteld: wie het kastje meeneemt kan erbij. De back-up op de schijf is dat wel.
- Alleen met een netwerkkabel, niet via wifi.
- Een eigen cloud op een kastje heeft geen tweede kastje als reserve.
- Een kastje bij een bestaande cloud kan alleen een kopie bewaren. Hoofdcloud, reserve en scheidsrechter komen nog.
- Terughalen van die kopie kan niet rechtstreeks uit het kastje: de schijf moet in of aan een computer die ext4 leest (Linux).
- Verhuist je cloud naar een ander adres, dan meld je het kastje opnieuw aan. De kopie op de schijf gaat dan verder.

## Zelf bouwen en proberen

`.github/workflows/kastje.yml` doet dit bij elk voorstel dat het kastje raakt. Verandert er op `main` iets dat in het bestand zit, dan bouwt en test hij
het opnieuw en vervangt hij daarna vanzelf de bestanden bij de uitgave `kastje`. Gaat er iets mis, dan blijven de vorige staan.

Zelf doen kan op een Linux-computer, als root: `kastje/bouw.sh pc /tmp/uit proef`. Alleen het deel buiten de containers proberen kan zonder root: `npm test -- test/kastje-host.test.ts test/kastje-kopie.test.ts`.
