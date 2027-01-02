# Versleuteling en toegang

Eigen Cloud heeft versleutelde back-ups en een versleutelde beheerkluis. De actieve
cloud is geen end-to-end versleutelde mailbox of fotobibliotheek; alleen de kluis is dat wel.

| Gegevens | Bescherming en toegang |
|---|---|
| Browser/app naar cloud | HTTPS. De server ontsleutelt verzoeken en verwerkt hun inhoud. |
| Actieve SQLite-database, mail, bijlagen, foto's, thumbnails en bestanden | Gewone serverbestanden. De app scheidt gebruikers met toegangscontroles; iemand met voldoende serverrechten kan inhoud en sleutels lezen. Of de schijf versleuteld is, verschilt per aanbieder: zie [Methoden en sleutels](#methoden-en-sleutels). |
| Objectopslag/back-ups | Geauthenticeerde AES-GCM-versleuteling met afgeleide cloudsleutels. Alleen objectopslagcredentials geven geen leesbare cloudinhoud, maar objectnamen en groottes kunnen zichtbaar zijn. De master-/herstelsleutel geeft wel toegang. |
| Node-naar-node | Berichten en bestandsoverdracht zijn versleuteld en geauthenticeerd met afgeleide clustersleutels. Data-nodes hebben de cloudsleutel; een witness krijgt een eigen sleutel waarmee hij alleen berichten leest die voor hem zijn, geen clustersleutel en geen database-/blobsleutel. Een witness van voor die versie krijgt hem vanzelf, zodra je cloud niet meer terug kan naar een versie die dat niet kent. Een data-node neemt wijzigingen, bestanden, updates en verkiezingen alleen aan met een bewijs van de hoofdsleutel; een witness kan dat niet maken. |
| Telefoon die meebeslist | Staat uit tot de eigenaar hem koppelt. Hij krijgt een eigen sleutel waarmee hij alleen kan stemmen bij een storing; de servers bewaren er een hash van. Clustersleutel, cloudsleutel en gegevens krijgt hij daarmee niet. Weghalen maakt de sleutel meteen waardeloos. |
| Eigen opslag die meebeslist | Staat uit tot de eigenaar het aanzet, en pas nadat je cloud heeft getest dat die opslag het goed kan. Er komt één klein bestand bij met wie de leiding heeft, versleuteld met een sleutel van je cloud. De aanbieder kan het niet lezen of namaken; hij ziet wel wanneer het verandert. Haalt hij het weg, dan telt die opslag niet meer mee en werkt je cloud door. |
| Beheerkluis | Versleuteld met de wachtwoordzin; Android ontgrendelt via de apparaatbeveiliging. In elke opslagplaats staat een kopie van de hele kluis die alleen met je herstelblad opengaat, ook niet door je eigen servers. Wie het blad heeft, kan bij alles: bewaar het als een paspoort. |
| Sterke sleutels van aanbieders | Alleen in je kluis, en alleen als je dat aanvinkt. Beheer maakt er zelf opslag mee, op je telefoon of computer. Je cloud krijgt alleen de beperkte sleutel die eruit komt, en in de kopie die je servers kunnen openen staat hij niet. |
| Code voor Beheer | Om een draaiende cloud in de beheerkluis te zetten maak je in je cloud een code, met je wachtwoord en je tweede stap. Hij werkt één keer, tien minuten lang, en vervalt na vijf verkeerde pogingen. Wie hem gebruikt krijgt de sleutels van je cloud; het staat in het logboek en je krijgt er bericht van. |
| Kluis | Wat je in de kluis zet, wordt op je eigen apparaat versleuteld en is op de server niet te openen. Zie [Kluis](#kluis). |
| Chat | Net als mail staan berichten leesbaar in de database van je eigen cloud, zodat je ze kunt doorzoeken. In de app opent alleen wie in een gesprek zit het, de eigenaar van de cloud dus ook niet; wie bij de server zelf kan, kan ze wel lezen. Een bericht dat je weghaalt is bij iedereen weg, in back-ups blijft het tot die verlopen. |
| Programma op je computer | De bestanden staan gewoon leesbaar op je schijf; zet schijfversleuteling aan (BitLocker, FileVault). De computer heeft een eigen sleutel die alleen bij je bestanden kan. Nieuwe versies worden alleen uitgevoerd met de handtekening van Eigen Cloud. |
| Accountbeveiliging | Wachtwoordhashes, gehashte herstelcodes/app-wachtwoorden en versleutelde MFA-secrets. De actieve server kan MFA-secrets ontsleutelen om codes te controleren. |
| Offline gegevens in de app | Versleuteld met AES-256-GCM, ook de adressen, de wachtrij en wat widgets en herinneringen nodig hebben (`web/sw-slot.js`, `web/shared/slotvak.js`, `OfflineSleutel.java`). De sleutel staat op slot in de telefoon en gaat weg bij uitloggen. Een oudere app bewaart nog zonder slot tot hij is bijgewerkt. Wat er al stond wordt dan omgezet; een kopie die vóór die tijd is gemaakt blijft leesbaar. |
| Kopieën op de telefoon | Foto's uit je cloud die de app op de telefoon bewaart, de lijst van gekopieerde Gmail-berichten en de reservekopie van je telefoonagenda staan op slot met een eigen sleutel van de app (`Slot.java`, `TelefoonSlot.java`). De sleutel staat in de Android Keystore, zonder vingerafdruk, zodat bijwerken op de achtergrond kan. Wat een oudere app nog zonder slot bewaarde, wordt na de update omgezet; het oude blijft tot het nieuwe is nagekeken, en na een onderbreking gaat het verder. Wat al in de galerij van de telefoon staat, valt daar niet onder. |
| Kopie op je telefoon | Staat uit tot de eigenaar hem aanzet, met wachtwoord en tweede inlogcode. De bestanden staan versleuteld op de telefoon, zoals in de back-up, en gaan over de hele cloud, dus ook over de andere gebruikers. De telefoon krijgt twee sleutels om te lezen, achter de beveiligde hardware, en niet de herstelsleutel. Wie de telefoon kan ontgrendelen, kan de kopie openen. Terwijl het scherm open is staat de database leesbaar in de afgeschermde map van de app; bij het sluiten gaat dat weg, en na een onverwacht einde bij de volgende start van de app. |
| Offline gegevens in een browser | Versleuteld, maar met de sleutel in dezelfde browser: een browser heeft er geen veilige plek voor. Wie het hele browserprofiel heeft, kan ze lezen. Gebruik een vertrouwd apparaat met schijfversleuteling. |
| Een toestel op afstand afsluiten | De inlog vervalt meteen op de server. Het toestel wist wat het bewaarde zodra het de cloud weer spreekt: de app vraagt dat elk kwartier en bij het openen, een browser bij de eerste vraag aan de cloud (`src/toestellen`, `Toestel.java`, `web/shared/afgesloten.js`). Een toestel dat uit staat of geen verbinding krijgt wist dus niets; daar beschermen het slot van de telefoon en de versleuteling hierboven. Wat al is gedownload of in de galerij staat, blijft staan. "Gewist" is wat het toestel zelf meldt: wie de app of browser aanpast, kan dat namaken. |
| ZIP-export | Standaard op slot met een wachtwoord: AES-256 in een zip volgens WinZip AE-2 (`src/slotzip.ts`), met de hele export als één bestand erin, zodat ook namen en aantallen niet te zien zijn. De sleutel komt uit het wachtwoord met PBKDF2-SHA1, 1000 rondes; dat ligt in het formaat vast en is weinig, daarom is het voorgestelde wachtwoord lang en willekeurig en is minder dan 14 tekens niet toegestaan. De server bewaart het wachtwoord hooguit een kwartier in het geheugen, tot het downloaden begint. Zonder slot kan ook; dan is het een gewoon zipbestand. |
| Internetmail | SMTP tussen mailservers gebruikt beschikbare STARTTLS, en eist dat bij een domein dat erom vraagt (MTA-STS); externe aflevering heeft geen gegarandeerde end-to-end versleuteling. Ontvangende servers kunnen de mail lezen. |

De eigenaar kan accounts en wachtwoorden beheren. Serverbeheerders, hostingaanbieders
met voldoende toegang tot de draaiende machine en iemand met je herstel-/master-
sleutel zijn onderdeel van het vertrouwensmodel. De aanbiederinterface toont
gezondheids-, herstel- en kostengegevens volgens medewerkersrollen; deze beperking
van de interface verandert de mogelijkheden van een beheerder met serverrechten niet.

Een technisch beheerder (`src/techniek`) krijgt geen serverrechten. Die persoon werkt alleen via vaste adressen van de cloud:
bijwerken, back-ups maken en testen, en servers starten, vervangen, vergroten, erbij zetten of weghalen. De inhoud van
iemand, sleutels van aanbieders en het wijzigen van mensen, domein of bewaartijden horen daar niet bij. Dat dwingt de server
af, niet het scherm. Een technisch beheerder kan de cloud wel tijdelijk onbereikbaar maken, bijvoorbeeld door hem opnieuw te starten.

Delen geeft geaccepteerde lokale gebruikers de gekozen rechten op een agenda,
album, map of bestand. Intrekken stopt volgende serververzoeken; het verwijdert geen kopie die iemand
eerder heeft gedownload. Hetzelfde geldt voor een eerder gemaakte export.

Een bestand of map delen met een link geeft iedereen die de link heeft toegang, ook zonder account. Dat staat uit tot de
eigenaar het met zijn wachtwoord aanzet. De database bewaart alleen een hash van de link; een link verloopt altijd (hooguit
90 dagen), kan een wachtwoord hebben en is in te trekken. Bestanden openen daar nooit als webpagina van je cloud.

## Methoden en sleutels

Dit staat ook in de app, bij Instellingen, Versleuteling (`web/features/versleuteling.js`). Verandert er iets, pas dan beide aan. Er is met opzet geen
keuze in het algoritme: iedereen krijgt hetzelfde, en wat zwakker blijkt wordt voor iedereen beter.

| Waar | Methode |
| --- | --- |
| Kluis | AES-256-GCM op het apparaat; PBKDF2-SHA256 met 1.000.000 rondes; herstelcode van 160 bits |
| Back-ups en opslag | AES-256-GCM in blokken van 1 MB, sleutels via HKDF-SHA256 uit de herstelsleutel (256 bits) |
| Tussen servers | AES-256-GCM met een clustersleutel; doorgestuurde bezoekers via HTTPS |
| App en browser | TLS 1.2 of 1.3 (Caddy) |
| Mailprogramma's | IMAP en SMTP met TLS 1.2 of hoger |
| Mail naar buiten | STARTTLS als de ander het aanbiedt, zonder controle van het certificaat. Vraagt het domein van de ander om een veilige verbinding (MTA-STS, `enforce`), dan altijd TLS 1.2 of hoger met een geldig certificaat, en alleen bij de mailservers die het noemt (`src/mail/mtasts.ts`). Met "Mail alleen versleuteld versturen" aan: TLS 1.2 of hoger met een geldig certificaat, anders gaat het bericht niet weg (`src/mail/streng.ts`) |
| Mail naar jou | STARTTLS met het certificaat van je mailserver. Of de ander het gebruikt bepaalt die ander, tenzij de eigenaar het eist: dan staat er een MTA-STS-beleid klaar, eerst op proef en daarna streng (`src/mailklaar`). Verslagen van andere mailservers (TLS-RPT) tellen alleen met een geldige handtekening, en er staat niet in wie mailde |
| Meldingen | Web Push, RFC 8291 (AES-128-GCM) |
| Wachtwoorden | scrypt met eigen zout (N=16384, r=8, p=5). Wachtwoorden van voor januari 2027 hebben p=1 tot de volgende keer inloggen |
| Sleutels van koppelingen, MFA | AES-256-GCM met een sleutel uit het sessiegeheim |
| Inloggen bij Google via je aanbieder | De toegang komt één keer langs je aanbieder, en daarna bij elke verlenging; hij bewaart er niets van. Je agenda's, contacten en taken gaan rechtstreeks van Google naar je cloud (`src/broker/google.ts`) |
| Wachtwoorden van opgehaalde postvakken | AES-256-GCM met een sleutel uit het sessiegeheim (`src/sloten.ts`) |
| Android | AES-256-GCM met een sleutel in de Android Keystore |
| Offline gegevens | AES-256-GCM in stukken van 1 MB, elk gebonden aan bestand, volgorde en einde; plaatsen onleesbaar met HMAC-SHA-256; sleutels per vak via HKDF uit één geheim en een willekeurig getal dat bij uitloggen weggaat |

De laatste twee nieuwe vormen (wachtwoorden met p=5 en postvakwachtwoorden op slot) gaan pas in als alle servers ze kennen en ook elke versie
waar de cloud naar terug kan. Tot dan zegt het scherm dat ze nog leesbaar in de database staan. De eigenaar kan het bij Zelf kiezen ook meteen aanzetten
(`slot_nu`); de cloud kan dan niet meer terug naar een versie van daarvoor.

**Schijven.** UpCloud (servers vanaf beveiligingsniveau 2) en AWS: door ons versleuteld aangevraagd. Google Cloud, Azure en Exoscale: versleuteld
door de aanbieder. Scaleway versleutelt een opstartschijf niet, en Hetzner, OVHcloud, DigitalOcean, cloudscale.ch en de aanbieders met OpenStack
(zoals TransIP, Leaseweb en Cyso Cloud) beloven er voor een cloudserver niets over. Daar versleutelt een nieuwe dataserver zelf de map `/opt/eigen` (database, bestanden, certificaten en tijdelijke bestanden) met fscrypt: AES-256-XTS. De sleutel staat
bij de aanbieder in de gegevens van de server, niet op de schijf, zodat de server zonder hulp kan herstarten (`schijfslot` in
`src/cluster/cloudinit.ts`). Bestaande servers krijgen dit pas met een schone schijf of als er een nieuwe voor in de plaats komt. Buiten de map staan
alleen het systeem, de programma's en de logboeken van Docker. De aanbieder kan in alle gevallen bij de sleutel; het helpt tegen diefstal van een
schijf, niet tegen een inbraak op een draaiende server. Bij IONOS, Vultr en Akamai (Linode) doet de cloud dit niet: daar vonden we geen plek waar
de server zijn sleutel na een herstart weer kan ophalen. Het scherm Versleuteling zegt het erbij.

Behalve bij Scaleway is de enige plek voor die sleutel het opstartscript van de server. Bij de eerste start zet Ubuntu daar een kopie van op de
schijf. Zodra het inrichten klaar is, overschrijft de server die kopie, gooit hem weg en zet hij het onderdeel uit dat hem maakt. Wie een kopie van
de schijf maakt in de eerste minuten van een nieuwe server, heeft de sleutel dus wel; dan staan er nog geen gegevens op.

**Quantumcomputers.** De cloud biedt voor TLS X25519MLKEM768 aan (Caddy vanaf 2.10, Node 26 met OpenSSL 3.5). Of beide kanten het ook gebruiken
verschilt; de cloud meet daarom zelf elk uur zijn eigen adres en zijn opslag en toont de uitkomst. Alles met AES-256 en een vaste sleutel hoeft niet
te veranderen. Nog niet bestand: certificaten, passkeys en de handtekening van de app. Dat vervalsen kan pas als er zo'n computer is en maakt
oude gegevens niet leesbaar.

## Geheim versturen

Een tekst of bestand met een tijdelijke link (`web/shared/geheimlink.js`, `src/geheimlink`) wordt op je eigen toestel versleuteld (AES-256-GCM). De sleutel
van 256 bits staat alleen in de link, achter het `#`; dat stuk stuurt een browser nooit mee naar een server. Zet je er een wachtwoord op, dan is dat ook
nodig om de sleutel uit te rekenen (PBKDF2-SHA256, 600.000 rondes).

- **Wat de server wel ziet:** dat er iets verstuurd is, hoe groot het ongeveer is, hoe lang en hoe vaak het mag, wanneer het geopend werd, en de naam die je
  er in je eigen lijst aan geeft. Van de link kent hij alleen een hash.
- **Wie de hele link heeft, kan het openen.** Geef een wachtwoord dus apart door. Een voorbeeld van de link in een chatprogramma telt niet als openen: er
  gaat pas een keer af na een tik op Openen, en alleen als de pagina laat zien dat hij de sleutel heeft.
- **Weg is weg uit je cloud.** In een back-up van eerder kan de versleutelde inhoud nog staan; zonder de link is die niet te lezen. Wat de ander kopieert of
  opslaat, kun je niet terughalen.
- **De pagina komt van je eigen server.** Net als bij de Kluis beschermt dit niet tegen iemand die de server overnam en de pagina aanpast.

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
- **Fysieke sleutel of passkey:** in een browser kan de kluis ook open met een sleutel die WebAuthn PRF kent (hooguit vijf). De sleutel rekent
  32 bytes uit die het toestel niet verlaten; daarmee is de hoofdsleutel nog een keer ingepakt. Het wachtwoord kan daarna uit: het krijgt een
  willekeurige waarde die nergens bewaard blijft. De herstelcode blijft altijd werken. In de app kan een fysieke sleutel niet, de vingerafdruk wel.
- **Map op slot:** het toestel leest de map uit Bestanden, versleutelt elk bestand en zet het in de kluis. De server gooit het origineel pas weg als
  elk bestand compleet in de kluis staat en er in de map niets is veranderd. Dat mappen bestaan en hoe ze heten staat in de versleutelde kop.
- **Map weer van slot:** kies je *Terug naar Bestanden*, dan opent het toestel elk bestand en stuurt het leesbaar naar je cloud. Vanaf dat moment kan de
  server die bestanden weer lezen. De versleutelde kopie blijft in de prullenbak van de kluis tot die verloopt.
- **Zelf kiezen wat waar staat** (*Bestanden en Kluis* bij de instellingen): een Kluismap staat gewoon in Bestanden, met een slotje. Je cloud heeft de
  sleutel niet en kan dus zelf niets op slot zetten. Wat je in een Kluismap zet, kan de server lezen tot je de Kluis opent; dan zet je toestel het op slot.
  De naam van een Kluismap blijft leesbaar, de namen van wat erin op slot staat niet. Voor soorten documenten (zoals een paspoort) kijkt de server
  alleen naar de naam van bestanden die in Bestanden staan, en naar de soort die je er bij Papieren aan gaf. Wat je met anderen deelt gaat nooit vanzelf op slot, en een Kluismap kun je niet delen.
- **Het tabblad Bestanden in de Kluis** vraagt de server om je gewone bestanden en zoekt daar ook. Je zoekterm in dat tabblad ziet de server; wat je
  op het tabblad Kluis zoekt niet.
- **Een ingevuld formulier of een kopie van je ID-bewijs** bewaar je waar je zelf kiest: in Bestanden (leesbaar voor je cloud), in de Kluis of op je
  toestel. De eerste keer is niets vooraf gekozen.
- **Wachtwoord én herstelcode kwijt:** dan is de inhoud weg. Niemand kan hem terughalen.
- **Zonder internet:** de app bewaart een kopie van de kluis op je telefoon, precies zo versleuteld als op de server. Zonder je
  kluiswachtwoord, herstelcode of vingerafdruk is die kopie niet te openen. Een gewone browser bewaart niets.
- **Stamgegevens** staan ook in de kluis, en daar vul je ook formulieren in en maak je ID-kopieën. Een foto van een paspoort of ID-kaart wordt op je eigen toestel
  gelezen, met tesseract dat bij de app zit; daarvoor mag de kluispagina WebAssembly uitvoeren, maar niets van buiten laden. Een
  afgeschermde kopie bevat alleen een nieuw plaatje: wat zwart is, zit er niet meer in. Het voorstel voor wat zwart wordt kan iets
  missen, dus kijk elke bladzijde na.
- **Wachtwoorden en inlogcodes** (`web/kluis/wachtwoord`) staan net zo in de kluis. De codes, de controle op zwakke en dubbele wachtwoorden en het
  openen van een bestand uit een ander programma gebeuren op je eigen toestel. We vragen nergens na of een wachtwoord is uitgelekt: daarvoor zou er iets
  naar buiten moeten. Uit een back-up van René Tools die in je cloud staat haalt je toestel zelf wat het nodig heeft; het wachtwoord daarvan ziet de server niet.
  Wat je kopieert gaat na 45 seconden van het klembord (instelbaar). In een browser kan dat pas als die pagina weer voor je staat.
  Bewaar je hier de inlogcode van je eigen cloud, houd de herstelcodes daarvan dan ook op papier: anders heb je de code nodig om bij de code te komen.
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

## Is een versie echt?

Je servers halen elke nieuwe versie van ghcr.io. Een server installeert hem alleen als vaststaat dat hij van ons komt (`src/cluster/uitgave.ts`).

**Het kenmerk.** Bij elke uitgave maakt de CI een korte tekst: het versienummer, de commit, en de vingerafdruk (digest) van de server en de
webserver. Die staat op ghcr.io naast de versie, als `eigen-cloud:echt-<versie>`. Eronder staan twee bewijzen, en één daarvan is genoeg:

1. **Onze handtekening**, met dezelfde sleutel als de Android-app (secret `ANDROID_SLEUTEL`; de openbare helft staat in `SLEUTELS`).
2. **De verklaring van GitHub**: GitHub bevestigt met zijn eigen sleutel dat precies deze tekst op `main` van deze repository gemaakt is, door
   `ci.yml`. Daar komt geen sleutel van ons aan te pas.

**Wie kijkt.** De leider bij het zoeken, en daarna elke server zelf voordat hij iets ophaalt. Ook een nieuwe server, de tijdelijke server van een
hersteltest en de server van de Dienst beginnen alleen met een versie die is nagekeken. In de app staat het bij *Servers → Software → Deze versie
is echt*: per server wanneer hij het naging, en waarmee. Ook Gezondheid en de Veiligheidscheck letten erop.

**Klopt het niet**, dan blijft je cloud op de versie die hij heeft en staat in de app waarom. Een storing (ghcr.io antwoordt niet) is iets anders: dan
probeert hij het later opnieuw. De eigenaar kan één tegengehouden versie zelf toelaten (*Toch installeren*); dat geldt alleen voor precies die inhoud.
Teruggaan naar een versie van vóór de kenmerken kan als die inhoud hier al eens goed draaide.

**Zo komt geen server vast te zitten:**

- Een server met een versie van vóór de kenmerken werkt gewoon bij, zoals altijd. Hij kijkt daarna zelf na wat hij kreeg.
- Raakt de sleutel kwijt of wordt hij vervangen, dan nemen servers de volgende versie aan op de verklaring van GitHub. Daarin zit de nieuwe sleutel
  al. Wat je dan doet staat in [android/signing/README.md](android/signing/README.md).
- Lukt een van de bewijzen niet bij het uitgeven, dan zegt de CI dat en gaat het met de andere door. Zonder een van beide stopt de uitgave.
- Voordat een versie de nieuwste wordt, kijkt de versie die op dat moment uit is of hij hem zou installeren (`scripts/echt-nagaan.sh`). Zegt die nee,
  dan komt de uitgave er niet. In nood: start de CI met de hand met `zonder_echtheid`; elke eigenaar moet hem dan zelf toelaten.

**Wat het niet doet.** Het bewijst waar een versie vandaan komt, niet dat er geen fout in zit. Wie code op `main` kan zetten, kan een echte versie maken.
Wie een server al helemaal in handen heeft, kan de controle daar uitzetten. De kopie van het programma in je eigen opslag, waarmee
een nieuwe server ook zonder GitHub begint, wordt nagekeken op onze handtekening, elke keer dat hij gebruikt wordt (CLUSTER.md, *Het programma in je eigen opslag*). En maak je de software zelf (een andere registry), dan ondertekenen wij niets en zegt de app dat.

**Wat er nieuw is.** Elke server en de app hebben zelf de lijst met wat er per versie veranderde (`changelog.json`), dus die is er ook zonder internet. Van een versie
die nog moet komen haalt je cloud de tekst op bij GitHub (`src/watnieuw/log.ts`). Die tekst laat je cloud alleen zien; of een versie wordt geïnstalleerd hangt er niet van af.

## Een kastje thuis

Een kastje (`kastje/LEESMIJ.md`) heeft geen domein en dus geen certificaat dat een browser kent. Het maakt er zelf een, en de app vertrouwt alleen dat ene: hij
onthoudt de vingerafdruk (SHA-256) en praat met geen ander apparaat, ook niet als dat op hetzelfde adres antwoordt. Bij het koppelen laat de app acht tekens van die
vingerafdruk zien; dezelfde staan op een beeldscherm aan het kastje. Een browser op een computer waarschuwt de eerste keer.

Van buiten je eigen netwerk is het kastje niet te bereiken (`kastje/host/muur.nft`). Wie de eerste start invult is de eigenaar, dus doe dat meteen na het aansluiten.
De hoofdsleutel staat op het kaartje: wie het kastje meeneemt kan bij je gegevens. De back-up op de tweede schijf is versleuteld en gaat alleen open met je herstelsleutel.

## Wie er inlogt en wie er aanklopt

Elke gebruiker heeft een eigen beveiligingslogboek (*Instellingen → Veiligheidscheck*, `src/security/logboek.ts`): inloggen, mislukte
pogingen, en wijzigingen aan wachtwoord, tweede stap, passkeys en app-wachtwoorden. Geprobeerde wachtwoorden staan er nooit in.
Regels verdwijnen na 180 dagen. Een nieuw apparaat of een nieuw netwerk geeft een bericht in het eigen postvak; dat gaat nooit
naar buiten.

Te veel verkeerde pogingen vanaf één adres, of zoeken naar lekken van andere software, sluit dat adres een uur buiten, en bij
herhaling langer (hooguit een dag, `src/security/blokkade.ts`). Dat geldt voor de app, agenda- en bestandskoppelingen, gedeelde
links en mailprogramma's. Het bezorgen van mail door andere mailservers telt niet mee: anders kan een aanvaller hun adressen
laten blokkeren. Wie in de app al is ingelogd, merkt niets. Kom je er zelf niet meer in, dan wist *Mijn cloud → herstarten* in
GitHub alle blokkades.
