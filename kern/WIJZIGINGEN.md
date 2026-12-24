# Wijzigingen van de kern

## 2.10.0 (24-12-2026)
- Eén lijst met AI-modellen voor alle apps (keuze van Rene, 24-12-2026: niet dubbel bijhouden): `ai-modellen.json` (repository,
  vaste commit, bestand, grootte, SHA-256 en welk model een ouder vervangt) en `hulp/ai_modellen.py` (klopt de lijst, en
  wekelijks: is er iets nieuwers op Hugging Face; kwam uit `onderhoud-controle.py` van Tools). Naam, uitleg, id en geheugen
  blijven van de app. Alleen toevoegingen: het contract blijft.

## 2.9.1 (24-12-2026)
- `LijstPagina.grootte` onthoudt de uitkomst zolang de bewaarde interface-instellingen niet veranderen: die (tot honderden
  kB JSON) werden bij elke weergave van een lijst in Java opnieuw ontleed. Gedrag gelijk.

## 2.9.0 (23-12-2026)
- Downloads gaan verder waar ze gebleven waren (keuze van Rene: één gedeelde downloader voor updates en AI-modellen).
  Nieuw: `Download.haal(url, deel, grootte, max, stap, stop)` (Range, een paar keer opnieuw bij een haperende verbinding,
  grenzen, doorverwijzingen alleen naar https) en `Download.sha256`; het kwam uit Tools. `Updater` gebruikt hem: een
  onderbroken download van de nieuwe app blijft staan en gaat de volgende keer verder. Het halve bestand heet naar het
  controlegetal uit de ondertekende lijst en de bron, en het controlegetal van het hele bestand beslist. Vanzelf
  downloaden stopt als het netwerk onderweg niet meer mag, en mag het na een weggevallen verbinding bij een
  volgende controle al na 20 minuten weer proberen. De interface kent de stap `wacht` (even geen verbinding). Weg: `UpdateDownload` en `Updater.download`, die alleen
  de `Updater` zelf gebruikte; het contract met de app (`LEESMIJ.md`) blijft gelijk.

## 2.8.0 (23-12-2026)
- `WeergaveBewaking.zet(web, a, plek)`: de regel over een vastgelopen weergave noemt nu ook het scherm (`plek.nu()`, een vaste
  naam uit de app) en of de pagina op de brug wachtte, met de plek in de eigen code. `zet(web, a)` blijft werken. Alleen
  toevoegingen: het contract blijft.

## 2.7.0 (21-12-2026)
- Bijwerken en Wat is er nieuw in de kern (wens van Rene: de eerste stap van de apps naar de kern). Java
  `Bijwerken`: controleren (`controleer`), vanzelf kijken bij openen (`kijkVanzelf`, keuze `kijken` altijd/wifi/met de hand
  in `Updater.KEUZE`), vanzelf downloaden (`vanzelf`, `vanzelfHier`) en installeren (`installeer`), elk op een eigen draad;
  de app geeft `Bijwerken.melder(…)` (de uitkomst als JSON naar `onUpdateStatus`) en eventueel `rechtVragen(…)`.
  Interface `script/bijwerken.js`: de updatebalk (`onUpdateStatus`, `checkUpdates`, `installUpdate`, stappen, teksten,
  waakhond) en `kernNieuw(lijst, gezien, max)` (Wat is er nieuw, beide lijstvormen). Tekenen doet de app via `kernApp`:
  `versie`, `updBalk`, `updControle`, `updInterface`. Tools gebruikt het zelf (`UpdateController` is weg). Alleen
  toevoegingen: het contract blijft.

## 2.6.0 (21-12-2026)
- Thema aan de kant van Java: `ThemaKeuze` (wat `thema.js` met `Android.themeSet` doorgeeft gecontroleerd bewaren, en
  daaruit donker of licht, ook vóórdat de interface draait) en `Nachtstand` (het opstartscherm van Android, Android 12+,
  in de kleur van het thema van de app, ook bij een automatische wissel; de app geeft de ontvanger van de wekker). Kwamen
  uit Tools; de kleuren blijven in de app. Alleen toevoegingen; Tools gebruikt ze en werkt hetzelfde.

## 2.5.0 (21-12-2026)
- Weergave, de WebView: `Weergave` (de veilige instellingen voor de eigen interface, `eigenPagina`, en `gestopt` voor
  onRenderProcessGone), `WeergaveBewaking` (vastgelopen weergave, Android 10+) en `BeeldControle` (leeg scherm herkennen,
  Android 8+) komen uit Tools naar de kern. Alleen toevoegingen; Tools gebruikt ze en werkt hetzelfde.

## 2.4.0 (21-12-2026)
- Geen vaste naam "Tools" meer in de Java van de kern (gevonden bij de overstap van een andere app): `Kern.naam(String)`
  (de app geeft haar naam als ze geen `Kern.Omgeving` heeft; anders die van de omgeving, anders "App") voor het
  slotscherm en het logcat-label van `Opstart` (`Opstart.tag()`: naam + "Start", bij Tools nog steeds `ToolsStart`;
  `Opstart.TAG` blijft, verouderd). De wakelock van `Doorwerken` heet naar het pakket, `Lock.CHALLENGE` en de opmerking
  in de opslag van `WebUpdateStore` zijn neutraal. `org.json` voor de JVM-tests staat nu in `kern/tests/jvm`, zodat een
  andere app het niet uit Tools hoeft te kopiëren. Alleen toevoegingen: het contract blijft.

## 2.3.0 (21-12-2026)
- Weergave: de kern levert de werking, de app de look (wens van Rene: "de techniek eronder delen, elke app zijn eigen
  look en feel"). Nieuw: `rollen.css` (de kleurrollen en twee vormrollen met standaardwaarden, licht en donker, en
  Zwart via `html.th-zwart`), `werking.css` (de opmaak van wat de kern levert: de vaste vensters, knoppen, tabbladen,
  pagina's, schakelaars, wachten, zoomen en de interface-patronen; alleen kleuren uit de rollen) en `vooraf.html` (het
  thema vóór de eerste weergave, `thCss`; stond nog in de app). `ontwerp.css` is weg uit de kern: dat was de look van
  Tools en staat nu in Tools zelf. Een app met de kern ziet er dus niet meer uit als Tools en hoeft niets op te
  heffen; ze zet haar eigen rollen en look in haar eigen opmaak na het blok. `tests/kern/controle.py` bewaakt dat de
  opmaak van de kern alleen rollen gebruikt en geen schermen van een app kent. Tools ziet er precies hetzelfde uit.

## 2.2.0 (20-12-2026)
- `Embedden` en `EmbedAanbieder`: teksten omzetten naar getallen met één model voor al je apps. Eén app heeft het
  model en biedt het aan (`Embedden.aanbieden`, `Embedden.toestaan` met pakket en SHA-256 van het certificaat); andere
  apps vragen het met `Embedden.vraag`. Alleen toegelaten apps, alles op de telefoon. Tools biedt zijn zoekmodel aan.

## 2.1.0 (20-12-2026)
- Nieuwe onderdelen (alleen toevoegingen, het contract blijft): `Voorlezen` en `Zinnen` (de stem van de telefoon, zin
  voor zin), `Scherm` (scherm aan, balkkleur, delen, trillen), `Snelkoppeling`, `Doorgeven` (melden via een eigen
  doorgeefadres), `WachtzinKluis` (bestand met een wachtwoordzin) en in `Updater` stil installeren als keuze per app
  (standaard uit). Tools gebruikt nu `Voorlezen`, `Zinnen`, `Scherm` en `Snelkoppeling`.

## 2.0.0 (20-12-2026)
- De stabiele versie (keuze van Rene: met wat de eerste app nodig heeft die overstapt). Vanaf nu is het contract (`AppGegevens`,
  `Kern.Omgeving`, de haken in de interface, `hulp/`) vast binnen 2.x: een app die overstapt blijft werken zonder
  aanpassing. Breken kan alleen met 3.0.0. Ten opzichte van 1.8.0 verandert er in de code niets.
- Een andere app kan nu overstappen (`OVERSTAPPEN.md`); wat nog alleen een latere app nodig heeft (interface als
  zip, voorlezen, stil installeren, de kluis) komt bij hun overstap als uitbreiding (`ROUTEKAART.md`).

## 1.8.0 (20-12-2026)
- De vaste vensters (melding, voortgang, ongedaan maken, menu, slotscherm, vraag) voor andere apps:
  `hulp/vensters.html` en `hulp/web.py --vensters --naam <app>`; gelijk aan die in Tools (bewaakt).

## 1.7.0 (20-12-2026)
- Hulpjes voor andere apps: `hulp/updatelijst.py` maakt de ondertekende `update.json` (Tools gebruikt hem nu zelf in
  `build.sh`; de uitvoer is byte voor byte gelijk aan wat `build.sh` eerder maakte) en `hulp/web.py` geeft de
  kern-interface als één blok, in de volgorde van `web/volgorde.txt` (gelijk aan die van Tools, bewaakt).

## 1.6.0 (20-12-2026)
- Meeneembaar voor een andere app: `Updater.AppGegevens` heeft een `merk` (Tools: `renes-tools`). De
  handtekening van de updatelijst begint met `<merk>-web2`, de interface en het startscherm moeten `<MERK>-UI` en
  `<MERK>-START` bevatten, en de map van `updateBase` op de tak main volgt de nieuwste commit (andere adressen: zoals ze
  zijn, zonder vastzetten op een commit). Het contract verandert (`AppGegevens` heeft een parameter erbij); tot 2.0.0
  gebruikt alleen Tools de kern, dus dat mag binnen 1.x. `Logboek.schoon` haalt elk eigen adres `https://app.<merk>.local/` weg. Nieuw: `hulp/kopie.py` (een kopie in een
  andere app maken en controleren, met `KOPIE.json`).

## 1.5.0 (20-12-2026)
- `Logboek` (het foutlogboek naar de privé repository), `Statistiek` (de repository, de sleutel en het versturen),
  `Diagnose`, `Melding`, `MeldingIssue` en `FoutInstellingen` naar de kern. Nieuw in het contract: `Kern.omgeving(…)`
  met `Kern.Omgeving` (naam, package, Play-regels, het logboek lezen, accu, de JobService, de sleutel van de installatie
  en wat tools en schermen aan een melding meegeven; Tools: `KernOmgeving`). Zonder omgeving gaat er niets naar buiten.
  De versie in rapporten komt uit `Updater.app()`.

## 1.4.0 (20-12-2026)
- `Lock` (het app-slot: schermvergrendeling, vingerafdruk of eigen app-code) naar de kern, ongewijzigd. Het bewaart zijn
  instellingen in het instellingenbestand `lock` van de app; de app toont zelf het slotscherm en vertaalt de meldingen.

## 1.3.0 (20-12-2026)
- `Updater` (de app en de interface bijwerken, met de controle van de handtekening) en `WebStart` (een interface die niet
  start wordt afgekeurd) naar de kern. Nieuw in het contract: `Updater.app(new Updater.AppGegevens(…))` met versiecode,
  versienaam, niveau, repository, updatemap, naam van de APK, het installatiescherm met zijn actie en het token (Tools:
  `App.updateGegevens()`, in `App.onCreate` vóór alles). Zonder gegevens werkt de app zichzelf niet bij (een fout).

## 1.2.0 (20-12-2026)
- `Doorwerken` (werk loopt door met het scherm uit) en `Voortgang` (de balk bij bestanden toevoegen) naar de kern.
  Nieuw in het contract: `Kern.draden(…)` en `Kern.veilig(r)` (Tools: `App.veilig`), `Doorwerken.init(c, dienst, klaar)`
  (de voorgronddienst van de app en wat ze doet als alles klaar is; Tools: `DoorwerkDienst`) en `Voortgang.van(uit, …)`
  met `Voortgang.Uit` (Tools: `MainActivity` stuurt het als `onVoortgang` naar de interface).

## 1.1.0 (19-12-2026)
- `Taal` (vertalen in Java) naar de kern. Nieuw in het contract: `Kern.logboek(…)` (de app geeft haar logboek;
  Tools: `App.log`) en `Taal.kanalen` (de meldingskanalen van de app, Tools: `NotifCenter.KINDS`). Het woordenboek staat
  in de assets van de app op `Taal.ASSET` (`taal/en.json`).

## 1.0.0 (19-12-2026)
- Eerste versie, uit Tools gehaald: Java `Regio`, `LijstPagina`, `JsonFileStore`, `WebUpdateStore`, `UpdateDownload`,
  `ZoekWoorden`, `Opstart`, `Kern`; interface `basis`, `iconen`, `dialogen`, `regio`, `landen`, `taal`, `thema`,
  `patronen`, `beeldzoom` met `ontwerp.css` en `iconen.css`; het contract `kernApp`, `kernHaak`/`kernMeld`.
