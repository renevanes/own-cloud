# Eigen Cloud voor Android

Een app voor je eigen cloud, zonder Google Play-diensten of Firebase. Twee delen:

**Eerste start** — de app vraagt of je al een cloud hebt of er een wilt opzetten. Is bij het bouwen een cloud gekozen (`EIGEN_CLOUD_URL`, alleen het adres; zie [MIJN-CLOUD.md](../MIJN-CLOUD.md)),
dan gaat de app daar meteen heen en hoef je alleen in te loggen. Met *Iets anders kiezen*, of *terug* vanaf het inlogscherm, verbind
je met een andere cloud, zet je er zelf een op of word je aanbieder. Pas na het inloggen is de telefoon gekoppeld.

**Een andere cloud koppelen** — log op je computer in bij je cloud, open *Instellingen → Telefoon* en scan de QR-code. De app vraagt of het adres klopt
en daarna log je in. In de code en de link (`eigencloud://verbinden?cloud=…`) staat alleen het adres.

**Je cloud** — mail, agenda en foto's (dezelfde schermen als in de browser), plus wat alleen een app kan:

| | |
|---|---|
| Foto-back-up | Nieuwe foto's en video's gaan automatisch naar je cloud, met de plaats waar ze gemaakt zijn. Alleen via wifi en/of tijdens opladen is in te stellen. Bij de eerste keer kies je: *alles wat er al op staat* of *alleen nieuwe*. Dubbele bestanden herkent de cloud zelf. |
| Agenda | Je cloud-agenda verschijnt als agenda *Eigen Cloud* in de agenda-app van je telefoon, met herinneringen, in twee richtingen: wat je daar maakt, wijzigt of verwijdert, gaat binnen een kwartier naar je cloud (de cloud blijft leidend). Een herhalende afspraak wijzig je in de app; één keer ervan verwijderen kan wel op de telefoon. |
| Contacten | Je cloud-contacten staan in de contacten-app onder het account *Eigen Cloud*, in twee richtingen: wat je daar maakt, wijzigt of verwijdert, gaat binnen een kwartier naar je cloud (de cloud blijft leidend). Naam, foto, mailadressen, nummers, adressen, verjaardag, bedrijf en notitie gaan mee. Waar je cloud geen plek voor heeft (een website, een functie) blijft op de telefoon staan, en de app zegt dat (`ContactSamen.java`). |
| Meldingen | Nieuwe mail, en als er iets mis is met je cloud. De app kijkt zelf elk kwartier en meteen bij openen. Met *Direct melden* en een UnifiedPush-app zoals ntfy (F-Droid, bij voorkeur met een server in Europa) komt nieuwe mail binnen seconden: de cloud stuurt een versleuteld seintje (RFC 8291, VAPID) zonder afzender of onderwerp, en de app kijkt dan meteen. Geen Google-diensten nodig. |
| Op deze telefoon | Je Google-agenda bekijken en wijzigen met een eigen reservekopie, je galerij, *Uit Google Foto's halen* (Takeout-zips kiezen; de app leest ze op de telefoon en zet de foto's met datum en plaats in je cloud), je foto's uit je cloud, en hoeveel ruimte de app inneemt. Agenda en galerij werken ook zonder cloud. Op het startscherm en bij *Over*. |
| Gmail op deze telefoon | Je Gmail lezen, zoeken en versturen op de telefoon, ook zonder internet, rechtstreeks met Gmail via een app-wachtwoord van Google (los van je cloud). Het wachtwoord staat versleuteld in de beveiligde hardware van de telefoon. Nog nieuw: nog niet op een echte telefoon getest. |
| Slot op de app | Elke keer als je de app opent, ook als je maar heel even weg was, ontgrendel je met je vingerafdruk, gezicht of de schermvergrendeling van je telefoon (`Appslot`, `SlotActivity`). Geldt voor elke weg naar binnen, ook een melding of widget. Uit te zetten of pas na 1, 5 of 15 minuten bij *Instellingen → Telefoon*. Zonder schermvergrendeling op de telefoon doet het slot niets, dus je raakt nooit buitengesloten. Vóór Android 13 kun je met het slot aan geen schermafbeelding van de app maken. |
| Delen | *Delen → Eigen Cloud* zet foto's en video's in Foto's; *Delen → Bestanden in Eigen Cloud* zet elk soort bestand in Bestanden. |
| Downloads en uploads | Bijlagen en foto's downloaden naar *Downloads*; bestanden kiezen voor import of upload. |

**Beheer** — dezelfde beheerconsole als op de computer, op je telefoon:
zelf een cloud opzetten bij Hetzner, Scaleway of UpCloud (opslag, servers met live prijzen, deSEC/Hetzner-DNS, mail-relay),
starten, laten slapen, wakker maken, back-ups testen, en herstellen met alleen je herstelsleutel.
De app praat daarvoor rechtstreeks met de aanbieders en met je servers; er zit geen dienst van ons tussen.
Kies je toch voor de **Eigen Cloud Dienst**, dan regel je ook dat helemaal in de app: bestellen, betalen met iDEAL
(de betaalpagina opent in de app, je bank-app springt vanzelf open), facturen bekijken en afdrukken/als PDF bewaren,
bundel wisselen, betaalmethode wijzigen, achterstand betalen, opzeggen of terugdraaien, verhuiscode van je domein,
en op een nieuwe telefoon herstellen met alleen je e-mailadres, de code uit de mail en je herstelsleutel.
Je sleutels staan in een kluis op de telefoon (PBKDF2 + AES-256-GCM), te ontgrendelen met je wachtwoordzin of vingerafdruk
(Android Keystore). Schermafbeeldingen van de beheerconsole zijn geblokkeerd; Google-back-up van de app staat uit.

## Versies

Elke wijziging is een nieuwe versie: 1.1, 1.2, … (`VERSION` in de hoofdmap; app en servers hebben hetzelfde nummer).
Bij elke versie hoort een paar regels in `changelog.json`. De app laat die na een update één keer zien
(*Nieuw in versie X.Y*), de updatemelding vooraf noemt alleen het nieuwe versienummer, en onder **Instellingen → Telefoon → Wat is er nieuw**
staat het hele overzicht (`web/features/watnieuw.js`, met de lijst uit de app erbij als je cloud niet antwoordt). Elke versie is één commit *Versie X.Y* en krijgt een eigen release `vX.Y` op GitHub met
`Eigen-Cloud-vX.Y.apk`.

```sh
scripts/wijziging.sh "Wat er voor de gebruiker veranderd is" "Nog iets"   # regels voor het wijzigingslog (wijzigingen/)
scripts/publish.sh                                                        # tests, kiest het nummer, commit "Versie X.Y", push
```
Het versienummer wordt pas bij het publiceren gekozen. Publiceerde een andere agent of sessie intussen, dan zet
`publish.sh` je werk erbovenop en neemt het het volgende nummer; alleen bij een echt conflict stopt het, zonder iets te
veranderen. Via een pull request kan ook: na samenvoegen kent de CI het nummer toe. Zie [AGENTS.md](../AGENTS.md).

## Automatische updates

Elke versie op `main` wordt door GitHub Actions gebouwd en gepubliceerd. De app kijkt bij het openen, zolang hij
open staat om de vijf minuten, en op de achtergrond elk kwartier, ook als je cloud nog niet draait (`UpdateRegel.java`). Elke
keer leest hij alleen `update.json` van GitHub; eens per drie uur kijkt hij op drie plekken en neemt de hoogste versie:

1. de nieuwste **release op GitHub** (`update.json` en `Eigen-Cloud-vX.Y.apk`), zonder inloggen (de repository is openbaar);
2. het pakket `eigen-cloud-app` op **ghcr.io** (als dat op Public staat);
3. **je eigen cloud** (`/app/update.json`, ingelogd; elk server-image bevat de app van dezelfde build).

Hij controleert altijd de SHA-256 en of de nieuwe versie van dezelfde maker komt (dezelfde sleutel, of de
aangewezen opvolger). Via wifi (en als je dat kiest ook via mobiele data) installeert hij
zichzelf (vanaf Android 12 zonder tik, nadat je één keer *apps installeren* hebt toegestaan); anders zie je
*Nieuwe versie* met een knop **Bijwerken**. Gebruik je de app, dan installeert hij pas kort nadat je hem verlaat. Meldingen
zijn hier niet voor nodig: staat *Meldingen op deze telefoon* uit, dan is bijwerken alleen in de app te zien. Bij elke versie meldt GitHub Actions of de app en de
servers hun updates zonder inloggen kunnen ophalen. Over de handtekening: `android/signing/README.md`.

## Installeren

Eerste keer: download de app van je eigen cloud (**Instellingen → Telefoon → App downloaden**, ingelogd), of de
nieuwste `Eigen-Cloud-vX.Y.apk` bij de [Releases](https://github.com/renevanes/own-cloud/releases/latest), en open
hem (sta *installeren uit deze bron* toe). Daarna werkt de app zichzelf bij.

Eerste keer: vul het adres van je cloud in (bijv. `vanes.nl` → `https://cloud.vanes.nl`) en log in. Blijf ingelogd:
de achtergrondtaken gebruiken je inlogsessie (30 dagen geldig, vernieuwd als je inlogt). Daarna in de app
**Instellingen → Telefoon** de foto-back-up, agenda en meldingen aanzetten.

## Bouwen

De APK wordt gebouwd door GitHub Actions (`.github/workflows/android.yml`): eerst de tests van de Java-kern, dan
`gradle :app:assembleRelease`, ondertekend met jouw sleutel. Elke nieuwe versie in `package.json` op `main` komt als Release online.
De vier secrets staan bovenaan dat workflow-bestand beschreven.

Zelf bouwen: Android Studio (of JDK 17 + Android SDK 37 + Gradle 9.9) en in deze map `gradle :app:assembleDebug`.
De schermen van de console komen bij het bouwen uit `web-console/` en `web/shared/` (één bron voor computer en telefoon).

## Opbouw

```
android/
  core/   nl.eigencloud.core — Java zonder Android: de kluis, verbinden, rekenen met sleutels en ConsoleApi, die de
          vragen van de beheerconsole doorgeeft aan dezelfde code als op de computer (src/console, via JsKern in app/).
          Ook Gmail en agenda. Getest met test.sh.
  app/    nl.eigencloud.app — MainActivity (cloud in WebView + brug EigenPhone), ConsoleActivity
          (web-console + brug EigenNative → ConsoleApi), SyncJob (JobScheduler: foto's, agenda, meldingen,
          updates), ShareActivity, Biometrics. Alleen Android-framework, geen bibliotheken.
```

Testen zonder Android-toolchain: `core/test.sh` (alle kern-tests) en
`compile-check.sh` (app-code compileert tegen de Android 34-API). Wat alleen op een echt toestel te testen is:
de WebView, toestemmingen, JobScheduler, agenda-provider en vingerafdruk — doe die rondgang bij de eerste APK.
