# Eigen Cloud op je computer

Een klein programma voor Windows, Mac en Linux dat mappen gelijk houdt met je eigen cloud. Alles staat ook op je eigen schijf, dus het
werkt door zonder verbinding. Geschreven in Go: één bestand, niets extra's te installeren.

| Map | Wat |
|---|---|
| `cloud/` | praat met de cloud (`src/computers`, adressen onder `/dav/computer/`) |
| `gelijk/` | de kern: vergelijkt drie dingen (hier, in de cloud, en hoe het de vorige keer was) en doet wat nodig is |
| `systeem/` | wat per systeem anders is: vaste mappen, meestarten, volgen wat er verandert, installeren |
| `programma/` | houdt de mappen aan het werk en toont het venster op `http://127.0.0.1:21747` |
| `venster/` | het venster zelf (Nederlands; `taal/en/computer/` voor Engels). `scripts/computer-scherm.ts` maakt er `programma/uit/` van |
| `bijwerken/` | haalt nieuwe versies op en controleert de handtekening |
| `icoon/`, `pak/` | iconen (`scripts/computer-iconen.ts`) en de pakketten per systeem |

## Regels waar niemand aan komt

1. **Nooit iets overschrijven of weggooien wat het programma niet kende.** Elke opdracht aan de cloud zegt wat er volgens ons stond; is dat
   anders, dan weigert de cloud en kijken we opnieuw. Op de schijf net zo: vlak voor het vervangen kijken we of het bestand nog hetzelfde is.
2. **Aan twee kanten gewijzigd: beide blijven staan.** Die van de computer krijgt "(andere versie van Laptop 2026-12-27)" in de naam.
3. **Veel tegelijk weg of anders: eerst vragen.** Standaard vanaf 50 bestanden, in beide richtingen. Bij een andere inhoud telt elk bestand één keer per
   uur; wie zegt dat het klopt, hoeft dat uur niet weer te antwoorden. Een vraag blijft staan na opnieuw starten (`Vraagt` in `geheugen.go`). Is de hele map
   weg, dan is dat nooit een opdracht: we stoppen en zeggen het. Houdt de cloud alles van deze computer tegen (`src/ineens`), dan proberen we het elke minuut.
4. **Wat hier weggaat omdat het in de cloud weg is, blijft nog een maand in `.eigencloud/weg`.** In de cloud is er de prullenbak.
5. **Een wachtwoord komt nooit in dit programma.** Koppelen gaat via de browser (`src/computers/koppelen.ts`); de computer krijgt een eigen
   sleutel die alleen bij bestanden kan. Op Windows staat die op slot met het account (DPAPI), elders in een bestand dat alleen jij leest.

De administratie (`gegevens/paren/*.jsonl`) wordt regel voor regel bijgeschreven. Valt de stroom uit, dan klopt wat er staat nog, en wat er
net onderweg was wordt herkend en niet dubbel gedaan.

## Bouwen en testen

```
npx tsx scripts/computer-scherm.ts                    # eerst, anders is het venster leeg
cd computer && go vet ./... && go test ./...
KEREN=40000 VANAF=1 go test ./gelijk -run Willekeurig # meer willekeurige verhalen; ZAAD=110437 speelt er één na, met verslag
```

`test/computer/proef.ts` laat het echte programma samenwerken met een echte cloud (hoe: bovenin dat bestand). De workflow
`computer.yml` doet dat op Windows 11, Mac en Linux en installeert daar ook de pakketten.

Om te proberen zonder je eigen spullen te raken: `EIGEN_CLOUD_GEGEVENS=/tmp/g EIGEN_CLOUD_THUIS=/tmp/t eigen-cloud`.

## Uitgeven en bijwerken

Na het samenvoegen op `main` zet `computer.yml` een nieuwe versie bij de uitgave `computerprogramma`. Het nummer (1.<uitvoering>) staat los
van dat van de cloud. Wat iemand installeerde blijft staan; nieuwere versies komen in de map met gegevens, en het geïnstalleerde programma
start de nieuwste. Start die drie keer niet goed, dan draait de vorige weer. Er is dus nooit een beheerder nodig.

`programma.json` is ondertekend met dezelfde sleutel als de Android-app (`ANDROID_SLEUTEL`); `bijwerken/certificaat.pem` hoort gelijk te
zijn aan `android/signing/eigen/certificaat.pem`. Een programma met een andere handtekening wordt nooit uitgevoerd.

**Waar het op draait.** Windows 10 en nieuwer, macOS 13 en nieuwer (dat vraagt Go 1.27; het getal staat in `pak/mac.sh` en `pak/Info.plist`), en Linux
met een .deb- of .rpm-pakket.

**Geen gekochte handtekening** (keuze van Rene, 27-12-2026). Windows en Mac waarschuwen daarom bij de eerste keer openen; de app legt uit
waar je dan op klikt. Een Windows-computer waarop onbekende apps helemaal uit staan, laat het programma niet toe: daar is de netwerkmap voor.

## Wat het niet doet

- Snelkoppelingen, tijdelijke bestanden (`~$…`, `.tmp`, `.DS_Store` …) en namen die op Windows niet kunnen gaan niet mee; dat laatste zegt het.
- Alles wat je kiest staat ook echt op je schijf. Bestanden die pas komen als je ze opent, zijn er niet.
- Op Linux zonder vak voor iconen bij de klok (zoals kaal GNOME) open je het venster door Eigen Cloud nog een keer te starten.
