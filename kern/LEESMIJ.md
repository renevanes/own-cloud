# Kern: het gedeelde basisframework

De kern is het deel van Tools dat elke app van Rene nodig heeft: updates ophalen en controleren, regio en taal,
thema, dialogen en vaste interface-patronen, opslag en lijsten in pagina's. Hij staat nu als map in deze
repository (keuze van Rene, 19-12-2026: "map in Tools, later los") en is zo opgezet dat hij later een eigen
repository kan worden, of dat een andere app hem kan overnemen.

## Indeling
- `VERSION`: de versie van de kern (semver, los van de versie van Tools). `Kern.VERSIE` is gelijk.
- `java/nl/rene/kern/`: Java (package `nl.rene.kern`, Java 8, minSdk 24, dezelfde regels als in `AGENTS.md`).
- `tests/jvm/nl/rene/kern/`: Java-tests van de kern (`tests/run-jvm.sh` draait ze mee).
- `web/script/*.js`, `web/*.css`, `web/vooraf.html`: interface (zie "Weergave" hieronder). In `web/src/volgorde.txt` van de app staan ze als `kern:script/…`;
  `tools/web-samenvoegen.py` zet ze op die plek in `web/index.html` en vult `__KERN_VERSIE__` in.
- `ai-modellen.json`: de AI-modellen van alle apps; zie "AI-modellen" hieronder.
- `WIJZIGINGEN.md`: wat er per versie van de kern veranderde.

## De regel: de kern kent de app niet
- Java in de kern gebruikt niets uit `nl.rene.tools` (en geen `R.` van de app). De app gebruikt de kern met
  `import nl.rene.kern.…`.
- JavaScript in de kern gebruikt geen namen die alleen een script van de app maakt. Wat de kern van de app nodig
  heeft, gaat via het contract hieronder.
- `tests/kern/controle.py` bewaakt beide (vanuit `tests/run-ui.sh`), en dat `Kern.VERSIE` gelijk is aan `VERSION`.

## Contract met de app (interface)
- `kernApp` (in `basis.js`), door de app ingevuld: `scherm()` (het open scherm), `toon(naam)`, `ga(naam)` (met
  terug naar waar je was), `terug()`, `ouder(naam)` (het scherm erboven) en `balken()` (systeembalken opnieuw kleuren);
  voor bijwerken (`script/bijwerken.js`, sinds 2.7.0) `versie()`, `updBalk(tekst, procent, knop)`, `updControle(tekst)`
  en `updInterface(handmatig)`, en een element `#upd-live` (aria-live) als de app dat heeft. Java: `Bijwerken.melder(…)`
  stuurt de uitkomst naar `window.onUpdateStatus`.
- `kernHaak(naam, fn)` / `kernMeld(naam, …)`: de kern meldt iets, de app haakt erop in. Nu: `venster` (een venster
  gaat open), `regio` (regio of taal veranderde).
- `kernWsSkip(…sleutels)`: sleutels van `store` die niet mee gaan in de backup.
- `dialogFocus.lagen(…selectors)`: eigen vensters van de app die zich als dialoog gedragen.
- `UI_PAG_SCHERM`, `UI_PAG_HOUD`, `UI_VG_WAT` (patronen): de app voegt haar lijsten toe met `Object.assign`.
- **Elementen die de app levert** (nu in `web/src/vensters.html` van Tools): `#modal` met `#modal-*`, `#sheet` met
  `#sheet-*`, `#undo`, `#toast`, `#vg` (voortgangsbalk) en `#lockscr`. Een andere app krijgt ze met
  `kern/hulp/web.py --vensters` (uit `kern/hulp/vensters.html`, bewaakt gelijk aan die van Tools). Het blok van `#modal` heeft ook `#cmh-keuze` en `#cmh-wacht` van Tools (verborgen, door geen kernscript gebruikt; ze blijven zodat het blok gelijk blijft).
- **Bewust zo** (geen bezwaar voor een andere app): `Lock` gebruikt vaste sleutelnamen `rt-lock*` en de tekst `Lock.CHALLENGE` (de
  Keystore is per app, dus dat werkt in elke app). De opslag in de interface heet `rt.…` (per app eigen). De bewaker kijkt alleen naar namen in JavaScript en packages in Java, per bestand
  (een lokale naam in een kernbestand verbergt een gelijknamige van de app), en naar het vaste merk van Tools in Java.
- De brug `Android` is de native kant; welke functies de kern gebruikt, staat in de scripts zelf.
- `KERN_VERSIE`: de versie in de interface.

## Weergave: de werking in de kern, de look in de app (sinds 2.3.0)
Keuze van Rene (21-12-2026): de techniek onder de weergave delen, maar elke app houdt haar eigen look, indeling en thema.
- `rollen.css`: de namen waarmee de kern kleurt (`--bg --card --hi --ink --muted --line --outline --primary --on-primary
  --tonal --on-tonal --chip --on-chip --inv --inv-ink --ok --warn --bad --on-bad`) en vormt (`--r-card --r-ctl`), met
  standaardwaarden voor licht en donker. Een app zet haar eigen waarden in `:root{…}` en `@media (prefers-color-scheme:
  dark){:root{…}}` in haar eigen opmaak; Zwart (AMOLED) is `html.th-zwart` (eigen waarden met `:root:root.th-zwart`).
  Een paar maten hebben een rol met een standaard in `werking.css`: `--scrim` (de waas achter een venster) en
  `--kop-hoogte` (waar de tabbladen blijven staan).
- `werking.css`: hoe wat de kern levert werkt en waar het staat: de vaste vensters (`#modal`, `#sheet`, `#toast`,
  `#undo`, `#vg`, `#lockscr`), knoppen (`.big`, `.tonal`, `.ghost`), het zoekveld, de schakelaar (`.tg`,
  `input.switch`), tabbladen (`.pctabs`), pagina's (`.ui-pager`), Hoe werkt dit?, Eenmalig instellen, een lege lijst,
  wachten (`.wacht`, `.upd-prog`) en zoomen (`.bz-*`). Alleen kleuren uit de rollen, geen schermen van een app
  (`tests/kern/controle.py`). Het is een nette standaard; de look (lettertype, maten, afronding, schaduw, eigen schermen)
  zet de app in haar eigen opmaak **na** het blok van de kern, die wint dan. Tools doet dat in `web/src/ontwerp.css`.
- `vooraf.html`: het thema vóór de eerste weergave (`thCss`: zet de regels voor donker vast op licht of donker, met de
  stand uit `rt.themeNow`). Moet vooraan in de `<body>`, ná alle opmaak (ook die van de app): `hulp/web.py --deel vooraf`.
- Java, de WebView (sinds 2.5.0): `Weergave.eigenPagina(web)` (JavaScript en opslag aan, geen `file://` of
  `content://`; alleen voor de eigen interface, niet voor websites van buiten), `Weergave.gestopt(a, v, d, soort)` in
  `onRenderProcessGone` (logregel, WebView weg, venster opnieuw opbouwen), `WeergaveBewaking.zet(web, a, plek)` (Android 10+; `plek` = het scherm, mag weg:
  vastgelopen weergave melden en na `HERSTART_MS` in beeld opnieuw starten) en `BeeldControle.kijk` (Android 8+: wat er
  echt op het scherm staat, om een leeg scherm te herkennen; wat de app dan doet, beslist ze zelf).
- Bewust niet in de kern: de navigatie (schermen, terug, Start), het startscherm, de speler en de indeling van schermen.
  Die verschillen per app (Schakel heeft een eigen router); delen zou een app juist meer werk geven. Ook niet: wat Tools
  doet bij een leeg scherm (afdeklaag, losse apps): dat hangt aan de vensters van Tools.
- Java, het thema (sinds 2.6.0): `ThemaKeuze` is de kant van Java van `thema.js`: de app laat `Android.themeSet(json)`
  `ThemaKeuze.save` aanroepen (en `themeLocation` `ThemaKeuze.lastLocation`, voor zonsondergang); daarna weet Java met
  `ThemaKeuze.dark(c)`/`amoled(c)` of de app donker is, voor de achtergrond bij het opstarten en native vensters (de kleuren
  zelf zijn de look van de app). `Nachtstand.pas(c, ontvanger, actie)` zet het opstartscherm van Android (12+) gelijk met
  het thema en plant een wekker zonder wekken voor de volgende wissel naar de ontvanger van de app (niet geëxporteerd),
  die dan opnieuw `pas` aanroept; ook na `themeSet`, het starten en een herstart. Elk scherm vangt dan `uiMode` zelf op
  (configChanges), en het opstartthema heeft een achtergrond in `values` en `values-night`.

## Contract met de app (Java)
- `Kern.logboek(l)`: de app geeft bij het starten haar logboek (Tools: `App.log` in `App.onCreate`); zonder logt de kern niets.
- `Kern.draden(d)`: hoe de app werk voor een draad veilig maakt (Tools: `App.veilig`); `Kern.veilig(r)` gebruikt dat, en
  vangt zonder app elke fout zelf (alleen de soort in het logboek).
- `Doorwerken.init(c, dienst, klaar)`: de voorgronddienst die de app actief houdt zolang er werk loopt (Tools:
  `DoorwerkDienst`, met een stille melding op kanaal `Doorwerken.CHANNEL`) en `klaar` (op de hoofddraad, als niets meer
  loopt). Zonder dienst blijft alleen de wakelock.
- `Updater.app(gegevens)`: wat de updatecontrole over de app weet (`Updater.AppGegevens`: versie, niveau, GitHub-repository,
  updatemap, naam van de APK in de release `app`, het scherm dat de uitkomst van een installatie krijgt en het token van de
  installatie). De app geeft ze bij het starten, vóór iets anders; zonder werkt de app zichzelf nooit bij en laadt hij de
  meegeleverde interface. De handtekening
  van `update.json` controleert de Updater met het certificaat van de geïnstalleerde app zelf.
- `Kern.omgeving(o)` (`Kern.Omgeving`, Tools: `KernOmgeving`): wat `Logboek`, `Statistiek`, `Diagnose` en `Melding`
  van de app nodig hebben: naam en Java-package, of een functie mag (`statistiek` = iets naar de privé repository; zonder
  omgeving nee), het foutlogboek lezen, de accu, de JobService die `Logboek.JOB_ID` uitvoert, de sleutel van deze
  installatie (versleutelt de GitHub-sleutel in het instellingenbestand `statistiek`) en wat tools of schermen aan een
  melding meegeven (alleen kenmerken). Versie en User-Agent komen uit `Updater.app()`, dus die moet ook gezet zijn.
- `Lock` (het app-slot) bewaart zijn instellingen in het instellingenbestand `lock` en gebruikt request code
  `Lock.REQ_CONFIRM` (90; geen eigen code met dat getal). De app toont zelf het slotscherm, roept `onHidden`/`onShown`
  aan, zet `unlocked` na ontgrendelen, geeft `onActivityResult` voor `REQ_CONFIRM` door aan `Lock.onConfirmResult` en
  vertaalt de meldingen `MSG_*` (Nederlands) zelf.
- `Voortgang.van(uit, soort, aantal)`: `uit` (`Voortgang.Uit`) stuurt elk bericht naar de interface (Tools: `MainActivity`,
  `onVoortgang` in `kern/web/script/patronen.js`).
- `Taal.kanalen`: de meldingskanalen van de app `{id, naam, uitleg}` in het Nederlands; het woordenboek `taal/en.json`
  staat in de assets van de app.

## Losse onderdelen (sinds 2.1.0; een app gebruikt wat hij nodig heeft)
- `Voorlezen` (met `Zinnen`): de stem van de telefoon, zin voor zin (`spreekZinnen`, `Luisteraar.zin`), standaard alleen
  een stem die zonder internet werkt (`Opties`). Foutcodes `GEEN_STEM`, `GELUID_BEZIG`, `MISLUKT`: de tekst maakt de app
  (Tools: `SystemSpeech`). `magNu(…)`: wanneer het mag (Tools: alleen met de app in beeld).
- `Download` (sinds 2.9.0): een groot bestand downloaden dat verdergaat waar het gebleven was. `Download.haal(url, deel,
  grootte, max, stap, stop)` op een eigen draad (met `Doorwerken`); bij `Gestopt`, `Offline` en `GeenRuimte` blijft het halve
  bestand staan, bij `Fataal` helpt opnieuw proberen niet. De app geeft elk bestand (versie en adres) een eigen `deel`,
  controleert daarna zelf `Download.sha256(deel)` en hernoemt het pas dan. `Updater` en de AI-modellen van Tools gebruiken hem.
- `Scherm`: scherm aan houden, kleur van de systeembalken, tekst delen, kort trillen (waarden begrensd).
- `Snelkoppeling`: een snelkoppeling op het startscherm en de snelle keuzes bij lang drukken; het Intent maakt de app.
- `Doorgeven`: een melding naar een eigen https-doorgeefadres (geen sleutel op de telefoon), kop `X-App` = het merk.
- `Updater.stilToestaan(true)` + de keuze `Updater.stilZet` + `Updater.installeerStil(c, inBeeld, pr)`: een
  klaargezette update zonder tik installeren (Android 12+, niet met de app in beeld). Standaard uit; Tools zet het nooit aan.
- `WachtzinKluis`: een bestand versleuteld met een wachtwoordzin (PBKDF2 + AES-GCM), met openen via een bewaarde
  sleutel voor de vingerafdruk.
- `Embedden` (sinds 2.2.0): teksten omzetten naar vectoren met één model voor al je apps. De app met het model zet
  `Embedden.aanbieden(motor, mag)` en per toegelaten app `Embedden.toestaan(pakket, sha256)`, en in zijn manifest
  `<provider android:name="nl.rene.kern.EmbedAanbieder" android:authorities="<pakket>.kern.embedden" android:exported="true" />`.
  Een andere app vraagt `Embedden.vraag(c, "<pakket van de aanbieder>", "<SHA-256 van zijn certificaat>", teksten, dims)`
  (niet op de hoofddraad; de teksten gaan alleen naar precies die app, ook als een andere app de naam opeist) met in
  zijn manifest `<queries><provider android:authorities="<pakket van de aanbieder>.kern.embedden" /></queries>`. De
  uitkomst noemt het model (`model`): vectoren van een ander model zijn niet te vergelijken. Grenzen: `MAX_TEKSTEN`,
  `MAX_TEKST`, `MAX_SAMEN`, dims 32–1024. Foutcodes (`GEEN_AANBIEDER`, `GEWEIGERD`, `UIT`, `GEEN_MODEL`, `BEZIG` (de
  aanbieder gebruikt het model zelf: later opnieuw), `ONGELDIG`, `HOOFDDRAAD`, `MISLUKT`): de tekst maakt de app.
  De aanbieder roept `toestaan` vóór `aanbieden` aan: tot dan wacht een vraag hooguit 5 seconden. Tools biedt zijn zoekmodel aan (`EmbedVoorApps`).

## AI-modellen: één lijst voor alle apps (sinds 2.10.0)
Keuze van Rene (24-12-2026): welk bestand bij een AI-model hoort en of er iets nieuwers is, houden we op één plek bij.
- `ai-modellen.json`: per model `sleutel`, `versie`, `soort` (`taal` of `zoek`), `repo`, `commit`, `bestand`, `grootte`,
  `sha256` en eventueel `vervangt` (de sleutel van het model waarvan dit de opvolger is). Naam, uitleg, eigen id en hoeveel
  geheugen het vraagt, horen bij de app; die verwijst met de sleutel. Een app hoeft niet elk model aan te bieden.
- `hulp/ai_modellen.py lijst` controleert de lijst zonder netwerk; `nieuwer` zoekt op Hugging Face naar nieuwere modellen van
  dezelfde maker in ongeveer dezelfde grootte. Het wekelijkse onderhoud van Tools draait dat voor alle apps; een andere app
  bouwt die controle dus niet na, maar krijgt een nieuw model met een nieuwe kopie van de kern.
- Een nieuw model overnemen (na overleg met Rene): een nieuwe regel met een eigen sleutel en `vervangt`, `VERSION` omhoog.
  Nooit het bestand van een bestaande sleutel wijzigen: telefoons en servers die het hebben, zouden hun model kwijt zijn.
- Tools maakt er bij het bouwen `AiLijst.java` van (`tools/ai-lijst.py`); Eigen Cloud leest de JSON (vanaf zijn kopie van kern 2.10.0).

## Versie bijhouden
- Patch: een fout opgelost, niets anders voor de app. Minor: iets bij, de app hoeft niets. Hoofd: de app moet iets
  aanpassen (een naam in het contract anders of weg).
- Een wijziging in `kern/` = `VERSION` en `Kern.VERSIE` samen omhoog en een regel in `WIJZIGINGEN.md`. Tools zelf
  publiceert zoals altijd (`AGENTS.md`); Java in de kern zit in de APK, dus dan is er een nieuwe APK nodig.

## Licentie
GPL-3.0-or-later, zoals Tools (keuze van Rene, 19-12-2026; later bekijken of een ruimere licentie beter past).

## In een andere app (kopie met controle)
Zie ook `ROUTEKAART.md` (wat er nog in moet), `OVERSTAPPEN.md` (stappen voor een app) en `BIJDRAGEN.md` (de kern aanpassen).
Keuze van Rene (20-12-2026): de kern blijft in Tools; een andere app krijgt een kopie.
- Maken (vanuit Tools): `python3 kern/hulp/kopie.py maak <map van de app>` zet `kern/` in de app met `KOPIE.json`
  (versie, commit van Tools, SHA-256 per bestand).
- Controleren (in de app, ook in zijn CI): `python3 kern/hulp/kopie.py controleer kern` faalt als er iets in de kopie
  veranderd, weg of bij is. Met `--bron <kern van Tools>` ook of hij gelijk is aan die kern.
- Wijzig de kopie nooit in de app zelf: verander de kern in Tools (versie omhoog), publiceer, en maak een nieuwe kopie.
- De app geeft bij het starten `Updater.app(new Updater.AppGegevens(…, merk, …))`, `Kern.logboek`, `Kern.draden` en
  `Kern.omgeving`, en ondertekent zijn updatelijst zoals `build.sh` van Tools (met zijn eigen sleutel en merk).
