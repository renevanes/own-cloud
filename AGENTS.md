# Eigen Cloud — afspraken voor agents en mensen

Dit bestand is voor iedereen die hier code wijzigt: Claude, OpenAI Codex, andere agents en mensen. Meerdere werken
**tegelijk** aan deze repository en publiceren elk zelf; de afspraken hieronder zorgen dat dat niet botst.
(Claude leest dit via CLAUDE.md, Codex leest AGENTS.md rechtstreeks.)

## Wat dit is

Eigen Cloud: mail, agenda en foto's in eigen beheer (vervanger van Gmail/Google Agenda/Google Foto's), verspreid over
aanbieders in Europa. Onderdelen: de cloud zelf (`src/`, Node 26 + TypeScript + Fastify, SQLite met replicatie), de
beheerconsole (`src/console` + `web-console/`), de Eigen Cloud Dienst voor aanbieders (`src/broker` + `web-dienst/`),
de gratis-adressendienst (`src/adressen`) en de Android-app (`android/app`, Java zonder externe libraries; de console
in de app is dezelfde TypeScript-code, en de Java-kern `android/core` doet daar de kluis, het internet en het rekenen met sleutels voor)
en het programma op je computer (`computer/`, Go; lees `computer/LEESMIJ.md`, het heeft een eigen versie en eigen workflow).
Het bestand voor een kastje thuis (`kastje/`) heeft een eigen workflow en eigen uitgave; lees `kastje/LEESMIJ.md`.
Achtergrond: README.md, ROLLEN.md,
BROKER.md, PROVIDERS.md, TRUST.md, CLUSTER.md.

## Zo werk je naast anderen

1. **Begin bij de laatste stand.** `git fetch origin && git rebase origin/main` (of een verse clone). Kijk in
   `git log origin/main` en de open pull requests wat anderen net deden; draai hun werk niet terug.
   Staat je voorstel eenmaal open, haal `main` dan alleen nog binnen als het echt botst (`gh api repos/{owner}/{repo}/pulls/{n} --jq .mergeable_state`
   zegt `dirty`) of als je iets nodig hebt wat er net bij kwam, en liefst één keer, vlak voor het samenvoegen. GitHub test je voorstel al samen
   met de nieuwste `main`. Elke push start zo'n 13 taken en kost bijna een uur machinetijd; op 27-12-2026 was een vijfde van alles alleen main binnenhalen.
2. **Werk klein en afgerond.** Eén onderwerp per publicatie. Groot werk dat niet in één keer af komt: zet het op een
   eigen branch `wip/<onderwerp>` (push mag altijd) en open eventueel een draft pull request, zodat anderen zien waar
   je mee bezig bent. Nooit onaf werk op `main`.
3. **Beschrijf je wijziging, kies géén versienummer.** Pas `VERSION` en `changelog.json` nooit zelf aan. Gebruik
   `scripts/wijziging.sh "wat de gebruiker nu kan of wat beter is"` (één of meer regels). Dat maakt een eigen bestand in
   `wijzigingen/`, dus twee agents botsen er nooit op. Regels zijn voor Rene: Nederlands, gewone taal, geen technische
   termen. Hoort een zin bij een scherm, noem dat scherm erna: `--plek "#instellingen/profiel"`. De zin blijft gewone taal.
   `MAJOR=1` ervoor = hoofdversie.
4. **Publiceren** (als je mag pushen naar `main`): `scripts/publish.sh`. Dat
   - zet je werk bovenop de nieuwste `main` (botst iets echt, dan stopt het zonder iets te veranderen),
   - test (typecheck, `npm test`, Android-check),
   - kiest **dan pas** het volgende versienummer, maakt één commit "Versie X.Y" en pusht,
   - en probeert het vanzelf opnieuw met het volgende nummer als een ander net eerder publiceerde.
   Attributie: `PUBLISH_CO_AUTHOR="Codex <codex@openai.com>"` (of je eigen naam) en eventueel `PUBLISH_TRAILERS`.
   Proefdraaien zonder pushen: `DRY_RUN=1 scripts/publish.sh`.
5. **Of via een pull request** (geen pushrechten, of je wilt review): branch + `scripts/wijziging.sh` + pull request.
   Na samenvoegen kent de CI zelf het versienummer toe (job "versie") en bouwt en publiceert hij de nieuwe versie.
6. **Na publiceren** bouwt GitHub Actions de APK en de server-images en zet release `vX.Y` (met `Eigen-Cloud-vX.Y.apk`).
   Telefoons en servers werken zichzelf bij. Eén pijplijn tegelijk (`concurrency: release-publication`); snel
   achter elkaar publiceren kan, de laatste versie bevat altijd alles.
   Voeg samen zodra je controles groen zijn; wacht niet op anderen of op een lopende uitgave. Wat er tijdens een uitgave
   bij komt, gaat samen in één volgende versie.
   Clouds van klanten krijgen een versie pas na een week. Los je een ernstige fout op die al uit is, zet de foute versies dan in
   `rustig.json` (BROKER.md, "Rustige updates"). Zit er een lek of ernstige fout
   in een versie die al uit is, zet dan de laatste foute versie bij `dringendTot`: wie die of een oudere draait werkt meteen bij, ook buiten zijn
   eigen tijden (`src/cluster/bijwerktijd.ts`).
7. **Wat er draait.** Bij een voorstel: de Node-tests altijd, en de browser (`webapp.yml`), de app (`android.yml`) en het
   nagebootste toestel (`toestel.yml`) als je wijziging ze kan raken. Een uitgave (`ci.yml`) doet Node, browser
   en Java-kern ook, en slaat alleen over wat bij het voorstel al met precies dezelfde code slaagde (`scripts/getest.sh`). GitHub doet hooguit 20 taken tegelijk voor iedereen samen en één voorstel vraagt er al zo'n 13: push pas
   als je klaar bent en lokaal test, niet voor elk tussenstapje, en maak een nieuwe proef in `.github/workflows` met een eigen `paths`. Een nieuw onderdeel in `test/toestel/telefoon.ts` hoort bij één van de drie delen (`voor(…)`).
   **Houd een voorstel concept (draft) zolang je er nog aan werkt**: dan draaien de browser en het nagebootste toestel nog niet, en de rest wel. Klaar en lokaal goed? Zet het
   op klaar (`gh pr ready {n}`, of `gh api -X POST repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review` als dat niet mag); dan draait alles, en pas dan laat GitHub je
   samenvoegen. Moet er daarna nog veel aan gebeuren, zet het dan terug op concept (keuze van Rene, 27-12-2026).

Wat je niet doet: force-pushen naar `main`, tags of releases met de hand maken of verwijderen, andermans branches
verwijderen, `VERSION`/`changelog.json` met de hand wijzigen, ondertekensleutels of secrets in de repository zetten.

## Zo botsen wijzigingen niet

Lijsten waar iedereen iets aan toevoegt, ontstaan uit de bestanden zelf. Werk er niet omheen:

- **De openbare site** (`site/`, uitleg in `site/LEESMIJ.md`): beschrijft Eigen Cloud zoals het is als alles er staat (keuze van Rene,
  26-12-2026), in de tegenwoordige tijd en zonder kanttekeningen. Alleen bij de knop voor een pakket staat dat bestellen nog niet open is.
- **Hulp online**: elk scherm heeft een pagina op de openbare site, gemaakt uit de teksten van de app zelf (`scripts/hulp.ts`). Schrijf uitleg dus één keer, in `src/wegwijzer/hulp.ts`; een nieuwe app of een
  nieuw scherm komt er vanzelf bij. Verandert een scherm dat in een filmpje zit (`scripts/films/film/`), maak dat filmpje dan opnieuw: `npm run films -- <naam>`.
- **Onderdeel van de webapp**: één bestand in `web/features/` met onderaan `export const onderdeel = { maak, instellingen }`
  (uitleg in `web/features/index.js`). Het staat dan vanzelf in de app als `features.<bestandsnaam>`; `index.js` hoeft niet mee.
- **Vanzelf verversen**: laat een scherm gegevens uit een tabel zien, zet die tabel dan in `src/stand.ts` en het scherm in
  `web/features/verversen.js` (met een functie `ververs` in je onderdeel). Maak geen eigen timer: over de open lijn (`src/lijn`) hoort de app meteen dat er iets veranderde. Loopt er iets op de achtergrond (mail ophalen,
  een back-up), meld je scherm of venster dan aan met `houdBij` (uitleg in `verversen.js`): dan loopt de stand vanzelf mee en komt de
  verversknop erbij. Sla de tussenstand op de server ook tijdens het werk op, niet pas aan het eind.
- **Zoeken in instellingen**: elke kop, keuze en knop op een scherm staat vanzelf in de zoekbalk en bij de assistent (`src/wegwijzer` leest de
  schermen). Iets zonder eigen instelling ("hoe doe ik dat?") of een ander woord ervoor zet je in `src/wegwijzer/hulp.ts`.
- **Een zoekveld** let nooit op accenten of hoofdletters ("ideeen" vindt "Ideeën"): op de server `instr(plat(concat_ws(' ', kolom, kolom)), ?)` met `plat(…)` uit `src/plat.ts`, in de webapp `plat` uit
  `web/shared/plat.js`. Dus geen `LIKE` en geen `toLowerCase().includes`. Zet je scherm erbij in `test/zoeken-accenten.test.ts` of `test/browser/zoeken-accenten.spec.ts`.
- **Offline (`web/sw.js`)**: de lijst met bestanden en de naam van de verzameling maakt de server uit de inhoud
  (`src/webschil.ts`). Alles in `web/schermen`, `web/features`, `web/shared` en `web/fonts` hoort er vanzelf bij. Niets ophogen of bijhouden.
  Op een toestel is dat één `app.js` en twee bestanden met opmaak: de server plakt ze aan elkaar (`src/webbundel.ts`), jij schrijft gewoon losse bestanden. Een browserproef die in de
  pagina iets inlaadt met een eigen stand (`vak`, `lade`) neemt `/bundel/shared/…`: dat is dezelfde als die van de app. Staat er in een foutmelding `/app.js:12:345`, dan zegt `scripts/plek.ts` waar dat is.
  Wat alvast klaargezet wordt om zonder verbinding te openen staat per onderdeel in `web/sw-voorraad.js`.
  Moet een nieuw onderdeel ook zonder verbinding te vinden zijn, geef het dan een regel in `ZOEK` (`web/sw-zoeken.js`), naast de zoekbron op de
  server. Kan er iets nieuws in een lijst of agenda staan die iemand zonder verbinding maakt, dan hoort het in `WIJST` (`web/sw-wachtrij.js`).
- **Iets bewaren op het toestel** gaat altijd op slot: een pagina gebruikt `vak(naam)` (`web/shared/vak.js`), iets kleins `lade.js` ernaast, de service worker `kast(c)` en `table` (`web/sw-slot.js`), de
  Android-app `Prefs.setDicht`. Dus nooit rechtstreeks `caches.open` of `localStorage` voor iets uit je cloud.
- **Nieuwe tabel**: een eigen bestand in `src/migraties/` met het tijdstip als nummer (zie LEESMIJ.md daar). De lijst in
  `src/migrations.ts` groeit niet meer.
- **Een nieuwe mogelijkheid melden aan de andere servers**: `FEATURES.push("onderdeel-v1")` in het bestand van je onderdeel (voorbeeld `src/appbackups/routes.ts`). De lijst in
  `src/cluster/updates.ts` groeit niet meer.
- **Vertalingen** zet je erbij met `npm run taal -- bij`, nooit zelf onderaan het bestand: het script kiest per tekst een eigen plek, zodat twee voorstellen elkaar niet raken.
- **De webapp**: `web/app.js` is alleen het begin. Elk scherm staat in een eigen bestand in `web/schermen/` (mail, agenda, foto's …), een los onderdeel in
  `web/features/`. Knoppen die er meteen zijn koppel je in de functie `start…` onderaan het bestand, niet los ernaast: bij het laden bestaat de rest nog niet.
- **`src/server.ts`, `web/style.css`**: zet nieuwe code in een eigen bestand en houd de aansluiting op één
  regel, naast iets wat erbij hoort en niet onderaan de lijst. Herschik geen regels van anderen.
- **Een kopje of keuze** krijgt vanzelf een icoon naast de tekst: zet de tekst bij het icoon dat past in `web/shared/keuzeiconen.js`, of kies het zelf met `data-teken="naam"` op het kopje, het label of de
  rij (`<li>`). `test/keuzeiconen.test.ts` en `kaders*.spec.ts` zeggen het als er een mist. Een nieuw icoon haal je met `scripts/iconen.sh`. Knoppen hebben hun eigen lijst (`knopiconen.js`).
- **Kleuren, hoeken en letters** komen altijd uit de tokens (`web/shared/tokens.css`: `var(--accent)`, `var(--panel)`, `var(--radius)`, en voor een knop of kaart met een eigen maat
  `var(--hoek-knop, 10px)` of `var(--hoek-vak, 16px)`), nooit een vaste kleur: iedereen kiest zelf een thema. Tekst in de kleur van een vlak (licht op donker) is `var(--vol-bg)` of `var(--vol-panel)`: bij de skin Glas is `--bg` doorzichtig. Een thema erbij: een regel in `web/shared/stijl.js`, met zijn naam in `web/features/thema.js` en
  `src/thema.ts`. Een stijl (in de code `skin`: de vorm van vlakken, knoppen en balken) is een los pakket in `stijlen/`
  zonder code, met een eigen versie, en komt zonder nieuwe versie van de cloud bij mensen (`stijlen/LEESMIJ.md`): een voorstel met alleen `stijlen/` krijgt geen `wijzigingen/`. Een paar zitten in de app zelf (`web/shared/skins.css`). Een stijl kan ook de indeling van een scherm bepalen (`opbouw` in `stijl.json`): een nieuw stuk daarvoor is één bestand in `web/stukken/` (stijlen/LEESMIJ.md, "Opbouw"). Geef een nieuwe soort kaart of knop een plek in de lijst bovenaan `skins.css`, dan klopt hij in elke stijl. Veranderde Vandaag, Mail of Agenda zichtbaar, maak dan de plaatjes opnieuw (`node scripts/stijlbeelden.mjs`) en zet `versie` van die stijlen hoger.
  `test/thema.test.ts` en `test/browser/skins.spec.ts` meten of alles leesbaar blijft.
- **Een voorbeeld in een invoerveld** begint met "Bijvoorbeeld " of in een smal veld "Bijv. ": het staat dan vanzelf schuin en lijkt niet op iets dat al is ingevuld
  (`test/voorbeeldtekst.test.ts`). `kaders.ts` meet of het in het veld past.
- **Links de app, rechts je cloud** (keuze van Rene, 29-12-2026): rechtsboven staan op elk scherm en in elke stijl dezelfde vier knoppen op dezelfde plek: zoeken, assistent, meldingen en instellingen. Het
  tandwiel is altijd de hele cloud. Wat bij één app hoort (zijn instellingen, verversen, uitleg) zit in het menu achter zijn naam linksboven (`web/features/appmenu.js`). Zet dus nergens een eigen tandwiel, bel
  of vraagteken neer, en laat een stijl alleen kleur en letter van die kop veranderen. `test/browser/vasteplek.spec.ts` meet dit in elke stijl.
- **Cloud of telefoon**: een onderdeel laat altijd zien wat in je cloud staat; zet er nooit een keuze tussen cloud en telefoon boven. Wat op de telefoon zelf staat zit bij de
  instellingen van die app, onder "Op je telefoon" (`web/shared/menu.js`), en hoort in het blok van dat onderdeel in `web/schermen/telefoon.js`. Komt het nog niet vanzelf in de cloud, dan zegt
  `web/features/vantelefoon.js` dat met één regel. In teksten: "in je cloud", "op deze telefoon" (alleen in de app) en "op dit apparaat" (overal). `test/cloudoftelefoon.test.ts` bewaakt dit.
- **Het adres van de cloud** op een scherm of in een link: `cloudAdres()` (`web/shared/cloudadres.js`), niet `location.origin`. Bij een kastje thuis (`kastje/LEESMIJ.md`) werkt wat er in de app als adres staat nergens anders.
- **Schermen die samenhangen**: verandert een keuze op jouw scherm iets op een ander scherm, zet dat dan als één regel in `web/shared/verband.js`. Onder allebei de schermen komt het vanzelf bij
  "Hangt samen met", met een link ernaartoe. Volgt jouw scherm op een ander (eerst je mensen, dan een groep), dan is het een regel in `VOLGT`. Hoe het daar nu staat ("Goede balans", "3 servers") is een regel in `nuVan` (`src/verband.ts`). Schrijf dus geen losse "zie ook" in een scherm.
- **Een server, schijf, adres of opslag noemen**: maak er een link van met `onderdeelLink(…)` (`web/shared/onderdeellink.js`; het nummer van de server of de naam van de opslag is genoeg). Daar staat alles
  erover. Alleen voor de eigenaar. Een nieuw gegeven of een andere aanbieder: PROVIDERS.md, "Alle onderdelen".
- **Een weergave kiezen** die je vaak wisselt (dag of week, lijst of tegels): `maakWeergavekiezer` (`web/shared/weergavekiezer.js`, voorbeeld `web/features/agendakiezer.js`).
  Vaste keuzes (`web/shared/gedrag.js`) staan meteen bij de instellingen van die app: een regel met `binnen` in `web/shared/menu.js`. Neem dat ook
  voor een scherm met één knop of een paar keuzes, in plaats van een eigen scherm.
- **Niets buiten zijn kader**: `test/browser/kaders*.spec.ts` meet elk scherm op een smalle telefoon, ook met lange namen en in het Engels. Een nieuw
  scherm doet vanzelf mee; de knop naar een nieuw venster zet je in `VENSTERS` in `kaders.spec.ts`. Herstellen kan vaak in `web/shared/kaders.css`.
- **Ook zonder muis en met een schermlezer**: dezelfde proef kijkt met `test/helpers/voorlezen.ts` of elk venster, veld en elke knop een naam heeft, groot genoeg is en niet alleen met de muis werkt. Een venster heet vanzelf naar
  zijn kopje. Een lijst of raster van iets anders dan knoppen krijgt pijltjes en Enter met `metToetsen` (`web/shared/lijsttoetsen.js`), een foutmelding `role="alert"`, en wat gekozen is `aria-current` of `aria-pressed`. Een sneltoets erbij is
  één regel in `web/features/sneltoetsen.js`.
- **Geen lange schermen**: `test/browser/schermlengte.spec.ts` meet elk scherm op de telefoon (hooguit 1,3 scherm). Te lang? Kopjes worden uitklapblokken met `foldSections`
  (`web/features/fold.js`), een lange lijst gaat per blad. Meet met `schermen()` uit `test/helpers/hoogte.ts`: de app schuift in `main`, niet in de pagina.
  Reken met `schermHoogte()` uit `web/shared/schermhoogte.js`, niet met `innerHeight`: dat wordt korter zodra het toetsenbord opent, en dan slaat de volgende bladzijde regels over.
- **Geen vaste indeling**: een cloud heeft één of zes servers, met of zonder scheidsrechter, en één of vijf opslagplaatsen, en dat verandert onderweg. Neem dus nooit
  aan dat er een reserve of een tweede opslag is, pak nooit "de eerste andere server" (`opvolger`) of "de eerste opslag" (`opVolgorde`), en laat een taak niet op één
  server of opslag wachten. Een zin over uitval komt uit `web/shared/serverindeling.js`. Een nieuw soort taak zet je in `test/indelingen.test.ts` (CLUSTER.md, "Elke indeling").
- **Geen nieuwe kringen**: haal niets uit een bestand dat jouw bestand zelf ook nodig heeft; zet dat stukje in een eigen klein bestand (zoals `src/adres.ts`).
  `test/kringen.test.ts` bewaakt dit, `node scripts/kringen.mjs <bestand>` laat zien waar het zit.
- **Tests**: een eigen bestand per onderdeel. Er draaien er vier tegelijk, dus gebruik een eigen tijdelijke map en `freePort()`
  uit `test/helpers/cluster.ts` of poort 0, nooit een vaste poort. Duurt een bestand langer dan 30 seconden, zet het dan in `LANG`
  (`scripts/testen.mjs`). Een datum in een proef moet elke dag van het jaar kloppen: reken vanaf vandaag in Nederlandse tijd, of neem een dag in het volgende jaar als hij nog moet komen.
  In de browser draaien er twee tegelijk met elk een eigen server: gebruik `ADRES` uit `test/browser/adres.ts`.
  Ga na het sluiten van een venster pas naar een ander scherm of ververs pas na `vensterDicht(page)` (`test/helpers/vensterdicht.ts`), en haal de verbinding pas weg na `klaargezet(page)`
  (`test/browser/toestel.ts`); anders gaat het op een drukke machine soms mis en komt er geen uitgave. Wissel de taal niet op een pagina die je daarna nog
  ververst: neem `inTaal(page, "en")` (ook `toestel.ts`). Naar een scherm en wachten tot het er staat doe je met `naarRust`, niet met een vaste tijd. Een antwoord van de cloud nabootsen of ophouden doe je met
  `page.context().route(…)`: `page.route` ziet niets meer zodra de service worker de pagina overneemt, en dat is de ene keer eerder dan de andere.

## Basisframework (kern/ uit René Tools)

`kern/` is het gedeelde basisframework van Rene's apps (Java `nl.rene.kern`, interface-scripts, hulpscripts). Het komt
als **gecontroleerde kopie** uit `renevanes/renes-tools` (versie en commit in `kern/KOPIE.json`); lees `kern/LEESMIJ.md`
en `kern/OVERSTAPPEN.md`.

- **Wijzig niets in `kern/`.** `android/kern-test.sh` (ook in de CI) faalt dan. Iets in de kern nodig of fout? Pas het
  aan in René Tools volgens `kern/BIJDRAGEN.md` (alleen als Rene dat vraagt) en haal daarna een nieuwe kopie:
  `git clone --depth=1 https://github.com/renevanes/renes-tools /tmp/tools && python3 /tmp/tools/kern/hulp/kopie.py maak .`
  Lees bij een nieuwe kopie `kern/WIJZIGINGEN.md` vanaf de oude versie.
- De app bouwt `kern/java` mee (`android/app/build.gradle`, `android/compile-check.sh`); het contract vult
  `android/app/.../App.java` in. Stand (24-12-2026, kern 2.10.0): logboek, draden en `Download` (de nieuwe app ophalen
  en na een onderbreking verdergaan, via `AppDownload.java`). Bijwerken loopt nog via de eigen
  `Updater` (GitHub, ghcr.io, eigen cloud); de kern-updater, `WachtzinKluis` en de interface-scripts van de kern worden
  nog niet gebruikt. Waarom niet, en wat daarvoor eerst in de kern moet: het verslag van 21-12-2026
  (kern-updater zonder reservebron, `WachtzinKluis` gebruikt `org.json` dat `android/core` niet heeft, kern-interface
  is gebouwd voor de opmaak van Tools).
- Foutlogboek: `Foutlogboek.java` en `FoutTekst.java` gebruiken van de kern alleen het zuivere deel van `Logboek` (opmaak,
  opschonen, wat is nieuw). Versturen gaat naar de eigen cloud (`src/fouten.ts`), niet via de kern naar GitHub. Tests die de
  kern en Android-klassen nodig hebben staan in `android/app/src/jvmtest` en draaien mee in `android/kern-test.sh`.
- `android/core` (Http, Json, de kluis van de console) blijft van Eigen Cloud zelf.

## Kwaliteitsregels

- **Teksten** voor gebruikers: Nederlands, gewone taal, zinnen met een hoofdletter alleen aan het begin.
- **Talen**: de webapp, de console, de app (ook Java), de Dienst en de berichten van de server zijn er in het Nederlands en Engels. Schrijf gewoon Nederlands in de code, draai `npm run taal -- bij` en vul
  de lege vertalingen in `taal/en/…` in; anders faalt `test/taal.test.ts`. Zinnen niet uit halve woorden opbouwen. Uitleg:
  `taal/LEESMIJ.md`.
- **Console = app.** Alles in `src/console/routes` draait op de computer én in de app (gebundeld door `scripts/telefoonkern.mjs`, uitgevoerd door `JsKern.java` in een
  webweergave zonder eigen internet): je schrijft het één keer. Gebruik daarin alleen wat `src/console/telefoon/` van Node nabootst; geen bestanden of processen.
  Alleen de kluis is op beide plekken anders: `src/console/vault.ts` met `server.ts` op de computer, `Vault.java` met `ConsoleApi.java` in de app. Testen: `test/helpers/telefoonkern.ts`.
  De schermen staan in `web-console/` (elk scherm een eigen bestand; `stand.js` houdt bij wat de console weet).
- **Zwaar werk** (veel geheugen, processor of schijf, of een hulpprogramma) loopt altijd via `src/druk.ts` en `src/hulp.ts`, zodat het de cloud niet kan laten
  omvallen (CLUSTER.md, "Storingen").
- **Grote clouds.** Eén trage vraag houdt iedereen op. Nieuw scherm of vaste ronde: `npx tsx scripts/proef-schermen.ts` opent alles met 60.000 mails en
  noemt wat te lang duurt. Hoe snel het op een telefoon voelt (openen, tikken, bladeren): `npx tsx scripts/proef-browser.ts`. Lange lijsten in stukjes (`langs` in `src/davLijst.ts`), nooit een vraag per rij. Ook een vraag die uit een index leest duurt tellen als de schijf het druk heeft: tel dus nooit een hele map om er een paar te vinden, maar maak een index met alleen die paar (`messages_ongelezen`).
  Leest een vraag meer dan een index of een kleine tabel (zoeken in tekst, tellen over mail, alles van een klant), dan gaat hij via `ernaast(…)` (`src/leesdraad.ts`): dan loopt de cloud door, ook met een koude schijf. `test/hoofddraad.test.ts` opent elk scherm en faalt als er één te veel leest.
- **De Dienst met honderden klanten**: vraag niets per klant aan een aanbieder in een vaste ronde, en laat vast werk los lopen (`losseRonden`). Mail van de Dienst zelf gaat via `src/broker/post.ts`. Nameten: `scripts/proef-klanten.ts`
  (BROKER.md, "Grenzen bij aanbieders").
- **Storingen klein houden.** Een bestand door een bewerking heen: `door(a, b)` (`src/stroom.ts`), nooit `a.pipe(b)`. Een bestand van honderden MB's schrijven: `inBeurten(file)` in de `pipeline`, en weghalen met `rustigWeg` (`src/schijfbeurten.ts`). Een vraag aan iets van buiten heeft altijd een
  tijdslimiet: `signal: grens()` (`src/grens.ts`). `request`, `fetch` en `maakAgent` van undici komen uit `src/verkeer.ts`, nooit rechtstreeks. Werk dat een herstart niet mag afbreken: `rondAf` (`src/afronden.ts`).
- **Bewaartijden en grenzen** zijn een keuze bij Regels (`src/bewaren.ts`), met wat het was als standaard. Geen nieuwe vaste getallen voor hoelang iets blijft.
- **Meldingen** lopen altijd via `src/meldingen`: meld een nieuwe soort aan met `registreerSoort({ id: "onderdeel.wat", … })`
  (`soorten.ts`) en roep daarna `meld(userId, "onderdeel.wat", { titel, tekst, link, sleutel })` aan. Instelscherm, lijst,
  telefoon, computer, stille uren en pauze werken dan vanzelf. Stuur zelf geen push en geen mail om iets te melden. Gaat de melding over één ding
  (een mail, een factuur), zet er dan `direct: true` bij: een tik opent dat. Anders opent een tik een venster met uitleg; geef dan `doen` (hooguit drie
  korte stappen) en `knop`, en `nu` als je kunt nagaan of het nog speelt.
- **Foutmeldingen en "Probleem kopiëren"** (`web/shared/probleem.js`): gaat een vraag aan de cloud mis langs `api()`, dan komt de knop vanzelf naast de zin die je laat zien. Toon dus
  `err.message` zelf (in een `.form-msg` of met `melding()`), niet in een `alert`. Op een scherm dat een storing toont zonder foutmelding: een knop met `data-probleem`. Wat nieuw is en geheim of
  privé kan zijn, haal je eruit in `web/shared/schoon.js`. **Krijg je zo'n rapport geplakt**, begin dan bij "Wat er in de cloud misging": daar staat de fout met de plek in de code
  (`src/problemen.ts`). Het kenmerk (EC-…) staat ook in het logboek van de server; buiten die cloud is er niets mee op te zoeken.
- **Centraal logboek** (`src/centraallog`): `console.warn` en `console.error` komen er vanzelf in, van elke server. Iets wat de eigenaar moet kunnen lezen schrijf je met
  `noteer(niveau, "taak", zin)` (`vang.ts`), of met `service.event` als het om de servers gaat. Zet er nooit een onderwerp, naam of tekst van iemand in. Wacht iets, zeg dan waarop.
- **Meer mensen in een cloud**: rollen, groepen, gasten, logboek en soort gebruik staan vast in FUNDAMENT.md. Gebruik die, maak geen eigen versie.
- **Compliance** (`src/compliance`, COMPLIANCE.md): bewaart je onderdeel gegevens van mensen, geef het dan een regel in `VERWERKINGEN` (`registers.ts`), anders in `GEEN_VERWERKING`. Schrijf nergens dat
  Eigen Cloud een certificaat heeft of aan een norm "voldoet", en zet open zwakke plekken nooit in deze openbare repository.
- **Rollende updates.** Servers met verschillende versies draaien tegelijk: nieuwe instellingen moeten oude servers
  kunnen negeren, nieuwe tabellen volgen de migratieregels (RELEASE-1.17.md).
- **Papieren voor de Cyber Resilience Act** (`cra/LEESMIJ.md`): een nieuw adres zonder inloggen, een nieuwe poort of toestemming zet je in `cra/ingangen.mjs`, een nieuw soort gevaar in
  `cra/risicos.mjs`, en een lek dat is opgelost én uitgegeven in `cra/lekken.json`. `test/cra.test.ts` zegt het als er iets mist.
- **Aanbieders beoordelen** (`src/cluster/toets`): criteria en feiten staan in gewone lijsten, elk feit met datum en bron; een score volgt uit een vaste regel en vult niemand in. Een criterium of voorval
  erbij: AANBIEDERS-TOETSEN.md.
- **Externe API's** (aanbieders, Mollie, deSEC, …): volg de officiële documentatie en test tegen een nagebootste API
  in `test/helpers/`. Nooit tegen echte accounts in tests.
- **Assistent** (`src/assistent`, `web/features/assistent.js`, `Assistent.java`, `motor/`): alleen eigen modellen, nooit een AI-dienst van
  buiten. Het model leest en schrijft tekst, het voert niets uit. Gesprekken worden niet opgeslagen of gelogd. Lees `motor/LEESMIJ.md`.
  Eén uitzondering (keuze van Rene, 28-12-2026): bij Compliance mag de eigenaar zelf een AI van buiten koppelen (`src/compliance/ai.ts`). Standaard is het eigen model, en hij ziet vooraf precies wat er weggaat.
- **Geheimen** nooit in code, logs of commits.

## Testen

```
npm ci
npm run typecheck && npm test        # Node (npm test -- lang of kort: één van de twee groepen; npm test -- test/x.test.ts: één bestand)
npm run test:browser                 # Playwright (Chromium)
android/core/test.sh                 # Java-kern tegen de echte TypeScript-code (Java 17, moto[server])
android/kern-test.sh                 # basisframework kern/: kopie klopt + eigen tests (haalt android-all van Maven Central)
android/compile-check.sh             # app tegen android.jar; zonder Android SDK wordt hij overgeslagen (CI bouwt echt)
```

## Omgevingsnotities

- Sandboxes zonder Android SDK of met beperkte netwerktoegang: de CI (GitHub Actions) bouwt en lint de app altijd;
  vertrouw daarop voor wat lokaal niet kan, en zeg het in je verslag.
- Handtekening van de app: zolang `android/signing/eigen/` ontbreekt is dat de openbare testsleutel; staat die map er, dan
  tekent de CI met het secret `ANDROID_SLEUTEL`. Haal die map nooit weg: dan weigeren telefoons elke update
  (android/signing/README.md).
