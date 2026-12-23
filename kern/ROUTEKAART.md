# Routekaart van de kern: naar de stabiele versie

Wens van Rene (20-12-2026): eerst de basis compleet, flexibel en efficiënt in Tools ("de 1.0"); pas daarna stappen de
andere apps over. Tot die tijd werkt geen agent in Spelletjes, Eigen Cloud of Schakel aan de kern. Omdat de kern al
1.x-nummers had, heet die stabiele versie **kern 2.0.0**.

## Wat de andere apps hebben (inventaris 20-12-2026)
| Onderdeel | Waar nu | In de kern? | Voor 2.0.0 |
|---|---|---|---|
| Interface en app bijwerken met handtekening | alle vier, elk een eigen Updater | ja (`Updater`, merk instelbaar sinds 1.6.0) | klaar |
| Interface als meerdere bestanden (zip) | Schakel (`web.zip`) | nee, alleen één bestand + startscherm | nee: Schakel bouwt één bestand (Vite met alles erin, bijv. `vite-plugin-singlefile`); zo blijft de handtekening over één bestand gaan |
| Updatelijst ondertekenen | Tools `build.sh`, Spelletjes `release.py`, Schakel en Eigen Cloud eigen workflows | ja (`hulp/updatelijst.py`, 1.7.0) | klaar |
| Kern-scripts en -opmaak in een andere interface zetten | Tools `volgorde.txt` | ja (`hulp/web.py`, 1.7.0) | klaar |
| Vaste vensters (toast, voortgang, ongedaan maken, menu, slot, vraag) | Tools `vensters.html` | ja (`hulp/vensters.html`, `web.py --vensters`, 1.8.0) | klaar; de code van het slotscherm in de interface zit nog in Tools |
| Stil installeren (Android 12+, zonder tik) | Eigen Cloud | ja (`Updater.installeerStil`, 2.1.0; per app aan te zetten, Tools nooit) | klaar |
| Bijwerkstand vanzelf / alleen wifi / met de hand | Spelletjes, Eigen Cloud | ja (vanzelf downloaden, alleen wifi) | klaar |
| Grote downloads met verdergaan na een onderbreking | Tools (AI-modellen) | ja (`Download`, 2.9.0; ook voor de nieuwe app) | klaar |
| Wat is er nieuw | alle vier | deels (`seenVersion`; scherm en knoppen in de app) | klaar voor 2.0.0: de app maakt het scherm zelf (`OVERSTAPPEN.md` stap 7) |
| Melden of feedback geven | Spelletjes (Cloudflare-worker, geen sleutel op de telefoon), Tools (privé repository) | ja: privé repository met een sleutel, en `Doorgeven` (2.1.0) naar een eigen doorgeefadres | klaar |
| Foutlogboek, statistieken, diagnose | Tools | ja | klaar |
| App-slot (schermvergrendeling, vingerafdruk, app-code) | Tools | ja (`Lock`, Java); slotscherm-script en brug in de app | klaar voor 2.0.0: de app maakt die zelf als hij een slot wil |
| Kluis met wachtwoordzin en vingerafdruk | Eigen Cloud (`Vault`, `Biometrics`) | ja (`WachtzinKluis`, 2.1.0, zelfde bestandsformaat; de vingerafdruk via de Keystore blijft in de app) | klaar |
| Voorlezen met de stem van de telefoon, zin voor zin | Schakel (`Speaker`), Tools (`SystemSpeech`) | ja (`Voorlezen`, `Zinnen`, 2.1.0; Tools gebruikt hem) | klaar |
| Taal (Nederlands, Engels) | Tools, Schakel (eigen i18n in TypeScript) | ja (interface en Java) | klaar |
| Regio (datums, getallen, tijdzone) | Tools | ja | klaar |
| Thema licht en donker | alle vier | ja | klaar |
| Snelkoppeling naar een onderdeel op het startscherm | Spelletjes (per spel), Tools (Opdracht geven) | ja (`Snelkoppeling`, 2.1.0; Tools gebruikt hem) | klaar |
| Kleine brugfuncties: scherm aan houden, balkkleur, tekst delen, JSON opslaan/openen | Spelletjes, Tools | ja (`Scherm`, 2.1.0), behalve JSON opslaan/openen (heeft het resultaat van de bestandskiezer van de app nodig) | klaar |
| Doorwerken op de achtergrond, voortgang | Tools | ja | klaar |
| Embedden met lokale AI (één model voor alle apps) | Tools (Slim zoeken) | ja (`Embedden`, 2.2.0: Tools rekent, andere apps vragen het; keuze van Rene, 20-12-2026) | klaar |
| Http/Json-hulpjes, DNS via HTTPS, GitHub-client | Eigen Cloud (`core`) | deels (in `Updater`/`Statistiek`) | nee, alleen Eigen Cloud |
| Kinderprofielen, speeltijd, spellen, lessen, clouddiensten | Spelletjes, Schakel, Eigen Cloud | nee | nee: hoort bij de app |

## Bouwwijze van de andere apps
- Spelletjes: geen Gradle (`tools/build_apk.sh`), één `index.html`: past direct op de kern.
- Schakel: Vite/TypeScript; de kern-interface (gewoon JavaScript) komt als één blok erbij, Java zoals Tools.
- Eigen Cloud: Gradle met een eigen `core`-module; de kern komt erbij als bronmap (`sourceSets`).

## Keuze van Rene (20-12-2026): 2.0.0 met wat Spelletjes nodig heeft
Kern 2.0.0 is af met wat Spelletjes nodig heeft om over te stappen: bijwerken met handtekening en merk, de updatelijst
ondertekenen, het interface-blok, de vaste vensters, taal, regio, thema, app-slot, logboek en doorwerken. Spelletjes houdt
zijn eigen melden (de worker), snelkoppelingen per spel en kleine brugfuncties voorlopig in de app zelf. Wat een andere
app nodig heeft (Schakel: interface als zip en voorlezen; Eigen Cloud: stil installeren en de kluis) komt in de kern als
die app overstapt, volgens `BIJDRAGEN.md`: als uitbreiding binnen 2.x (nooit een breuk zonder 3.0.0).

## Volgorde
1. 1.6.0: merk in de Updater, kopie met controle (klaar).
2. Ondertekenen en web-blok in `kern/hulp/` (1.7.0) en de vaste vensters (1.8.0) (klaar).
3. Review van het geheel, dan kern 2.0.0 (klaar): Spelletjes kan overstappen (`OVERSTAPPEN.md`), op verzoek van Rene.
4. 2.1.0 (wens van Rene, 20-12-2026: "bouw wat er nog meer in de basis zou moeten zitten"): voorlezen, scherm, snelkoppelingen,
   doorgeven, stil installeren en de kluis met wachtwoordzin. Wat nu nog in een app zit, hoort bij die app.
