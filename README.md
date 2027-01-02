# Eigen Cloud — mail, agenda, foto's en bestanden in eigen beheer

**Nieuw hier?** Op [de openbare site](https://renevanes.github.io/own-cloud/) staat in gewone taal wat het is, hoe het werkt, wat het kost en wat er nog niet kan.

Je eigen vervanger voor Gmail, Google Agenda, Google Foto's en Google Drive, op servers in Europa bij aanbieders die jij kiest. Je cloud bewaakt, herstelt en verhuist zichzelf, en kan gaan slapen als je hem even niet nodig hebt. Alles is te regelen via een gewone webinterface; je hebt geen opdrachtregel nodig.

| Onderdeel | Wat het doet |
|---|---|
| **Mail** | Eigen SMTP-server, DKIM, mappen, Gmail-labels, gesprekken, zoeken en bijlagen; bewaarde concepten en Postvak uit met status per ontvanger. Afzendercontrole (SPF, DKIM, DMARC) bij ontvangst met een map Spam en de knoppen Spam en Geen spam, optioneel Rspamd, en mailregels. Een eigen spamfilter dat per postvak leert van die knoppen (`src/mail/spam`), links die ergens anders heen gaan dan er staat gaan uit, en nepmail meld je met één knop. HTML-mail heeft geen scripts; externe afbeeldingen zijn standaard geblokkeerd. Mailprogramma's (Thunderbird, Apple Mail, Outlook, FairEmail) via IMAP (poort 993) en versturen via SMTP (poort 465), met een app-wachtwoord. Handtekening, een afwezigheidsbericht met einddatum (`src/mail/away.ts` beschrijft hoe het spam en maillussen voorkomt), mail later terugzien en uitnodigingen beantwoorden vanuit het bericht. |
| **Agenda en contacten** | Meerdere agenda's, terugkerende afspraken, herinneringen, `.ics` import/export, privé iCal-feed, contacten en CalDAV/CardDAV voor andere apps. Agenda's kunnen gedeeld worden. |
| **Foto's** | Upload, thumbnails, EXIF/GPS (ook de tijdzone, `src/photos/opnametijd.ts`), tijdlijn, favorieten, gedeelde albums, video's, ontdubbeling, kaart, handmatige tags, de datum van veel foto's tegelijk wijzigen en lokale tekstherkenning. |
| **Bestanden** | Mappen, uploaden (ook hele mappen vanaf je computer), zoeken, verplaatsen en een prullenbak die na 30 dagen leeg gaat. Oude versies van een bestand blijven 30 dagen en zet je zo terug. Per map (en per label of map in je mail) kies je hoe lang iets blijft: wat eroverheen is komt op een lijst en gaat pas na je ja weg. Vastzetten tot een datum kan ook, bijvoorbeeld je administratie zeven jaar. Foto's, video's, muziek, tekst en pdf's bekijk je in de app. Offline bewaren wat je kiest, of een hele map downloaden als zipbestand. Papier scannen met je telefoon: de foto wordt rechtgezet en bewaard als pdf waarin je kunt zoeken (de tekst herkent je eigen server). Delen met iemand in je cloud, of met een link die verloopt en een wachtwoord kan hebben (staat uit tot de eigenaar het aanzet). Met een andere link laat je iemand juist bestanden in een map van je zetten. Met [het programma voor je computer](computer/LEESMIJ.md) blijven mappen op Windows, Mac of Linux gelijk met je cloud, ook zonder verbinding. Of als netwerkmap, zonder iets te installeren (WebDAV, `/dav/files/`, met een eigen app-wachtwoord). |
| **Taken en notities** | Takenlijsten met datum, herhaling en een herinnering op je telefoon, en notities. Allebei te delen met iemand in je cloud, om te bekijken of samen te wijzigen. Heb je met iemand dezelfde notitie open, dan zie je elkaar typen; eerdere versies zet je terug. Het beginscherm *Vandaag* zet je afspraken, taken en nieuwe mail bij elkaar. |
| **Chat** | Berichten sturen aan iemand in je cloud, met meer mensen, met een groep, of over een gedeeld bestand, een klant of een project; een gast alleen als je die er zelf bij zet. Foto's en bestanden uit je cloud meesturen, alles doorzoeken, een taak of afspraak van een bericht maken, en nalezen en schrijven zonder verbinding. In de app opent alleen wie in een gesprek zit het, de eigenaar dus ook niet ([TRUST.md](TRUST.md)). Hoe lang berichten blijven kiest de eigenaar bij Regels. Zelf aanzetten bij Meer (`src/chat`). |
| **Wiki** | Ruimtes met pagina's onder elkaar, voor kennis die blijft: hoe iets werkt, afspraken, verslagen. Schrijven met opmaak terwijl je typt (kopjes, lijsten, tabellen, vakken, foto's), ook samen tegelijk, met sjablonen, labels, reacties, eerdere versies en een prullenbak. Verwijzen naar een pagina, taak, notitie of bestand houdt zelf bij hoe het nu heet. Je deelt per ruimte, om te lezen of om mee te schrijven; de eigenaar van de cloud ziet andermans ruimtes niet in de app. Lezen, zoeken en doorschrijven kan ook zonder verbinding. Zelf aanzetten bij Meer (`src/wiki`). |
| **Kluis** | Voor gevoelige bestanden en notities: alles wordt op je eigen apparaat versleuteld en is op de server niet te openen. Bestanden en Kluis staan naast elkaar: je kiest zelf welke mappen en soorten documenten op slot horen, en zet alles met een paar tikken heen en weer. Met een *Wachtwoordkluis* en een *Authenticator* voor je inlogcodes, die alles overnemen uit René Tools, je browser, Bitwarden, KeePass en andere programma's. Zie [TRUST.md](TRUST.md#kluis). |
| **Overstappen** | Sleep je Google Takeout-zips in de browser: Google Drive (met je mappen, in Bestanden), foto's (met Google's metadata en albums), contacten, agenda's, notities, taken en mail (met labels) komen er in één keer in. Zo ook je foto's uit iCloud, met de zips van privacy.apple.com (datums, albums, favorieten en gedeelde albums). Hervat vanzelf na een verbroken verbinding. Of gebruik Google Drive of OneDrive en je cloud naast elkaar (*Google Drive bijhouden*, *OneDrive bijhouden*): je kiest mappen, soorten, een begindatum en een grens aan de grootte, en wat er nieuw is of verandert komt vanzelf binnen. Of je laat de bestanden bij die dienst staan en opent ze hier, zonder dat ze ruimte innemen (`src/gdrive/elders.ts`). Eenrichting en met alleen leesrechten. Bij Google Drive deel je de mappen in de Drive-app met het leesadres van je cloud. Bestanden van Dropbox, Nextcloud, STACK, Koofr, pCloud, kDrive, HiDrive, mailbox.org of een andere server met WebDAV houd je net zo bij (*Andere opslag bijhouden*, `src/gdrive/webdav.ts` en `dropbox.ts`). Agenda's, contacten en taken van Google, Microsoft (Outlook en To Do), iCloud, Nextcloud, Fastmail, GMX, mailbox.org, Posteo, Yahoo of een andere server met CalDAV en CardDAV houd je net zo bij (*Agenda en contacten bijhouden*, `src/bijhouden`). Agenda's en contacten van Google, Samsung en andere accounts op je telefoon haalt de Android-app vanzelf op, ook als ze later wijzigen en zonder dat je ergens inlogt (*Instellingen, Telefoon*). Bij OneDrive, Outlook, Dropbox en Nextcloud log je alleen in; Eigen Cloud zelf wordt bij Microsoft en Dropbox één keer aangemeld (`src/koppelingen/apps.ts`). Een lijst uit Outlook, Google of Excel (csv) lees je in bij Contacten. Bij *Waar kom je vandaan?* zie je per dienst wat er mee kan en hoe. |
| **Andere clouds** | Een agenda, takenlijst, map, bestand of album delen met iemand die een eigen cloud heeft: jij geeft een link, de ander plakt hem in de eigen cloud, en daarna kies je per ding wat je deelt. Mappen en albums blijven bij de eigenaar staan en openen bij de ander, ook om samen in te werken. Intrekken werkt meteen (`src/verbonden`, naar Open Cloud Mesh). Met iemand die Nextcloud heeft deel je mappen en bestanden. |
| **Gezondheid** | Controleert elk kwartier je DNS, mailbeveiliging (SPF, DKIM, DMARC, reverse DNS), certificaat, back-ups en servers. Repareert wat kan zelf, en mailt je anders wat er moet gebeuren. |
| **Bewaking en onderhoud** | In de app bij Instellingen, Mijn cloud, Onderhoud en back-ups, voor de eigenaar: hoe druk processor, geheugen en schijf het hebben (met verloop over 24 uur en 30 dagen), hoeveel procent van de tijd je cloud werkte en wanneer hij weg was, hoe ver een update is, wat er op de achtergrond loopt, wat je cloud zelf mag doen, en knoppen voor een back-up, een back-uptest, bijwerken en opnieuw starten. Je telefoon waarschuwt als je cloud langer dan een half uur niet te bereiken is (`src/bewaking.ts`). |
| **Virusscanner** | Kijkt bijlagen, bestanden via een ontvanglink en uploads na op de server zelf; er gaat nooit een bestand naar een ander (`src/virus`). Een lichte controle op elke server (programma's die zich voordoen als een document, macro's, zipbestanden met een wachtwoord) en ClamAV op een server met minstens 4 GB geheugen. Wat besmet is gaat op slot tot de eigenaar het eraf haalt. In te stellen bij Mijn cloud, Veiligheid en toegang. |
| **Ineens veel veranderd** | Gaat er in een uur veel weg of verandert er veel (standaard vanaf 300 dingen, te kiezen bij Regels), dan hoor je dat en zet je alles in één keer terug. Maakt een computer of een gekoppelde map je bestanden onleesbaar, dan houdt je cloud die tegen tot jij kiest wat er moet gebeuren (`src/ineens`). In de app bij Instellingen, Beveiliging. |
| **Compliance** | In de app bij Instellingen, Mijn cloud, Veiligheid en toegang: per onderwerp hoe je cloud ervoor staat bij een controle voor de AVG, ISO 27001, NEN 7510 en andere normen, wat hij zelf meet en wat jij vastlegt. Met een risicolijst, een register van verwerkingen, voorvallen en datalekken, leveranciers, en een dossier voor de auditor. Een certificaat is het niet: dat krijgt een organisatie. Zie [COMPLIANCE.md](COMPLIANCE.md) (`src/compliance`). |
| **Assistent** | Je eigen AI: vragen over je agenda, taken, mail, notities, contacten, bestanden en foto's, of over hoe de app werkt, met de bronnen erbij. Het taalmodel draait op je eigen server of, in de app, op je telefoon; er gaat niets naar een AI-dienst. Hij leest alleen: een opdracht als "zet morgen 15 uur tandarts in mijn agenda" voer je zelf uit met één tik. Staat uit tot je een model kiest. Een server met 1 kern en 2 GB kan alleen het kleinste model aan; zie [motor/LEESMIJ.md](motor/LEESMIJ.md). |
| **Tijdmachine** | Kies een moment in het verleden en zet per ongeluk verwijderde of veranderde mails, afspraken, foto's en bestanden terug. |
| **Kosten** | In de app bij Instellingen, Mijn cloud: wat de cloud per maand kost, het deel van elke gebruiker, verbruik en tegoed bij UpCloud, en budgetten met een waarschuwing vooraf. |
| **Beheerconsole** | Installatie-assistent op je eigen computer of je telefoon: kluis met je sleutels, opslag en servers koppelen (met live prijzen), domein, mail, en daarna een overzicht met kaart, wekken, slapen en herstellen, en *Kosten*: een schatting per aanbieder en in totaal per maand (servers en opslag; slapend alleen opslag), met een budget waarboven je een melding per mail krijgt. |
| **Naast Gmail** | Proefperiode *naast Gmail* (je mail komt nog bij Gmail binnen en wordt elke paar minuten opgehaald) of *Gmail als vangnet* na het overstappen. Instellingen → Gmail. |
| **Mailprogramma's** | Je mail ook in Outlook, Thunderbird of Apple Mail (Instellingen van Mail → Mailprogramma's): een eigen wachtwoord per programma en een paar stappen. Outlook en Thunderbird vinden de servers zelf zodra `autodiscover.` en `autoconfig.` van je domein naar je cloud wijzen (`src/mailprogramma`); beheert de cloud je DNS, dan zet hij die namen er zelf in |
| **Mail kopiëren** | Je bestaande mail doorlopend naar je eigen cloud kopiëren, zonder dat er in het andere postvak iets verandert: Gmail (Instellingen → Gmail) en Microsoft, iCloud, Yahoo, KPN, Ziggo, Fastmail, GMX of elke andere aanbieder met IMAP (Instellingen → Andere mail kopiëren). Je kiest de periode en de map; nieuwste mail eerst (`src/mail/ophalen.ts`). Microsoft laat alleen aangemelde apps bij mail: maak één keer een registratie in [Microsoft Entra](https://entra.microsoft.com) (accounttype 'Any Entra ID Tenant + Personal Microsoft accounts', 'Allow public client flows' aan) en vul het Application (client) ID in het scherm in, of zet het als `MICROSOFT_APP_ID` op de server. Daar is een Azure-account voor nodig. |
| **Bijwerken** | Servers werken zichzelf vanzelf bij naar de nieuwste versie, één voor één, en zetten zichzelf terug als de nieuwe versie niet goed opstart. Zie [CLUSTER.md](CLUSTER.md#bijwerken-naar-een-nieuwe-versie). |
| **Android-app** | Alles van de webapp, plus automatische foto-back-up, je agenda in de agenda-app van je telefoon, meldingen bij nieuwe mail of problemen, *Delen → Eigen Cloud*, en de beheerconsole met vingerafdruk-ontgrendeling. Zonder Google-diensten. Zie [android/README.md](android/README.md). |

> Het eerdere Lovable-project uit deze repository staat bewaard in de branch `archief/lovable`.

Techniek: Node.js 26 + TypeScript, Fastify, SQLite (één bestand, makkelijk te back-uppen), sharp/ffmpeg, Caddy voor automatische HTTPS. Webapp werkt op telefoon en is als app op je startscherm te zetten.

---

## Snel starten

**Wat je nodig hebt**
- Een eigen domeinnaam (bijvoorbeeld bij een Nederlandse registrar).
- Een account bij één of meer aanbieders: [Scaleway](https://console.scaleway.com) (Amsterdam), [Hetzner](https://console.hetzner.com) (Duitsland/Finland), [UpCloud](https://hub.upcloud.com), [Exoscale](https://portal.exoscale.com) (Zwitserland, Duitsland, Oostenrijk) of [OVHcloud](https://www.ovhcloud.com/nl/public-cloud/) (Frankrijk, Duitsland, Polen). AWS, Azure en Google Cloud kunnen ook, met hun datacenters in de EU; dat zijn Amerikaanse bedrijven. Bij dezelfde aanbieders koop je ook de opslag voor back-ups. Welke aanbieder wat kan, en hoe je er zelf een toevoegt: [PROVIDERS.md](PROVIDERS.md).
- Een gratis account bij [deSEC](https://desec.io) voor DNS (aanbevolen).
- Optioneel: een mail-relay (Scaleway TEM of Brevo), en een e-mailadres buiten je nieuwe domein voor meldingen.

**Zo start je**
1. Installeer [Node.js 26](https://nodejs.org) op je computer.
2. Pak deze map uit. Op Windows dubbelklik je **`beheer.cmd`**; op Mac/Linux draai je `npm install && npm run beheer`.
3. Je browser opent de beheerconsole. Volg de stappen:
   - **Jij en je domein** — domein, e-mailadres, inlogwachtwoord, meldadres en een wachtwoordzin voor de kluis.
   - **Herstelsleutel** — schrijf hem op of druk het herstelblad af.
   - **Opslag** — koppel een werkkopie en een back-up, bij voorkeur in twee landen. Buckets, versiebeheer en object-lock worden automatisch ingesteld.
   - **Servers** — koppel aanbieders; je kiest daarna *Alles in Nederland*, *Nederland en Duitsland* of *Spreid over Europa*, met de actuele maandprijs erbij.
   - **Domein** — de console zet het domein klaar bij deSEC en vertelt welke nameservers je bij je registrar invult.
   - **Mail versturen** — relay testen met een testbericht.
   - **Starten** — één klik. Binnen ±10 minuten draait je cloud op drie servers.
4. Open je cloud, ga naar **Instellingen → Importeren** en sleep je Takeout-bestanden erin.

**Liever niet zelf?** Kies op het eerste scherm *Een cloud die voor je geregeld wordt*. Je logt in met je e-mailadres, kiest je adres en je pakket, betaalt met iDEAL en bewaart je herstelsleutel. Je cloud start dan vanzelf.

**Waar draait je cloud?** Regel je het zelf, dan begin je met *één sleutel bij Scaleway*: je maakt een account, kopieert één API-sleutel, en de console zet opslag, servers en mail klaar. Wie aanbieders wil combineren kiest *Zelf per onderdeel*. In elke stap kun je terug, of opnieuw beginnen (desgewenst ruimt de console dan ook op wat al bij de aanbieder is aangemaakt).

**Geen domein of accounts?** Kies in de eerste stap *Gratis adres*: de console maakt dan zelf een gratis account bij [deSEC](https://desec.io) (open source, non-profit) met een naam als `vanes.dedyn.io` — je typt alleen een plaatje over en klikt op de link in je mail. Wil je niets zelf afsluiten, kies dan een abonnement bij de **Eigen Cloud Dienst**: die regelt je domein, DNS, servers, opslag en mail-relay in één bedrag per maand, betaald met iDEAL. Je herstelsleutel blijft ook dan alleen bij jou. Zie [BROKER.md](BROKER.md) voor wie de dienst aanbiedt.

**Zelf iets bouwen op Eigen Cloud?** Apps, sleutels en seintjes staan in [BOUWEN.md](BOUWEN.md) (ook in het Engels).

**Liever vanaf je telefoon?** Installeer de [Android-app](android/README.md) en kies *Nieuwe Eigen Cloud opzetten*: dezelfde stappen, en je sleutels staan versleuteld op je telefoon (ontgrendelen met vingerafdruk).

Bewaar het bestand `~/.eigen-cloud/kluis.json` gerust in je back-up of synchronisatiemap: het is versleuteld met je wachtwoordzin. Op een andere computer of telefoon kies je in de console **Ik heb al een Eigen Cloud** en vul je je herstelsleutel en de gegevens van één opslag in (de bucketnaam mag je leeg laten; de console zoekt hem zelf). Heb je een abonnement bij de Eigen Cloud Dienst, dan is het nog eenvoudiger: **Herstellen via de Eigen Cloud Dienst** vraagt alleen je e-mailadres, de code uit de mail en je herstelsleutel.

**Abonnement beheren** doe je in de console zelf (paneel *Abonnement* op het overzicht): facturen bekijken en afdrukken, een andere bundel kiezen (je cloud krijgt meteen de nieuwe aantallen servers), je betaalmethode wijzigen, een mislukte incasso alsnog betalen, opzeggen of het opzeggen terugdraaien, en de verhuiscode van je domein opvragen. In de app opent de betaalpagina van Mollie in de app zelf en springt je bank-app vanzelf open.

**Overstappen naar een andere aanbieder** (of naar zelf beheren) doe je ook in het paneel *Abonnement*: kies
**Overstappen**, dan een aanbieder van de lijst of *Zelf beheren* (je eigen Scaleway-sleutel en een deSEC-token). De
console laat eerst zien wat er gebeurt en hoe lang je cloud ongeveer offline is. Bij een nieuwe aanbieder log je daar in,
kies je een bundel en betaal je; met **Nu overzetten** gaat je cloud slapen, gaan je gegevens versleuteld naar de nieuwe
opslag, wordt hij daar wakker en zegt de console je oude abonnement op. Je adres gaat mee: een gratis adres van de
adressendienst met de overdrachtscode, een eigen domein doordat je oude aanbieder de DNS vrijgeeft (gebruik je DNSSEC,
zet dan daarna de nieuwe DS-records bij je registrar), een domein dat via je oude aanbieder geregistreerd is met de
verhuiscode. Gaat er iets mis vóór je cloud bij de nieuwe plek draait, dan zet **Terug naar …** alles terug; de opslag
van je oude aanbieder blijft tot het einde onaangeroerd. Het overstappen gaat na een herstart van de console of de app
verder waar het was. Een gratis adres dat alleen bij je oude aanbieder hoort (`BROKER_FREE_ZONE`) kan niet mee.

**Zelf aanbieder worden?** Kies op het startscherm van de app of de console **Aanbieder worden** (in de console ook
bovenaan, op elk scherm). Een eigen cloud is daarvoor niet nodig: de console maakt dan een kluis alleen voor je Dienst
(wachtwoordzin en herstelsleutel, zoals bij een cloud). Vul je bedrijfsgegevens in, koppel je accounts (Scaleway, Mollie,
deSEC, mail), kies het adres en wie het in de DNS zet (je cloud, een DNS-aanbieder zoals deSEC, Scaleway, Hetzner,
Exoscale of OVHcloud, waarbij de console het record zelf zet en bijwerkt, of jijzelf), en de console zet je eigen Eigen
Cloud Dienst op een server bij de aanbieder en in de regio die je kiest (Scaleway, Hetzner, UpCloud, Exoscale of
OVHcloud; de back-ups mogen elders), met elk uur een versleutelde back-up en automatische updates.

Het eerste scherm is **Wat je nodig hebt**: per onderdeel (domein, DNS, server, Scaleway, Mollie, mail, deSEC, en
optioneel Openprovider en de gratis-adressendienst; plus voorwaarden en *Op de lijst*) of het geregeld is (✓, ! of ○),
wat het is, wat het ongeveer kost en een knop **Regelen**. Wat via een koppeling kan, doet de app: met één eigen
Scaleway-sleutel maakt hij een eigen sleutel met alleen de nodige rechten voor je Dienst (en gooit de jouwe weg), hij
maakt een deSEC-account, leest bij Mollie wat er nog aan moet, zet de mail van je Dienst bij Scaleway op (met de records
in je DNS), zet nameservers en DNSSEC goed en koopt een domein bij Openprovider (na je bevestiging, met de prijs), en zet
het IP-adres van je server op de lijst bij Openprovider. Een account openen (met je naam, betaalgegevens of een
ID-controle) doe je zelf; de app opent de juiste pagina en ziet daarna zelf dat het gelukt is. Dezelfde lijst staat later
in *Je dienst*, en bij de stap *Accounts* openen dezelfde hulpjes in een venster (bijv. **Nog geen deSEC-account? Laat de
app er een maken**). Een premium-domein (met een hogere prijs) koopt de app niet; dat doe je in het controlepaneel van
Openprovider. Bovenaan kies je **Zo gratis mogelijk beginnen** (een gratis adres `naam.dedyn.io` bij deSEC, een server op
starttegoed bij UpCloud of Exoscale, gratis mail via Scaleway; als het tegoed bijna op is verhuist de app je Dienst met
één tik naar de goedkoopste betaalde server) of **Standaard**; zie [BROKER.md](BROKER.md#gratis-beginnen).

Daarna is er één plek voor alles: **Je dienst** (op het startscherm van de app: *ESAPE beheren*, met de naam van je
Dienst). Overzicht (status, versie, klanten, omzet), Bedrijf, Accounts en sleutels, Adressendienst (ook de zonelimiet bij
deSEC), Server en back-ups (andere plek, DNS, hersteltest, opnieuw opzetten), Kosten en Updates regel je daar; Aanbod en
prijzen (ook waar de servers van elke bundel staan), Huisstijl, Medewerkers, Klanten, Hulpvragen en Berichten openen het
beheer van je Dienst meteen op die pagina. **Voorwaarden en privacy**: je Dienst host je voorwaarden, privacyverklaring en
verwerkersovereenkomst zelf; in het beheer maak je met één tik een voorbeeld uit je gegevens (geen juridisch advies: laat
het nakijken). **Op de lijst**: GitHub koppelen en *Aanmelden voor de lijst*; de app maakt het voorstel op GitHub. Wat je wijzigt en nog niet op je Dienst staat, zie je bovenaan, met **Wijzigingen
toepassen** (zonder nieuwe server). Een terminal is niet nodig. Beheerders van het project kunnen ook de
**gratis-adressendienst** laten meedraaien (zelfde server). Zie
[BROKER.md](BROKER.md#opzetten-vanuit-de-app-zonder-terminal) en [ADRESSEN.md](ADRESSEN.md).

**Welke aanbieder biedt de app aan?** De lijst `aanbieders.json` in deze repository. De regel met `"standaard": true`
(nu ESAPE) staat vooraan, maar alleen zolang die Dienst antwoordt; anders toont de app hem als *Nog niet beschikbaar* en
regel je het zelf. Zie [CONTRIBUTING.md](CONTRIBUTING.md#op-de-lijst-van-aanbieders).

**Bijwerken gaat vanzelf**: servers werken zichzelf rollend bij (zie [CLUSTER.md](CLUSTER.md)) en de Android-app haalt nieuwe versies op van ghcr.io, of van je eigen cloud als dat niet lukt.

Meer over hoe het cluster werkt: [CLUSTER.md](CLUSTER.md).

**Je eigen cloud vanuit GitHub opzetten** (voor de eigenaar van deze repository of een kopie): zie [MIJN-CLOUD.md](MIJN-CLOUD.md).

---

## Op een kastje thuis

Een kant-en-klaar bestand voor een Raspberry Pi of een kleine computer: op een kaartje zetten, met een netwerkkabel aansluiten op je
router (wifi werkt niet op het kastje), en openen met de app. Zonder aanbieder, domein of
opdrachten. De stappen staan op de [site](https://renevanes.github.io/own-cloud/kastje.html), hoe het werkt in [kastje/LEESMIJ.md](kastje/LEESMIJ.md).

## Handmatig: één losse server (voor gevorderden)

Wil je geen cluster maar één server die je zelf beheert, dan kan dat ook. Je mist dan automatische back-ups, de tijdmachine en zelfherstel.

### 1. Server bij Hetzner

1. Maak een Cloud-server: **CX23** of groter, Ubuntu 24.04, locatie Falkenstein/Nürnberg/Helsinki. Voor veel foto's: koppel een **Volume** (bijv. 500 GB) en zet `data/` daarop.
2. **Poort 25 openzetten:** Hetzner blokkeert uitgaande poort 25 standaard bij nieuwe accounts. Vraag na je eerste betaalde factuur via de Cloud Console een *"Request to unblock port 25"* aan. Tot die tijd: zet `SMTP_RELAY` (bijv. Amazon SES) in `.env`.
3. **Reverse DNS (PTR):** zet in de Cloud Console de reverse DNS van het IPv4-adres op `mail.jouwdomein.nl`. Zonder dit wordt je mail vaak als spam gezien.
4. Installeer Docker:
   ```bash
   curl -fsSL https://get.docker.com | sh
   ```

### 2. DNS-records

Vervang `jouwdomein.nl` en `1.2.3.4` door je eigen domein en server-IP:

| Type | Naam | Waarde |
|---|---|---|
| A | `cloud.jouwdomein.nl` | `1.2.3.4` |
| A | `mail.jouwdomein.nl` | `1.2.3.4` |
| MX | `jouwdomein.nl` | `10 mail.jouwdomein.nl` |
| TXT | `jouwdomein.nl` | `v=spf1 mx -all` *(met SES: `v=spf1 mx include:amazonses.com -all`)* |
| TXT | `eigen._domainkey.jouwdomein.nl` | *(output van stap 3 hieronder)* |
| TXT | `_dmarc.jouwdomein.nl` | `v=DMARC1; p=quarantine; rua=mailto:rene@jouwdomein.nl` |

### 3. Installeren

```bash
git clone <deze repo> eigen-cloud && cd eigen-cloud
cp .env.example .env
nano .env                                   # domein, adres, SESSION_SECRET en ICAL_TOKEN invullen (openssl rand -hex 32)
node scripts/dkim.mjs eigen jouwdomein.nl   # maakt DKIM-sleutel + toont het DNS-record
docker compose up -d --build
docker compose exec app node dist/setPassword.js   # je inlogwachtwoord instellen
```

Open `https://cloud.jouwdomein.nl` en log in. Caddy haalt automatisch certificaten op, en de mailserver pakt een nieuw certificaat binnen een minuut op.

Kijk bij Mijn cloud, Domein en mail, **Klaar voor mail naar buiten** na of alles goed staat (`src/mailklaar`): de handtekening, de versleuteling, je IP-adres en
je DNS. Er gaat dan geen bericht weg. Daar liggen ook de regels klaar voor MTA-STS (andere mailservers bezorgen alleen over een veilige verbinding bij jou) en
TLS-RPT (hun verslagen daarover). Pas daarna zet je mail naar buiten aan, bij Mailadres en verzenden. Test hem dan met
[mail-tester.com](https://www.mail-tester.com) en streef naar 10/10.

### 4. Je Google-data verhuizen

1. Ga naar [takeout.google.com](https://takeout.google.com), kies **Mail**, **Agenda** en **Google Foto's**, exporteer als `.zip` (kies 50 GB per bestand).
2. Zet de bestanden op de server (bijv. `scp` naar `~/takeout/`) en pak uit: `unzip '*.zip' -d ~/takeout/uitgepakt`
3. Importeer (kan uren duren bij grote archieven; opnieuw draaien is veilig, dubbelen worden overgeslagen):

```bash
T=~/takeout/uitgepakt/Takeout
docker compose run --rm -v $T:/takeout app node dist/import/cli.js gmail  "/takeout/Mail/All mail Including Spam and Trash.mbox"
docker compose run --rm -v $T:/takeout app node dist/import/cli.js agenda "/takeout/Calendar"
docker compose run --rm -v $T:/takeout app node dist/import/cli.js fotos  "/takeout/Google Photos"
```

> De mapnamen kunnen Nederlands zijn (bijv. `Agenda`, `Google Foto's`) — kijk even met `ls $T`.

4. **Overstappen:** zet daarna de MX-records om (stap 2). Zet in Gmail een doorsturing naar je nieuwe adres voor mensen die nog je oude adres gebruiken.

### 5. Op je telefoon

- **Android-app:** zie [android/README.md](android/README.md) — met foto-back-up, agenda in je telefoon en meldingen.
- **Webapp:** open `https://cloud.jouwdomein.nl` in Chrome → menu → *Toevoegen aan startscherm*.
- **Agenda in je telefoonagenda:** abonneer je op `https://cloud.jouwdomein.nl/ical/<ICAL_TOKEN>/agenda.ics` (bijv. met de app *ICSx⁵*). Afspraken maak je in de webapp; de feed is alleen-lezen.
- **API voor een eigen app** (bijv. een module in Rene's Tools): `POST /api/login` geeft een `token`; stuur daarna `Authorization: Bearer <token>` mee. Endpoints staan in `src/*/routes.ts`.

**Foutlogboek.** Loopt de app vast, dan staat onder **Instellingen → Hulp → Foutlogboek** wanneer en waar in de code. De app
bewaart dat op de telefoon en stuurt het naar je eigen cloud, nergens anders heen. E-mailadressen, webadressen, nummers en
bestandsnamen gaan er al op de telefoon uit. Iedereen ziet alleen zijn eigen telefoons; na 90 dagen verdwijnt een melding.
Nog geen cloud? Dan staat het logboek onder **Over Eigen Cloud**.

**Centraal logboek.** Bij **Mijn cloud → Onderhoud en back-ups → Centraal logboek** staat op volgorde van tijd wat al je servers, de taken op de achtergrond
en de app melden. Ook van een server die uitviel lees je wat hij het laatst liet weten. Alles blijft in je eigen cloud.

### 6. Back-ups

Alles staat in `data/`. Simpelste aanpak: Hetzner **Storage Box** + dagelijkse `restic`- of `borg`-back-up van `data/`. Maak voor de database een consistente kopie:

```bash
sqlite3 data/eigen-cloud.sqlite ".backup data/backup.sqlite"
```

## 7. Ontwikkelen

```bash
npm install
npm run set-password
npm run dev          # http://localhost:3000, SMTP op poort 2525
npm run beheer       # beheerconsole op http://localhost:4000 (CONSOLE_HOST=0.0.0.0: ook te openen op je eigen netwerk, via het IP-adres;
                     # CONSOLE_NAAM=console.voorbeeld.nl: ook onder een eigen naam)
npm run dienst       # de Eigen Cloud Dienst van een aanbieder, zie BROKER.md (aanbieders zetten hem op vanuit de app)
npm run adressen     # de gratis-adressendienst, zie ADRESSEN.md
npm test             # mail, agenda, foto's, import, instellingen, gezondheid, versleuteling, Gmail,
                     # replicatie, aanbieders, cluster end-to-end en de console end-to-end
android/core/test.sh # Java-kern van de Android-app: de kluis, Gmail, agenda, en een verdwenen cloud terughalen
android/compile-check.sh  # app-code compileren tegen de Android-API (zonder Android Studio)
```

## Versies

Eén versienummer voor de app en de servers, en bij elke wijziging omhoog: 1.1, 1.2, … Wat er per versie nieuw is
staat in [changelog.json](changelog.json); de app toont het na een update. Elke versie heeft een eigen
[release](https://github.com/renevanes/own-cloud/releases) met de APK. Werkwijze: `scripts/wijziging.sh "wat er veranderd is"`
en daarna `scripts/publish.sh`, of een pull request. Meerdere agents (Claude, Codex, …) en mensen kunnen dat tegelijk
doen zonder te botsen; zie [AGENTS.md](AGENTS.md).

## Gezin en extra gebruikers

Account biedt passkeys (inloggen met de vingerafdruk, het gezicht of de pincode van je telefoon of computer, zonder wachtwoord), inloggen op de computer goedkeuren in de Eigen Cloud-app (getal overtypen en vingerafdruk), een authenticator, herstelcodes, apparaatbeheer en aparte sync-wachtwoorden.
Offline opslag is optioneel en alleen geschikt voor een vertrouwd apparaat. Met Export
download je je eigen gegevens en originelen, inclusief een controlelijst van alle bestanden. Het zipbestand zit standaard
op slot met een wachtwoord (AES-256).
Zie [de overgang en functies van 1.17](RELEASE-1.17.md) en [het toegangs- en versleutelingsmodel](TRUST.md).

Iedereen in je cloud heeft een eigen mailadres (`naam@jouwdomein`), wachtwoord, agenda's en foto's. Gebruikers zien
elkaars gegevens alleen als iemand zelf een agenda, album, map of bestand deelt en de ander dat aanneemt. Per gebruiker is in te stellen hoeveel opslag die krijgt. De eerste gebruiker is de eigenaar: die beheert de cloud. Hij voegt onder **Instellingen → Gebruikers** mensen toe (met
een eerste wachtwoord of een uitnodigingslink), zet wachtwoorden opnieuw, schakelt iemand uit of verwijdert iemand
met al zijn gegevens. Servers, domein, mailinstellingen en Gmail-koppeling blijven bij de eigenaar. De eigenaar is ook gewoon gebruiker, met zijn eigen mail, agenda en foto's, en ziet niet wat een ander bewaart tenzij diegene het zelf deelt.

Een gebruiker kan een rol krijgen: betaler, controleur, administratie of technisch beheerder. Een rol is een stuk beheer, nooit het hele eigenaarschap, en nooit toegang tot de mail van een ander. Noodhulp, de beheerder van een groep en een ouder in een gezin staan daar los van. Het woord beheerder hoort alleen bij zo'n stuk, nooit bij de eigenaar zelf. Het verschil met een aanbieder en een consument staat in [ROLLEN.md](ROLLEN.md). Het maximum komt
uit de instelling `max_users` (leeg of 0 = onbeperkt). Mail naar onbekende adressen op je domein komt zoals altijd
bij de eigenaar binnen. Hoe dit met het cluster samengaat staat in [CLUSTER.md](CLUSTER.md#meerdere-gebruikers-schema-en-rollende-updates).

## Meerdere servers, verhuizen en slapen

Zie **[CLUSTER.md](CLUSTER.md)**: Eigen Cloud als cluster over meerdere aanbieders, met failover, zelfherstel, versleutelde back-ups (ook naar een tijdstip), verhuizen, en slapen/wekken.

## Nog niet ingebouwd (logische volgende stappen)

- **Live-test bij de aanbieders** — de koppelingen met Hetzner, Scaleway, Exoscale, OVHcloud, AWS, Azure en Google Cloud volgen hun API-documentatie maar zijn nog niet tegen echte accounts gedraaid (zie [PROVIDERS.md](PROVIDERS.md) wat per aanbieder nog onzeker is). De console test inloggen en prijzen ophalen meteen bij het koppelen.
- **iPhone-app** — nog geen eigen app. Wel een iPhone-profiel (Account → Beveiliging) dat mail, agenda, contacten en de webapp in één keer op een iPhone of iPad zet.

## Licentie

Eigen Cloud is vrije software onder de [GNU Affero General Public License, versie 3](LICENSE) (`AGPL-3.0-only`). Je mag het
gebruiken, bekijken, aanpassen en doorgeven. Geef je een aangepaste versie door, of laat je anderen een aangepaste versie via
internet gebruiken, dan moet je hun ook de broncode van jouw versie geven, onder dezelfde licentie. Pas dan ook het adres achter
*Broncode en licentie* (webapp en beheer van de Dienst) aan. Er is geen garantie.

Onderdelen van anderen houden hun eigen licentie: `kern/` is GPL-3.0-or-later (zie [kern/LEESMIJ.md](kern/LEESMIJ.md)), en de
teksten bij de motor, het lettertype en de pdf-lezer staan in `motor/licenties/`, `web/fonts/OFL.txt` en `web/pdf/LICENSE.txt`. Samen typen gebruikt Yjs (MIT, `web/yjs/LICENSE.txt`). De Wachtwoordkluis en
Authenticator gebruiken jsQR (Apache-2.0), qrcode en hash-wasm (MIT), zie `web/kluis/hulp/LICENTIES.txt`. De plaatsnamen bij de kaart
komen van GeoNames (CC BY 4.0, `web/kaart/LICENTIE.txt`).
De namen en het logo van aanbieders vallen niet onder deze licentie.
