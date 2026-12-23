# Een andere app op de kern zetten (overstappen)

Voor agents in een andere repository (Spelletjes, Eigen Cloud, Schakel, of een nieuwe app). Start dit vanuit die
repository; Tools zelf verandert er niet door.

## Voorwaarden (eerst nakijken, anders stoppen en Rene melden)
- De kern in Tools is **stabiel**: `kern/VERSION` is 2.0.0 of hoger (zie `ROUTEKAART.md`). Tot die tijd niet overstappen.
- Rene heeft gezegd dat deze app nu overstapt. Zeg in je eerste bericht expliciet dat je `renevanes/renes-tools`
  alleen leest (om de kern te kopiëren) en dat je alleen in je eigen repository schrijft.

## Stappen
1. **Kopie halen.** Kloon Tools ondiep (`git clone --depth=1 https://github.com/renevanes/renes-tools /tmp/tools`) en
   draai `python3 /tmp/tools/kern/hulp/kopie.py maak .` in de hoofdmap van de app. Dat zet `kern/` met `KOPIE.json`.
   Wijzig niets in `kern/`: `python3 kern/hulp/kopie.py controleer kern` faalt dan (zet die regel in de CI van de app;
   met `--bron <kern van Tools bij die commit>` is het zeker, ook als iemand `KOPIE.json` aanpaste).
2. **Java erbij.** Voeg `kern/java` toe aan de bronnen van de bouw (zonder Gradle: als extra bronmap voor javac; met
   Gradle: `sourceSets.main.java.srcDirs += '../kern/java'`). Java 8-bron, minSdk 24 (zoals Tools).
3. **Contract invullen** in `Application.onCreate`, vóór al het andere (zie `LEESMIJ.md`, "Contract met de app"):
   `Kern.logboek(…)`, `Kern.draden(…)`, `Kern.omgeving(…)`, `Taal.kanalen`, `Doorwerken.init(…)` en
   `Updater.app(new Updater.AppGegevens(code, naam, niveau, "eigenaar/repo", updateBase, apkNaam, merk, scherm, actie, token))`.
   Kies een eigen `merk` (bijv. `renes-spelletjes`): de interface bevat dan `<MERK>-UI`, het startscherm `<MERK>-START`.
4. **Manifest.** Neem de onderdelen over die de kern nodig heeft (dienst van Doorwerken, ontvanger van de installatie,
   FileProvider voor de APK) zoals in het manifest van Tools, met de rechten erbij.
5. **Interface.** `python3 kern/hulp/web.py --contract <script van de app> --deel kop` geeft de opmaak
   (in de `<head>`, vóór je eigen opmaak), `--deel vooraf` het thema vóór de eerste weergave (vooraan in de `<body>`, ná
   alle opmaak) en `--deel scripts` de scripts (onderaan de `<body>`, na de vensters); het contract-script vult `kernApp`, `kernHaak` en `kernWsSkip` in (voorbeeld: `web/src/script/02-kern.js`
   van Tools). De vaste vensters (`#modal`, `#sheet`, `#undo`, `#toast`, `#vg`, `#lockscr`) geeft
   `python3 kern/hulp/web.py --vensters --naam <naam van de app>`, voor in de `<body>`. Heeft de app geen
   `Kern.Omgeving`, geef dan haar naam met `Kern.naam("…")` (slotscherm, logcat-label `<naam>Start`).
   **Eigen look** (sinds 2.3.0): de opmaak van de kern is alleen de werking, met de standaardkleuren uit `rollen.css`.
   Zet daarna in de `<head>` je eigen opmaak: je eigen waarden voor
   de rollen (`:root{--primary:…}` en een `@media (prefers-color-scheme: dark)`-blok) en je eigen look. Je hoeft niets
   van Tools op te heffen. Welke rollen er zijn: `LEESMIJ.md`, "Weergave".
6. **Publiceren.** Maak de updatelijst met `kern/hulp/updatelijst.py` (zoals `build.sh` van Tools: `<merk>-web2`, met
   de sleutel waarmee de APK ondertekend is; de app controleert met haar eigen certificaat). Bestaande gebruikers stappen één keer hard over: de laatste versie
   in het oude formaat zet de nieuwe APK klaar, daarna alleen het nieuwe formaat (Rene is de enige gebruiker).
7. **Wat de app zelf maakt** (zit in 2.0.0 nog niet in de kern; voorbeeld in Tools, namen vrij te kiezen):
   - Bijwerken (sinds 2.7.0 in de kern): geef bij het starten `Bijwerken.melder(json -> …)` (naar `window.onUpdateStatus`
     van de pagina) en eventueel `Bijwerken.rechtVragen(…)`; de brug roept `Bijwerken.controleer`, `installeer` en bij
     openen `kijkVanzelf` aan (Tools: brug `checkUpdates`, `installUpdate`). In de interface tekent de app de balk via
     `kernApp.updBalk`, `updControle`, `updInterface` en `versie` (`script/bijwerken.js`); Wat is er nieuw: `kernNieuw`
     geeft de versies sinds de vorige keer, het venster maakt de app (Tools: `web/src/script/27-…`, `28-versie-updates.js`).
   - App-slot: alleen als de app een slot wil. Het slotscherm `#lockscr` uit de vensters roept `Android.lockUnlock()`
     aan; het script dat het toont en het cijferblok vult (Tools: `26-app-slot.js`) en de brug rond `Lock` (Tools:
     `lockState`, `lockUnlock`, `lockBio`, `lockTryCode` in `MainActivity`) maakt de app zelf. Spelletjes heeft geen slot
     nodig: laat dan `#lockscr` gewoon verborgen.
   Komt dit later in de kern, dan als toevoeging binnen 2.x: wat de app zelf maakte blijft werken.
8. **Testen.** De tests in `kern/tests/jvm` draaien mee in de app (met het meegeleverde `org.json` voor de JVM), plus een rooktest dat de app start en bijwerkt.
9. **Melden.** Een kort bericht aan Rene: welke kernversie, wat er anders is, en dat een nieuwe APK nodig is.

## Per app (keuze van Rene, 20-12-2026)
- **Spelletjes**: alles wat nodig is zit in 2.0.0. De eigen Updater (ECDSA over de HTML, `apk` in git) gaat eruit;
  melden via de eigen worker, snelkoppelingen per spel en kleine brugfuncties (scherm aan, balkkleur, delen, opslaan)
  blijven voorlopig in de app zelf. Werkwijze van die repository (`git pull --rebase`) blijft zoals hij is.
- **Schakel**: `Voorlezen` vervangt `Speaker` (`Luisteraar.zin` = de zin die meelicht); de site als één bestand bouwen
  in plaats van `web.zip`.
- **Eigen Cloud**: `WachtzinKluis` leest de bestaande kluis (zelfde formaat, extra gegevens "vault"); stil installeren met
  `Updater.stilToestaan(true)`. Http/Json/DNS/GitHub uit de eigen `core` blijven daar.
- **Lokale AI (elke app, sinds 2.2.0)**: wil een app zoeken op betekenis, dan downloadt hij geen eigen model maar vraagt
  hij Tools (`Embedden.vraag(c, "nl.rene.tools", "F7:8F:8F:09:83:20:FB:85:37:2E:4A:35:A4:5E:44:84:29:B3:CF:F3:33:E2:AD:30:E3:A7:1F:2D:75:AC:CC:C7", …)`
  = het certificaat van Tools, zoals in `publish.sh`; met de `<queries>`-regel uit `LEESMIJ.md`). `BEZIG` = Tools
  gebruikt het model zelf (de assistent, de zoekindex): later opnieuw proberen. Tools laat alleen
  apps toe die in `EmbedVoorApps.APPS` staan (pakket + SHA-256 van het certificaat): een nieuwe app daar toevoegen is
  een wijziging in Tools (`BIJDRAGEN.md`). Spelletjes en Eigen Cloud staan er al in. Zonder Tools of zonder model geeft
  het een foutcode; de app laat dan zien dat zoeken op betekenis niet kan.

## Een nieuwere kern
Zelfde stap 1 opnieuw (de kopie wordt vervangen), lees `WIJZIGINGEN.md` vanaf je oude versie, en pas het contract aan
als de hoofdversie omhoog ging.
