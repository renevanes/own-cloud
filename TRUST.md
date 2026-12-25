# Versleuteling en toegang

Eigen Cloud heeft versleutelde back-ups en een versleutelde beheerkluis. De actieve
cloud is geen end-to-end versleutelde mailbox of fotobibliotheek; alleen de kluis is dat wel.

| Gegevens | Bescherming en toegang |
|---|---|
| Browser/app naar cloud | HTTPS. De server ontsleutelt verzoeken en verwerkt hun inhoud. |
| Actieve SQLite-database, mail, bijlagen, foto's, thumbnails en bestanden | Gewone serverbestanden. De app scheidt gebruikers met toegangscontroles; iemand met voldoende serverrechten kan inhoud en sleutels lezen. Bij UpCloud krijgt elke nieuwe server een versleutelde schijf (de aanbieder beheert die sleutel); bij andere aanbieders hangt het van hun configuratie af. |
| Objectopslag/back-ups | Geauthenticeerde AES-GCM-versleuteling met afgeleide cloudsleutels. Alleen objectopslagcredentials geven geen leesbare cloudinhoud, maar objectnamen en groottes kunnen zichtbaar zijn. De master-/herstelsleutel geeft wel toegang. |
| Node-naar-node | Berichten en bestandsoverdracht zijn versleuteld en geauthenticeerd met afgeleide clustersleutels. Data-nodes hebben de cloudsleutel; witnesses krijgen alleen de sleutel voor clusterberichten, geen database-/blobsleutel. |
| Beheerkluis | Versleuteld met de wachtwoordzin; Android ontgrendelt via de apparaatbeveiliging. Maak zelf een veilige kopie van kluis en herstelblad. |
| Kluis | Wat je in de kluis zet, wordt op je eigen apparaat versleuteld en is op de server niet te openen. Zie [Kluis](#kluis). |
| Accountbeveiliging | Wachtwoordhashes, gehashte herstelcodes/app-wachtwoorden en versleutelde MFA-secrets. De actieve server kan MFA-secrets ontsleutelen om codes te controleren. |
| Offline browsergegevens en ZIP-export | Leesbare lokale gegevens beschermd door het apparaat/browserprofiel. Gebruik een vertrouwd apparaat; een gedeelde of onbeveiligde computer geeft anderen mogelijk toegang. |
| Internetmail | SMTP tussen mailservers gebruikt beschikbare STARTTLS; externe aflevering heeft geen gegarandeerde end-to-end versleuteling. Ontvangende servers kunnen de mail lezen. |

De eigenaar kan accounts en wachtwoorden beheren. Serverbeheerders, hostingaanbieders
met voldoende toegang tot de draaiende machine en iemand met je herstel-/master-
sleutel zijn onderdeel van het vertrouwensmodel. De aanbiederinterface toont
gezondheids-, herstel- en kostengegevens volgens medewerkersrollen; deze beperking
van de interface verandert de mogelijkheden van een beheerder met serverrechten niet.

Delen geeft geaccepteerde lokale gebruikers de gekozen rechten op een agenda,
album, map of bestand. Intrekken stopt volgende serververzoeken; het verwijdert geen kopie die iemand
eerder heeft gedownload. Hetzelfde geldt voor een eerder gemaakte export.

Een bestand of map delen met een link geeft iedereen die de link heeft toegang, ook zonder account. Dat staat uit tot de
eigenaar het met zijn wachtwoord aanzet. De database bewaart alleen een hash van de link; een link verloopt altijd (hooguit
90 dagen), kan een wachtwoord hebben en is in te trekken. Bestanden openen daar nooit als webpagina van je cloud.

## Kluis

De kluis (`web/kluis`, `src/kluis`) is het enige onderdeel met versleuteling van begin tot eind. Je apparaat maakt een
willekeurige hoofdsleutel. Die gaat alleen versleuteld naar de server: één keer met je kluiswachtwoord (PBKDF2-SHA256,
1.000.000 rondes; het apparaat weigert minder dan 600.000) en één keer met een herstelcode van 160 willekeurige bits. Namen,
notities en inhoud zijn AES-256-GCM. De opzet staat bovenin `web/kluis/geheim.js`; met dat bestand en de export kun je de
kluis ook zonder deze software openen.

- **Wat de server wel ziet:** dat er een kluis is, hoeveel items erin zitten, hoe groot ze ongeveer zijn en wanneer ze zijn
  bijgewerkt. Wie alle toegang heeft, kan ook items weggooien of een oudere stand terugzetten, maar niet lezen of ongemerkt aanpassen.
- **In de Android-app** komt de pagina uit de app zelf. Ook een overgenomen server kan daar geen andere code sturen.
- **In een browser** komt de pagina van je server. Tegen iemand die meeleest op de schijf, in het geheugen of in de back-up ben
  je beschermd. Tegen iemand die de server heeft overgenomen én de pagina aanpast voordat jij de kluis opent, niet: gebruik
  bij twijfel de app.
- **Wachtwoord én herstelcode kwijt:** dan is de inhoud weg. Niemand kan hem terughalen.
- **Zonder internet:** de app bewaart een kopie van de kluis op je telefoon, precies zo versleuteld als op de server. Zonder je
  kluiswachtwoord, herstelcode of vingerafdruk is die kopie niet te openen. Een gewone browser bewaart niets.
- **Stamgegevens, formulieren en ID-kopieën** staan ook in de kluis. Een foto van een paspoort of ID-kaart wordt op je eigen toestel
  gelezen, met tesseract dat bij de app zit; daarvoor mag de kluispagina WebAssembly uitvoeren, maar niets van buiten laden. Een
  afgeschermde kopie bevat alleen een nieuw plaatje: wat zwart is, zit er niet meer in. Het voorstel voor wat zwart wordt kan iets
  missen, dus kijk elke bladzijde na.
- **Seintje dat een document verloopt:** de app bewaart daarvoor buiten de kluis alleen tijdstippen, zonder te zeggen welk document
  of van wie. De server krijgt ze niet.
- Zoeken in alles, delen en het per item terugzetten met de tijdmachine werken niet voor de kluis. Een bestand dat eerder in
  Bestanden stond, blijft leesbaar in oude back-ups totdat die verlopen.

## Back-ups van andere apps

De Eigen Cloud-app kan op Android een plek zijn waar andere apps hun back-up neerzetten (`src/appbackups`, `Bewaarplek.java`). Dat
staat uit tot je het aanzet, en een app ziet alleen de map die jij hem geeft. De inhoud komt niet in zoeken, de assistent of
Bestanden. De server kan hem wel lezen als de app hem niet zelf versleutelt; het scherm zegt dat erbij. Wat een app opruimt of
overschrijft, blijft 30 dagen terug te halen. Definitief wissen kan alleen ingelogd in je cloud.

Server-side mailbezorging, zoeken, spamcontrole, EXIF-verwerking en thumbnails vereisen
dat de actieve server de inhoud kan lezen. Een ander model met end-to-end versleuteling
vereist een aparte productkeuze voor deze functies; alleen de kluis werkt zo.

## Wie er inlogt en wie er aanklopt

Elke gebruiker heeft een eigen beveiligingslogboek (*Meer → Veiligheidscheck*, `src/security/logboek.ts`): inloggen, mislukte
pogingen, en wijzigingen aan wachtwoord, tweede stap, passkeys en app-wachtwoorden. Geprobeerde wachtwoorden staan er nooit in.
Regels verdwijnen na 180 dagen. Een nieuw apparaat of een nieuw netwerk geeft een bericht in het eigen postvak; dat gaat nooit
naar buiten.

Te veel verkeerde pogingen vanaf één adres, of zoeken naar lekken van andere software, sluit dat adres een uur buiten, en bij
herhaling langer (hooguit een dag, `src/security/blokkade.ts`). Dat geldt voor de app, agenda- en bestandskoppelingen, gedeelde
links en mailprogramma's. Het bezorgen van mail door andere mailservers telt niet mee: anders kan een aanvaller hun adressen
laten blokkeren. Wie in de app al is ingelogd, merkt niets. Kom je er zelf niet meer in, dan wist *Mijn cloud → herstarten* in
GitHub alle blokkades.
