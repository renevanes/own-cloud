# Wijzigingen van de kern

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
