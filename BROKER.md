# Eigen Cloud Dienst

De Eigen Cloud Dienst (in de code: de *broker*, `src/broker/`) is de betaalde variant van Eigen Cloud.
De klant betaalt één bedrag per maand aan jou. Jij regelt daarvan alles wat geld kost:

- de **domeinnaam** (registreren of verhuizen via Openprovider),
- de **DNS** (bij deSEC, onder jouw deSEC-account),
- een **eigen Scaleway-project per klant**, met een sleutel die alleen in dat project werkt. Daarin draaien
  de servers, de opslag (Object Storage) en het versturen van mail (Transactional Email).

De beheerconsole of de app van de klant haalt daarna een **pakket** op met die sleutels en bouwt de cloud zelf.

## Wat de dienst wel en niet doet

**Wel:** inloggen met een code per mail, bundels tonen, domein controleren, betalen via Mollie (eerste
betaling met iDEAL, daarna elke maand automatisch), alles klaarzetten, het pakket bewaren, de DNS-proxy,
een bewaker op het aantal servers, facturen, en alles rond het abonnement dat de klant zelf in de app regelt:
bundel wisselen, betaalmethode wijzigen, een mislukte betaling alsnog betalen, opzeggen en dat weer
terugdraaien, en de verhuiscode van de domeinnaam opvragen.

**Niet:** de dienst bouwt het cluster niet en kan niet in de gegevens van de klant kijken.
De **hoofdsleutel** van de klant (die alle gegevens versleutelt) wordt op het apparaat van de klant
gemaakt en komt nooit bij de dienst. De dienst levert alleen de accounts eromheen.

**Meenemen:** een klant kan altijd vertrekken. De domeinnaam gaat met een verhuiscode (die de klant zelf in de
app opvraagt) naar een andere registrar, de DNS-records zijn gewone records, en de gegevens staan versleuteld in opslag waar de klant
met zijn eigen hoofdsleutel bij kan. Verhuizen naar eigen accounts gaat met de gewone beheerconsole:
nieuwe aanbieders koppelen en de servers laten verhuizen.

## Geldstromen

```
klant ──(Mollie: eerste betaling + maandelijkse SEPA-incasso)──▶ jij
jij ──▶ Scaleway       (servers, opslag, mail van alle klantprojecten: één factuur voor je organisatie)
jij ──▶ Openprovider   (domeinnamen, van je reseller-tegoed)
jij ──▶ deSEC          (gratis; een vrijwillige donatie is netjes)
```

Wat een klant echt kost, staat bij "Bundels" en in het beheer bij Kosten. Zet je prijs daar ruim boven: je draagt het risico op
wanbetaling, de btw en je eigen tijd.

## Veiligheid

- **Per klant een eigen Scaleway-project.** De IAM-applicatie van de klant heeft een policy die alléén voor
  dat project geldt (`SCW_PERMISSION_SETS`). Met die sleutel kan de klant (of iemand die de sleutel steelt)
  niets in andere projecten en niets aan je organisatie of facturatie.
- **De hoofdsleutel van de klant komt nooit bij de dienst.** Alles in de opslag is daarmee versleuteld.
- **DNS-proxy.** Het cluster krijgt geen deSEC-token van jouw account. Het krijgt een eigen token dat
  alleen werkt via `https://<dienst>/v1/desec/…` en alleen voor zijn eigen zone (alleen `rrsets`; de zone
  zelf weggooien kan niet). De dienst stuurt het verzoek met zijn eigen deSEC-token door.
- **Eén domein, één klant.** Alle zones staan in hetzelfde deSEC-account en alle domeinen in hetzelfde tegoed bij Openprovider. Een
  domeinnaam (of een deel ervan) die al bij een andere klant hoort, kan daarom niet nog eens besteld of overgenomen worden (`src/broker/eigendom.ts`).
- **Certificaten.** Caddy op de servers kan het proxy-adres niet gebruiken (de deSEC-module heeft desec.io
  vast ingebouwd). Daarom spreekt de dienst ook het acme-dns-protocol: `POST /v1/acme-dns/update` met het
  ordernummer en het DNS-token. Dat kan alleen het TXT-record `_acme.<domein>` zetten (de laatste twee
  waarden); `_acme-challenge.cloud` en `_acme-challenge.mail` wijzen daar met een CNAME naartoe.
- **Geheimen versleuteld opgeslagen.** De Scaleway-sleutel, het DNS-token, het pakket, de houdergegevens
  en een verhuiscode staan met AES-256-GCM versleuteld in de database. De sleutel staat in `BROKER_SECRET`
  of anders in `<datamap>/geheim.key` (alleen leesbaar voor de eigenaar). Inlogcodes en sessietokens
  staan alleen als hash opgeslagen.
- **Wat als de dienst gehackt wordt?** Dan kan een aanvaller met jouw organisatiesleutels bij Scaleway,
  Openprovider en deSEC: servers en buckets van klanten weggooien of uitzetten, DNS omleggen, domeinen
  verhuizen, en de projectsleutels uit het pakket lezen. De **opslag en back-ups van klanten** kan hij niet lezen:
  die zijn versleuteld met hun hoofdsleutel. Maar wie de accounts van de servers heeft, kan een draaiende server overnemen en
  daar wel bij de inhoud (TRUST.md). De back-ups staan met object-lock 30 dagen vast.
  Bescherm de dienst dus goed: eigen server, alleen poort 443 open, updates, 2FA op alle accounts,
  en een aparte API-sleutel voor de dienst (niet je eigen beheerderssleutel).
- **Mollie-webhook.** De dienst gelooft de webhook nooit: hij haalt de status altijd zelf op bij Mollie.

## Opzetten

**Gewoon: vanuit de app**, zonder terminal: *Aanbieder worden* in de console of de app (zie
[Opzetten vanuit de app](#opzetten-vanuit-de-app-zonder-terminal)). Daarna doe je alles in de app: instellingen wijzigen
met **Wijzigingen toepassen**, de rest in het beheer van je Dienst (`/beheer`, in de app: **Beheer openen**). De stappen
en variabelen hieronder zijn voor wie de Dienst zelf met Docker draait; ze laten ook zien wat de app voor je regelt.

### 1. Accounts

| Wat | Waar | Nodig |
|---|---|---|
| Mollie | mollie.com | Bedrijfsaccount, iDEAL en SEPA-incasso aan. Gebruik eerst een `test_`-sleutel. |
| Openprovider | openprovider.com | Reseller-account met tegoed. API-gebruiker met wachtwoord; zet het IP-adres van je server op de lijst. |
| deSEC | desec.io | Account met een token dat zones mag aanmaken (geen beperking op één domein). |
| Scaleway | console.scaleway.com | Organisatie. *Vanuit de app: plak één eigen sleutel, de app maakt de rest (zie Wat je nodig hebt).* Met de hand: maak een IAM-applicatie "eigen-cloud-dienst" met (voor de hele organisatie) `ProjectManager`, `IAMManager`, `InstancesFullAccess` (bewaker, opschorten) en `TransactionalEmailFullAccess`, en een API-sleutel daarvoor. Let op: met `IAMManager` kan deze sleutel zichzelf alle rechten geven; behandel hem als de sleutel van je organisatie. |
| Mail | je eigen domein | SMTP-adres voor inlogcodes en meldingen (bijv. Scaleway TEM van je eigen project). |

### 2. Omgevingsvariabelen

| Variabele | Standaard | Wat |
|---|---|---|
| `BROKER_DATA_DIR` | `./data-dienst` | Database, `geheim.key`, eventueel `bundles.json` |
| `BROKER_PORT` / `BROKER_HOST` | `4100` / `0.0.0.0` | Waar de dienst luistert |
| `BROKER_PUBLIC_URL` | `http://localhost:4100` | Openbaar adres, bijv. `https://dienst.jouwbedrijf.nl` (voor Mollie en de DNS-proxy in het pakket) |
| `BROKER_TRUST_PROXY` | `loopback,uniquelocal` | Welke proxy het IP-adres van de bezoeker mag doorgeven |
| `BROKER_SECRET` | — | 64 hex-tekens; anders wordt `geheim.key` gemaakt. **Bewaar een kopie veilig**: zonder deze sleutel zijn de pakketten niet meer te lezen |
| `BROKER_TERMS_URL`, `BROKER_PRIVACY_URL` | — | Eigen links naar je voorwaarden en privacyverklaring (in het beheer onder Huisstijl te overschrijven). Niet gezet: de pagina's die de Dienst zelf host (`/voorwaarden`, `/privacy`), zodra je ze in het beheer publiceert; zie *Voorwaarden, privacy en verwerkersovereenkomst* |
| `BROKER_HOSTING` | — | Waar de server van de Dienst staat, `<aanbieder> <regio>` (bijv. `scaleway nl-ams-1`; de app zet het). Alleen voor de subverwerkers in de voorbeeldteksten |
| `BROKER_FREE_ZONE` | uit | Domein van de dienst voor gratis adressen, bijv. `eigencloud.nl`: klanten kiezen dan alleen een naam (`vanes.eigencloud.nl`), zonder domein te kopen. Zie hieronder. Wordt genegeerd als `BROKER_ADRES_URL` is ingesteld |
| `BROKER_ADRES_URL` | uit (dan: uit de lijst) | Adres van de centrale **adressendienst**, bijv. `https://adressen.eigencloud.nl`. Gratis adressen komen dan uit de gedeelde zone van die dienst, zodat klanten hun adres houden als ze van aanbieder wisselen. Niet gezet: staat deze Dienst met zijn sleutel op de lijst, dan gebruikt hij vanzelf de adressendienst van de standaardregel (`adressen`). Zie hieronder en [ADRESSEN.md](ADRESSEN.md) |
| `BROKER_LIST_URL` | `https://raw.githubusercontent.com/renevanes/own-cloud/main/aanbieders.json` | De lijst van aanbieders, voor de adressendienst hierboven en *Op de lijst*. `uit` = niet kijken |
| `BROKER_ADRES_PUBLIEK`, `BROKER_BACKUP_ADRESSEN` | uit | Alleen als de adressendienst op dezelfde server draait (de app zet ze): zijn openbare adres (voor *Op de lijst* en het beheer) en zijn database (gaat mee in de back-up van de Dienst) |
| `BROKER_ENV_AT` | — | Wanneer de console dit bestand schreef (ms). Instellingen die later met *Wijzigingen toepassen* zijn gestuurd, gelden alleen als ze nieuwer zijn. Zie *Instellingen wijzigen zonder nieuwe server* |
| `MOLLIE_API_KEY` | — | `test_…` of `live_…` |
| `MOLLIE_API_URL` | `https://api.mollie.com/v2` | |
| `OPENPROVIDER_USERNAME`, `OPENPROVIDER_PASSWORD` | — | |
| `OPENPROVIDER_URL` | `https://api.openprovider.eu/v1beta` | |
| `DESEC_TOKEN` | — | |
| `DESEC_URL` | `https://desec.io/api/v1` | |
| `SCW_SECRET_KEY`, `SCW_ORGANIZATION_ID` | — | Sleutel van de dienst en je organisatie-id |
| `SCW_API_URL` | `https://api.scaleway.com` | |
| `UPCLOUD_TOKEN`, `HETZNER_TOKEN` | — | Optioneel: API-token van de Dienst bij UpCloud of Hetzner, voor bundels met servers daar (zie *Servers bij UpCloud en Hetzner*) |
| `OVH_APP_KEY`, `OVH_APP_SECRET`, `OVH_CONSUMER_KEY` | — | Optioneel: sleutels van de Dienst bij OVHcloud, voor bundels met servers daar (zie *Servers bij OVHcloud*). `OVH_LAND` (standaard `NL`) is de vestiging waar je account bij hoort |
| `UPCLOUD_API_URL`, `HETZNER_API_URL` | `https://api.upcloud.com/1.3`, `https://api.hetzner.cloud/v1` | |
| `SCW_PERMISSION_SETS` | `InstancesFullAccess,BlockStorageFullAccess,ObjectStorageFullAccess,TransactionalEmailFullAccess` | Rechten van de klantsleutel, alleen in het eigen project |
| `BROKER_SMTP_URL` | — | Bijv. `smtp://gebruiker:wachtwoord@smtp.tem.scaleway.com:587`, of `scwtem://<project-id>:<sleutel>@fr-par` voor Scaleway Transactional Email over HTTPS (voor een server die geen SMTP naar buiten toelaat, zie *Gratis beginnen*). Zonder: mails komen in het logboek (alleen voor ontwikkelen) |
| `BROKER_MAIL_FROM` | `Eigen Cloud Dienst <noreply@localhost>` | Afzender |
| `BROKER_ADMIN_EMAIL` | — | Krijgt meldingen (mislukt klaarzetten, incasso mislukt, te veel servers, opzeggingen) |
| `BROKER_LOOP_MS` | `30000` | Hoe vaak de achtergrondlus draait |
| `BROKER_GUARD_MS` | `3600000` | Hoe vaak de bewaker kijkt |
| `BROKER_ENFORCE` | uit | `1`: de bewaker zet de nieuwste extra servers ook echt uit |
| `BROKER_COMPANY_NAME` | — | **Nodig voor geldige facturen.** Je bedrijfsnaam. Zonder deze naam werken facturen wel, maar staat er "Bedrijfsgegevens ontbreken (stel BROKER_COMPANY_* in)" op, en bij het starten en bij `facturen` krijg je een waarschuwing |
| `BROKER_COMPANY_ADDRESS` | — | Adres, meerdere regels gescheiden door `\n`, bijv. `Blaak 10\n3011 TA Rotterdam` |
| `BROKER_COMPANY_KVK` | — | KvK-nummer |
| `BROKER_COMPANY_VAT` | — | Btw-identificatienummer, bijv. `NL001234567B01` |
| `BROKER_VAT_PERCENT` | `21` | Btw-percentage op de facturen (de prijzen van de bundels zijn inclusief btw) |
| `BROKER_OWNER_EMAIL` | — | Eerste **eigenaar** van het beheer (`/beheer`). Wordt bij het starten als medewerker aangemaakt (of krijgt de rol eigenaar). De app zet hier het e-mailadres uit de stap *Bedrijf*; meer eigenaren nodig je uit in het beheer (*Medewerkers*) |
| `BROKER_BRAND_NAME` | `Eigen Cloud Dienst` | Standaardnaam van je dienst in de app en in mails aan medewerkers; in het beheer (Huisstijl) te overschrijven |
| `BROKER_HEALTH_UNHEALTHY_MS` | `900000` (15 min) | Zo lang mag een cloud ongezond melden voordat de klant automatisch een bericht krijgt |
| `BROKER_HEALTH_SILENT_MS` | `21600000` (6 uur) | Zo lang mag een klare cloud (die zich al eens gemeld heeft) stil blijven voordat er automatisch een bericht komt |
| `BROKER_ENV_FILE` | — | Bestand met regels `NAAM=waarde` (letterlijk, zonder aanhalingstekens; `#` en lege regels tellen niet). Wat al in de omgeving staat gaat voor. De server die de app opzet gebruikt `/srv/dienst/dienst.env` |
| `BROKER_BACKUP_ENDPOINT`, `BROKER_BACKUP_REGION` (`fr-par`), `BROKER_BACKUP_BUCKET`, `BROKER_BACKUP_ACCESS_KEY`, `BROKER_BACKUP_SECRET_KEY` | uit | Eigen back-up van de Dienst naar een S3-bucket, zie *Back-up van de Dienst*. Alleen samen met `BROKER_SECRET` |
| `BROKER_BACKUP_EVERY_MS` | `3600000` | Hoe vaak de Dienst een back-up maakt |

### 3. Starten

Zonder Docker:

```bash
npm ci && npm run build
node dist/broker/main.js        # of tijdens ontwikkelen: npm run dienst
```

Met het bestaande Docker-image (dezelfde code, ander startcommando):

```bash
docker run -d --name dienst --restart unless-stopped \
  -v /srv/dienst:/data -e BROKER_DATA_DIR=/data --env-file /srv/dienst.env \
  -p 127.0.0.1:4100:4100 eigen-cloud:latest node dist/broker/main.js
```

Zet er een reverse proxy met HTTPS voor (bijv. Caddy: `dienst.jouwbedrijf.nl { reverse_proxy 127.0.0.1:4100 }`).
Mollie moet `https://dienst.jouwbedrijf.nl/v1/mollie/webhook` kunnen bereiken.

### 4. Gratis adressen (`BROKER_FREE_ZONE`)

Zo hoeft een nieuwe klant geen domein te kopen en geen houdergegevens in te vullen. Let op: met
`BROKER_FREE_ZONE` zijn de adressen van **jouw** Dienst; een klant die overstapt kan zijn adres niet meenemen.
Gebruik liever de centrale adressendienst (4b).

1. Neem een domein voor de dienst, bijvoorbeeld `eigencloud.nl`, en maak het bij deSEC aan (in hetzelfde account als `DESEC_TOKEN`).
2. Zet bij je registrar de nameservers van dat domein op `ns1.desec.io` en `ns2.desec.org` (en de DS-records van deSEC voor DNSSEC).
3. Zet `BROKER_FREE_ZONE=eigencloud.nl`.

Per klant maakt de dienst een eigen zone `naam.eigencloud.nl` bij deSEC (met een eigen DNS-token, net als bij een eigen domein) en zet in `eigencloud.nl` de verwijzing ernaartoe (NS en DS). Namen van 3 tot 32 tekens; een paar namen zijn gereserveerd (`www`, `mail`, `cloud`, `api`, `dienst`, …, zie `RESERVED_LABELS` in `src/broker/config.ts`). Let op: deSEC heeft een standaardlimiet op het aantal zones per account; vraag deSEC om een hogere limiet voordat je veel klanten hebt (in de app: *Je dienst → Adressendienst → Hogere zonelimiet aanvragen*). Na opzeggen en opruimen blijft de zone staan (naam bezet) tot je hem zelf weghaalt.

### 4b. Gratis adressen via de centrale adressendienst (`BROKER_ADRES_URL`)

Dit is de bedoelde manier (zie ROLLEN.md): de gratis adressen (`naam.eigencloud.nl`) zijn **gedeeld door alle
aanbieders** en worden uitgegeven door één centrale adressendienst (draait bij Rene, zie [ADRESSEN.md](ADRESSEN.md)).
Een klant houdt zijn adres als hij naar een andere aanbieder overstapt.

1. **Sleutel van je Dienst.** Bij de eerste start maakt de Dienst `aanbieder.key` in de datamap (Ed25519,
   alleen leesbaar voor de eigenaar). Je ziet hem in het beheer onder **Op de lijst**, in een kant-en-klare regel voor
   `aanbieders.json` (of met `dienst:cli -- sleutel`). De back-up van de Dienst neemt `aanbieder.key` mee; een nieuwe
   sleutel betekent een nieuw voorstel voor de lijst.
2. **Op de lijst.** In de app: **Je dienst → Op de lijst** → GitHub koppelen → *Aanmelden voor de lijst*: de app maakt het
   voorstel (pull request) op GitHub. Met de hand kan ook: in het beheer **Op de lijst** → *Hele lijst kopiëren* →
   *aanbieders.json openen op GitHub* → plakken → *Propose changes* (zie CONTRIBUTING.md). De `url` moet **precies** je `BROKER_PUBLIC_URL` zijn: zo herkent de
   adressendienst je verzoeken.
3. Niets meer: zodra de beheerders je regel hebben samengevoegd, vindt je Dienst de adressendienst zelf in de lijst
   (veld `adressen` op de standaardregel; hij kijkt bij het starten en elk uur). `BROKER_ADRES_URL` gaat altijd voor.

Wat er dan anders is:

- `GET /v1/info` geeft als `freeZone` de zone van de adressendienst; *vrij of bezet* vraagt de Dienst daar na.
- Bij het klaarzetten vraagt de Dienst de naam aan bij de adressendienst (stap *DNS-zone*). Die maakt de
  zone `naam.eigencloud.nl` in **zijn** deSEC-account (deSEC staat geen subzone in een ander account toe),
  zet de verwijzing (NS/DS) en geeft de Dienst een deSEC-token dat **alleen in die zone** mag schrijven.
  De stap *Je gratis adres aanzetten* hoeft dan niets meer te doen.
- Omdat de zone niet van jou is, gaat **alles wat de zone van de klant aanraakt** met dat token: de DNS-proxy
  (`/v1/desec/…`), acme-dns (certificaten) en de mailrecords (DKIM/DMARC) bij het klaarzetten. Je eigen
  `DESEC_TOKEN` wordt voor deze klanten niet gebruikt. Het token staat versleuteld bij de bestelling.
- **Overdrachtscode.** De adressendienst geeft bij elk adres een overdrachtscode (`ABCD-EFGH-JKLM-NPQR-STUV`)
  die **van de klant** is. Hij staat in het pakket (`kit.dns.transferCode`), dus de console of app van de
  klant bewaart hem. Wil de klant naar een andere aanbieder, dan bestelt hij daar een gratis adres met
  dezelfde naam én die code (`domain: {mode: "sub", name, transferCode}`). De nieuwe Dienst controleert de
  code vóór de betaling, en neemt het adres na betaling over: de adressendienst trekt het token van de oude
  aanbieder in, geeft de nieuwe een eigen token en een **nieuwe** code (de oude werkt dan niet meer). De
  records in de zone blijven staan; de cloud verhuist daarna met de gewone verhuisfunctie.
- **Opzeggen en opruimen** laat het adres bewust staan bij de adressendienst (op jouw naam): de klant kan
  het nog meenemen. Is dat niet meer nodig, dan geef je het terug in het beheer: bij de klant **Gratis adres
  teruggeven…** (of `dienst:cli -- adres-vrijgeven <id> --zeker`; alleen bij een opgezegde bestelling). De zone met alle
  records gaat dan weg; na 30 dagen kan iemand anders de naam krijgen. Is de klant al overgestapt, dan meldt
  dit dat het adres bij een andere aanbieder hoort en gebeurt er niets.
- Bestellingen die vóór het instellen van `BROKER_ADRES_URL` met `BROKER_FREE_ZONE` zijn gedaan, blijven
  zoals ze waren (eigen zone, eigen token); per bestelling is vastgelegd welke manier hij gebruikt.

### De lijst van aanbieders (`aanbieders.json`)

Een JSON-lijst in de repository; de app leest hem (om een aanbieder te kiezen) en de adressendienst ook (wie
gratis adressen mag aanvragen). Een aanbieder voegt zich toe met een pull request; de app maakt dat voor hem (zie
*Op de lijst via GitHub* hieronder).

```json
[
  {
    "naam": "Van Es Diensten",
    "url": "https://dienst.vanes.nl",
    "land": "NL",
    "contact": "hallo@vanes.nl",
    "omschrijving": "Eigen Cloud vanuit Rotterdam",
    "sleutel": "MCowBQYDK2VwAyEA…"
  }
]
```

| Veld | Nodig | Wat |
|---|---|---|
| `naam` | ja | Naam zoals de app hem toont |
| `url` | ja | Adres van de Dienst, precies `BROKER_PUBLIC_URL` (https) |
| `land`, `contact`, `omschrijving` | nee | Voor de app |
| `sleutel` | voor gratis adressen | Publieke Ed25519-sleutel van de Dienst (base64 SPKI), uit het beheer (*Op de lijst*). Zonder sleutel kan de aanbieder geen gratis adressen aanvragen |
| `wachtlijst` | nee | `true` als mensen zich bij deze aanbieder kunnen inschrijven: bij de prijzen op de openbare site staat dan de knop naar `<url>/wachtlijst` (alleen bij de regel met `standaard`). Staat vanzelf in de regel die *Op de lijst* maakt, zolang inschrijven open is |
| `standaard` | alleen beheerders | `true` op hooguit één regel: de standaardaanbieder van de app (zie hieronder) |
| `adressen` | alleen beheerders | Op de standaardregel: het adres van de centrale adressendienst |

De app kijkt bij elke aanbieder of hij antwoordt (`GET /v1/info`); wie niet antwoordt, staat er als *Nog niet
beschikbaar* bij en wordt nooit vanzelf gekozen (zie CONTRIBUTING.md).

### 5. De app laten weten waar de dienst staat

De regel met `"standaard": true` in `aanbieders.json` (door de beheerders gezet; nu ESAPE, `https://dienst.esape.nl`) is
de eerste keuze in de app en de console ("Een cloud die voor je geregeld wordt"), **zodra die Dienst antwoordt**. Daarvoor is geen nieuwe
versie van de app nodig: de app leest de lijst van GitHub (met de lijst uit de app als reserve). Antwoordt hij niet, dan
zien nieuwe gebruikers de andere aanbieders en de routes om het zelf te regelen.

Een vaste standaard in een eigen bouw van de app kan nog: het bestand `DIENST_URL` in de repository of de
GitHub-variabele `EIGEN_DIENST_URL`. Die gaat voor de lijst.

Maak dagelijks een back-up van de datamap (de database `dienst.sqlite` met `sqlite3 dienst.sqlite ".backup …"`)
en bewaar `BROKER_SECRET` / `geheim.key` en `aanbieder.key` apart. Of laat de Dienst het zelf doen met `BROKER_BACKUP_*`
(zie *Back-up van de Dienst*); dat gebeurt vanzelf als je de Dienst vanuit de app opzet.

## Opzetten vanuit de app (zonder terminal)

In de beheerconsole (computer of app) zet je je eigen Dienst op. De ingang **Aanbieder worden** staat op het startscherm
van de app, op het eerste scherm van de console en bovenaan elk scherm van de console (route `#aanbieder`, ook als link;
de app opent de console daar met `openConsoleAt("#aanbieder")`). Zodra je Dienst draait heet hij **<naam> beheren**.

**Zonder eigen cloud.** Heb je nog geen kluis, dan maakt *Aanbieder worden* er een alleen voor de Dienst
(`POST /api/setup/aanbieder {passphrase}`, vlag `console.alleenDienst`): wachtwoordzin en herstelsleutel (bevestigen
zoals bij een cloud), geen cloudstappen. De herstelkopie van de kluis gaat dan (versleuteld met de herstelsleutel) naar
de back-upbucket van de Dienst als `admin-config.enc` en `kluis.enc`; herstellen op een ander toestel met *Ik heb al een Eigen Cloud*
en je herstelblad (daar staat ook de toegang tot die opslag op). Later toch een cloud: `POST /api/setup/cloud` (de stap *Jij en je adres*
zonder nieuwe kluis). *Opnieuw beginnen* in de cloudassistent wist een kluis met een Dienst niet (409).

De console doet wat hierboven met de hand staat. Vijf stappen, met Vorige/Volgende:

1. **Bedrijf**: naam, adres, KvK, btw-nummer (voor de facturen, `BROKER_COMPANY_*`), het e-mailadres van de eigenaar
   (`BROKER_OWNER_EMAIL`; die krijgt de eerste inlogcode voor `/beheer`), het btw-percentage (`BROKER_VAT_PERCENT`,
   standaard 21) en of de bewaker extra servers echt uitzet (`BROKER_ENFORCE`).
2. **Accounts**, elk meteen gecontroleerd: Scaleway (geheime sleutel + organisatie-ID; `GET /account/v3/projects`;
   daarmee zet de Dienst de clouds van klanten op, `SCW_*` in `src/broker/provision.ts`; de server van de Dienst zelf
   hoeft niet bij Scaleway),
   Mollie (`GET /v2/methods`), deSEC (`GET /domains/`), de mailserver (SMTP: inloggen; leeg = de relay van je eigen
   cloud, afzender `noreply@<je domein>`), en optioneel Openprovider (inloggen; houdt niet tegen, want Openprovider kijkt
   ook naar het IP-adres) en de adressendienst (`BROKER_ADRES_URL`).
3. **Adres**: standaard `https://dienst.<je domein>` (zonder cloud vul je het zelf in). Daarna: **wie zet het in de
   DNS?** (`POST /api/aanbieder/dns {provider, zone?, fields?}`):
   - `cloud`: je cloud zet het A-record (instelling `extra_dns`, ook met A/AAAA; een lege waarde haalt een record weg);
     alleen als het adres onder het domein van je draaiende cloud valt;
   - een DNS-aanbieder uit de registry (deSEC, Scaleway, Hetzner, Exoscale, OVHcloud): de console koppelt hem zelf
     (`dns.connect` van de adapter, live gecontroleerd; bij deSEC wordt de zone aangemaakt als die er nog niet is), met
     de zone (standaard het adres zonder het eerste deel, `dienst.esape.nl` → `esape.nl`) en inloggegevens (wat je
     invult, anders die van je cloud, van de server van de Dienst, of bij deSEC/Scaleway de sleutel bij Accounts). Bewaard
     onder `console.aanbieder.dns` (`{provider, zone, fields, set, nameservers}`); antwoorden bevatten alleen de namen van
     de velden. De console zet A/AAAA voor het adres (en de adressendienst, als die onder de zone valt) zelf met
     `setRecords` (TTL 300; deSEC rondt op naar een uur): bij opzetten, bij een ander IP-adres (de statuscontrole
     vergelijkt met `dns.set` en werkt alleen bij wat anders is; een fout blijft als `dns.error` staan en wordt opnieuw
     geprobeerd), en weghalen bij verwijderen of een andere keuze. Je cloud houdt zich er dan buiten (`aanbiederDns`
     geeft alleen nog lege waarden voor namen buiten die zone);
   - `handmatig`: je zet het record zelf; de console zegt na het opzetten welk. Optioneel (voor de beheerders van het project): **Ook de gratis-adressendienst draaien**, met de gedeelde
   zone, een deSEC-token van dat account (live gecontroleerd) en een eigen adres (standaard `adressen.<domein>`, ook
   door je cloud in de DNS gezet). Zie [ADRESSEN.md](ADRESSEN.md#opzetten-vanuit-de-app-aanbevolen).
4. **Server en back-ups**: de **server** bij elke aanbieder met servers uit de registry (Scaleway, Hetzner, UpCloud,
   Exoscale, OVHcloud; `src/cluster/adapters`). Na *Regio's en prijzen ophalen* (alleen lezen: inloggen met
   `Provider.list`, formaten met `fetchSizes`) zie je per regio het kleinste geschikte formaat (minstens 2 GB, zoals bij
   een cloud) met de live prijs. Inloggegevens: bij Scaleway de sleutel van stap 2; bij een andere aanbieder wat je cloud
   al heeft gekoppeld, of wat je hier invult (bewaard onder `console.aanbieder.keys`). De **back-ups** mogen bij een
   andere aanbieder: een gekoppelde S3-opslag van je cloud (met diens sleutels, een eigen bucket), of elke opslag uit de
   registry (regio en S3-sleutels; bij *Eigen opslag* ook het endpoint). Bij Scaleway zonder sleutels maakt de console
   er zelf een (zie hieronder). Zodra er back-ups zijn, ligt die plek vast; de server kan later wel naar een andere
   aanbieder of regio (*Opnieuw opzetten*).
5. **Opzetten**:
   - alleen als de server of de back-ups (zonder eigen sleutels) bij Scaleway komen: een project `eigen-cloud-dienst`;
   - back-ups bij Scaleway zonder eigen sleutels: een **eigen sleutel voor de back-ups**, IAM-applicatie
     `eigen-cloud-dienst-backup` met alleen `ObjectStorageFullAccess` in dat project (net als de projectsleutels van
     klanten). De organisatiesleutel zelf gaat ook naar de server (de Dienst heeft hem nodig om klantprojecten te maken),
     maar de back-ups hangen er niet van af;
   - een **bucket** op de gekozen plek (`<cluster>-dienst-backup-<willekeurig>`) met versiebeheer en 30 dagen object-lock;
   - een **server** in de gekozen regio (`Provider.create` van de adapter, cluster-label `eigen-cloud-dienst`) met
     cloud-init (`dienstUserData` in `src/cluster/cloudinit.ts`): Docker, het
     image van je cloud met `node dist/broker/main.js`, `/srv/dienst/dienst.env` (0600) met alle instellingen
     (`BROKER_*`, `MOLLIE_API_KEY`, `DESEC_TOKEN`, `SCW_*`, `OPENPROVIDER_*`, `BROKER_BACKUP_*`, `BROKER_SECRET`),
     de datamap `/srv/dienst/data`, en Caddy (het `eigen-caddy`-image) met HTTPS via HTTP-01. Met de adressendienst ook
     `/srv/dienst/adressen.env`, een tweede container met hetzelfde image (`node dist/adressen/main.js`, die de updater
     meeneemt) en een tweede hostnaam bij Caddy; zie ADRESSEN.md. Het script blijft ruim onder de 32 KiB (Hetzner).

   De console maakt `BROKER_SECRET` (64 hex) zelf en bewaart hem in je kluis (en dus versleuteld in de herstelkopie in je
   opslag). Let op: anders dan bij een cloud staan de geheimen hier wél in de user-data. De server is alleen van jou,
   en zodra de Dienst bereikbaar is haalt de console de user-data weg als de aanbieder dat via de API kan
   (`Provider.clearUserData`; nu alleen Scaleway: `DELETE …/user_data/cloud-init`). Bij de andere aanbieders blijft het
   script bij de aanbieder staan (⚠️ niet nagegaan of hun API het later nog teruggeeft).

   DNS voor `dienst.<je domein>` loopt via de DNS-koppeling van je cloud (elke DNS-adapter, of je zet het record zelf);
   mail versturen via de mailserver van stap 2 (standaard de relay van je cloud). Geen van beide hangt af van waar de
   server staat.

Daarna: **Je dienst** (`#aanbieder/<onderdeel>`), één plek voor alles. `GET /api/aanbieder` geeft `hub`: de onderdelen in
vaste volgorde met `waar` (`console` = in je kluis, `dienst` = in de database van de Dienst, `beide`), een `link` naar
het beheer op die pagina (`https://dienst.x.nl/beheer#/klanten`) en `pending` (nog niet toegepast):

| Onderdeel | Waar | Wat |
|---|---|---|
| Overzicht | console | Status (bereikbaar, versie, back-up, DNS, adressendienst) en kerncijfers uit de Dienst (`GET /v1/status/overzicht` met het beheertoken: klanten, actief, omzet deze maand, open hulpvragen, achterstanden) |
| Bedrijf | console | Naam, adres, KvK, btw, e-mail van de eigenaar, btw-percentage, bewaker |
| Accounts en sleutels | console | Mollie (test/live), deSEC, Scaleway, mail (SMTP), Openprovider, adressendienst |
| Aanbod en prijzen | dienst | Bundels, prijzen, prijs per extra gebruiker, en per bundel waar de servers en opslag staan (zie *Bundels*) |
| Huisstijl, Medewerkers, Klanten, Hulpvragen, Berichten | dienst | Het beheer op die pagina |
| Voorwaarden en privacy | beide | Wat de Dienst host (versie en datum per document) en welke links de app laat zien (`GET /api/aanbieder/juridisch`); maken en wijzigen in het beheer (*Voorwaarden en privacy*) |
| Adressendienst | beide | Aan/uit, zone, token en adres in de kluis; uitgegeven adressen in het beheer. Plus *Zones bij deSEC*: het aantal zones en de limiet, en **Hogere zonelimiet aanvragen** (zie hieronder) |
| Op de lijst | beide | Je regel op de lijst met een voorstel op GitHub, en de status (zie *Op de lijst via GitHub*); met de hand via het beheer |
| Server en back-ups | console | Andere aanbieder of regio, ander adres, DNS, back-ups met **Hersteltest** (`POST /api/aanbieder/hersteltest`: nieuwste back-up ophalen, ontsleutelen, database controleren; alleen lezen), opnieuw opzetten, verwijderen |
| Kosten | beide | De server van de Dienst hier; kosten en marge per klant in het beheer |
| Updates | console | Draaiende versie; bijwerken gaat elke nacht vanzelf (zie hieronder) |

Wat nog niet op de Dienst staat, staat bovenaan (`wijzigingen` en `pending`, per onderdeel; de console onthoudt per
instelling een hash in `deployed.keys`), met **Wijzigingen toepassen** of, bij een ander adres of een andere plek,
**Opnieuw opzetten**. Onderdelen in de Dienst openen het beheer meteen op de pagina: op een computer in een nieuw
tabblad, in de app via `EigenNative.openDienst(url)` (DienstActivity laadt `/beheer/#/<pagina>`; staat het beheer van
die Dienst al open, dan gaat dat naar voren, met de bestaande inlog). Het beheer zelf (`web-dienst/app.js`) gaat na het
inloggen naar de pagina uit het adres (`#/klanten`, ook `#klanten`).

Verder: **Beheer openen** (in de app: het beheerscherm met vingerafdruk),
**Wijzigingen toepassen** (zie hieronder) en **Opnieuw opzetten**: de huidige
server maakt een laatste back-up en schrijft daarna niets meer, er komt een nieuwe server met de nieuwe instellingen die
die back-up bij de eerste start terugzet, het A-record gaat naar de nieuwe server en de oude wordt verwijderd. Door de
DNS (deSEC: minstens een uur) kan een deel van de bezoekers de Dienst daarna even niet bereiken. Zo verhuis je de
server ook naar een andere aanbieder of regio: kies die bij *Server en back-ups* en zet opnieuw op. Oude servers ruimt
de console op met `Provider.destroy` van de aanbieder waar ze stonden (`retired: [{provider, serverId}]`).
**Dienst verwijderen**
(typ het adres ter bevestiging): laatste back-up, server weg, A-record weg; de bucket met back-ups en de sleutel blijven,
zodat *Opnieuw opzetten* alles terugzet.

**Bijwerken**: dezelfde updater als op een cloud (`/srv/dienst/eigen-update.sh`, gezondheid via `GET /v1/status`, bij
een probleem de vorige versie terug). Elke nacht (systemd-timer `dienst-check.timer`) kijkt `dienst-check.sh` met de code
uit het draaiende image (`resolveImage` uit `updates.ts`) welke versie `ghcr.io/renevanes/eigen-cloud:latest` heeft; is
die nieuwer én echt van ons (TRUST.md, "Is een versie echt?"), dan volgt een update naar die vaste versie (`image@sha256:…`). Een versie die al eens mislukte, wordt niet
opnieuw geprobeerd.

Routes van de console (ook in de app, zelfde JSON): `GET /api/aanbieder` (met `wijzigingen`: `geen`, `toepassen`,
`opnieuw` of `null`, `adressen` en `defaultAdressenHost`), `POST /api/aanbieder/stap {step}`
(`uit` = stoppen zolang er geen Dienst is), `POST /api/aanbieder/bedrijf {…, vatPercent?, enforce?}`, `POST /api/aanbieder/accounts`,
`POST /api/aanbieder/adres`, `POST /api/aanbieder/adressen {zone, desecToken, host?}` of `{aan: false}` (→ `{ok, checks,
adressen, dns, pending}`), `POST /api/aanbieder/toepassen` (→ `{ok, restart, keys}`), `POST /api/aanbieder/server {provider, fields?, region?}` (zonder regio: regio's met
formaat en prijs; met regio: bewaren), `POST /api/aanbieder/backup {store}` of `{provider, region, endpoint?, accessKey?,
secretKey?}`, `POST /api/aanbieder/opzetten` (ook voor opnieuw opzetten), `GET /api/aanbieder/status`,
`POST /api/aanbieder/verwijderen {confirm}`, `POST /api/aanbieder/dns {provider, zone?, fields?}` (→ `{ok, dns, nameservers,
synced, detail}`), `POST /api/aanbieder/hersteltest` (→ `{at, ok, backupAt, detail}`), `POST /api/setup/aanbieder
{passphrase}` en `POST /api/setup/cloud {domain, domainMode?, mailbox, appPassword, alertEmail?}`. `GET /api/aanbieder`
heeft ook `dns.mode` (`eigen`, `cloud`, `handmatig`), `dnsLink`, `dnsKeuze`, `defaultZone`, `cloudDns`, `alleenDienst`,
`hersteltest`, `pending` en `hub`; `GET /api/aanbieder/status` ook `dns.mode`, `dns.error` en `overzicht`. Verder
`GET /api/aanbieder/lijst`, `POST /api/github/koppelen {token}`, `POST /api/github/ontkoppelen`,
`POST /api/aanbieder/lijst/aanmelden {land, omschrijving}`, `POST /api/aanbieder/lijst/samenvoegen {confirm: true}` (zie
*Op de lijst via GitHub*), `GET /api/aanbieder/juridisch` (→ `{bereikbaar, documenten: [{soort, titel, versie, gewijzigd,
url}], termsUrl, privacyUrl, fout}`) en `GET /api/aanbieder/zonelimiet?welke=adressen|dienst` (→ `{welke, zone, account,
zones, limiet, support, fout}`).

### Rustige updates

De cloud van de eigenaar van deze repository (de proefcloud) neemt elke versie meteen. Clouds van klanten, dus met een
abonnement bij een Dienst, volgen een eigen lijn: ze krijgen een versie pas als die een week uit is.

- `.github/workflows/rustig.yml` kiest elke ochtend met `scripts/rustig.py` de nieuwste versie die minstens zeven dagen uit is en
  niet nieuwer is dan wat de proefcloud draait, en geeft die in de registry de naam `rustig`. Antwoordt de proefcloud niet, dan
  verandert er niets. De naam gaat nooit terug naar een oudere versie.
- Een cloud ziet aan zijn instelling `dienst_report` dat hij van een klant is en volgt dan `rustig` in plaats van `latest`
  (`rustigeLijn` in `src/cluster/updates.ts`). Ook de eerste server van een nieuwe klant begint daarop. Een bestaande cloud die
  wakker wordt of overstapt niet: die kan al nieuwere gegevens hebben.
- **Verspreid over een dag**: krijgt een versie de naam `rustig`, dan begint niet elke klant tegelijk. Elke cloud heeft bij elke versie een
  eigen plek in de eerste 24 uur (`beurt` in `src/cluster/bijwerktijd.ts`); het scherm Updates noemt het moment. Wie zelf dagen, uren of
  een wachttijd koos, houdt die. Nu bijwerken en een dringende versie wachten nergens op.
- "Een week uit" zegt niet dat iemand elke fout zag. **Vind je een ernstige fout in een versie die al uit is, zet hem dan in
  `rustig.json`**: `"tegenhouden": [{"van": "1.140", "tot": "1.143", "reden": "…"}]`. Kan de herstelversie geen week wachten
  (bijvoorbeeld een lek), zet die dan bij `"meteen": "1.144"`. Alleen dat bestand wijzigen maakt geen nieuwe versie; de keuze
  geldt binnen een paar minuten na het samenvoegen.
- De Android-app en de server van de Dienst zelf volgen nog gewoon de nieuwste versie.
- **Terug naar een eerdere versie** kan de eigenaar van een cloud zelf (CLUSTER.md). Versies bij `tegenhouden`, en alles van vóór
  `meteen`, vallen daarbij af. Kan een cloud om een andere reden niet verder terug (de gegevens zijn zo veranderd dat een oudere
  versie er niet mee kan omgaan), zet die grens dan bij `"terugTot": "1.180"`. Clouds zien het bij de eerstvolgende versie;
  een cloud die nog op een afgekeurde versie draait en automatisch bijwerkt, gaat dan meteen door naar de nieuwste.

### Op de lijst via GitHub

Zo zet een aanbieder zich op de lijst zonder kopiëren en plakken (`src/console/github.ts`):

1. **GitHub koppelen** (één keer): de app geeft de link
   `https://github.com/settings/tokens/new?scopes=public_repo&description=Eigen%20Cloud`, waar GitHub een klassiek token
   met het vinkje `public_repo` klaarzet (schrijven in openbare repositories: fork, branch, commit en pull request).
   Een fijnmazig token (`github_pat_…`) werkt niet: daarmee kun je geen voorstel doen in een repository van een ander.
   De app controleert het token (`GET /user`, kop `X-OAuth-Scopes` met `public_repo` of `repo`) en kijkt of je
   schrijfrechten hebt op `renevanes/own-cloud` (`GET /repos/renevanes/own-cloud` → `permissions.push`: de beheerders).
   Het token staat alleen in de kluis (`console.github`), nooit in een antwoord.
2. **Aanmelden voor de lijst** (of *Regel bijwerken*): de regel komt van de Dienst zelf (`GET /v1/status/lijst` met het
   beheertoken, zelfde inhoud als `GET /v1/admin/lijst`), met het land en de omschrijving die je invult. De app leest
   `aanbieders.json` op `main` (`GET …/contents/aanbieders.json`), vervangt de regel met dezelfde `url` (of zet hem
   achteraan), laat de rest staan en schrijft JSON met 2 spaties zoals het bestand. `standaard` neemt hij alleen over van de
   bestaande regel; `adressen` van de Dienst als de adressendienst daar draait. Staat de regel er al precies zo, dan
   gebeurt er niets.
   - Zonder schrijfrechten: een fork (`POST /repos/renevanes/own-cloud/forks`; wachten tot hij klaar is, dan
     `POST /repos/<fork>/merge-upstream`), een branch `aanbieder-<adres>` op de nieuwste `main` (`POST …/git/refs`, of
     `PATCH …/git/refs/heads/<branch>` met `force`), de commit (`PUT …/contents/aanbieders.json` met de `sha`) en een
     pull request naar `main` (`POST /repos/renevanes/own-cloud/pulls`, met `maintainer_can_modify`). Een open voorstel
     wordt bijgewerkt (zelfde branch, `GET …/pulls?head=<eigenaar>:<branch>`).
   - De beheerders (schrijfrechten): dezelfde branch in de repository zelf, geen fork.
3. **Status**: open, samengevoegd of gesloten (`GET /repos/renevanes/own-cloud/pulls/<nr>`), en of de regel met de sleutel
   in de openbare lijst staat (de lijst die de app leest). GitHub kan na het samenvoegen een paar minuten nodig hebben.
4. **Zelf samenvoegen** (alleen de beheerders, met bevestiging): `PUT /repos/renevanes/own-cloud/pulls/<nr>/merge`
   (`squash`). Dat is een gewone push naar `main`, maar zonder nieuwe versie: de CI slaat een push over die alleen
   `aanbieders.json` wijzigt (`paths-ignore` in `.github/workflows/ci.yml`), dus geen mislukte stap *versie*. De lijst
   staat meteen online (de app leest hem van GitHub); een gewone versie met andere bestanden bouwt alles zoals altijd.

GitHub-API: versie `2022-11-28`, basisadres `EIGEN_GITHUB_API` (standaard `https://api.github.com`). Getest tegen een nep-GitHub (`test/helpers/fake-github.ts`), niet tegen de echte.

### Grenzen bij aanbieders

Aanbieders staan een beperkt aantal vragen toe, en een beperkt aantal projecten, domeinen en servers. Alle klanten van een Dienst delen die.
Nagekeken op 28-12-2026; kijk ze na voordat je groeit.

| Aanbieder | Vragen | Wat je mag hebben | Vraag vóór 500 klanten aan |
|---|---|---|---|
| deSEC ([uitleg](https://desec.readthedocs.io/en/latest/rate-limits.html)) | 2000 per dag per account; schrijven per domein 15 per minuut, 100 per uur, 300 per dag | 15 domeinen in een nieuw account | een hogere zonelimiet (hieronder) |
| Scaleway ([uitleg](https://www.scaleway.com/en/docs/organizations-and-projects/additional-content/organization-quotas/)) | niet gevonden | per organisatie: 25 projecten, 100 IAM-toepassingen, 50 policies, 50 API-sleutels, 2 tot 5 domeinen voor mail, 100 buckets, 10 tot 20 servers per soort | alles wat hier staat: elke klant krijgt een eigen project |
| Hetzner | 3600 per uur per project (uit ons hoofd, niet nagekeken) | een klein aantal servers per project | meer servers |
| OVHcloud | niet gevonden | niet gevonden; de Dienst koopt zelf hooguit het aantal dat jij toestaat | een betaalmethode die als voorkeur staat |
| Mollie ([uitleg](https://docs.mollie.com/reference/rate-limiting)) | ongeveer 60 in één keer, lezen en schrijven apart | niet van toepassing | niets |
| Let's Encrypt | 50 certificaten per week per domein | niet van toepassing | niets met eigen domeinen; bij gratis adressen telt de gedeelde zone |

Zo gaat de Dienst ermee om:

- **Te veel gevraagd** (429): `src/broker/aanroep.ts` wacht zo lang als de aanbieder zegt, samen voor iedereen. Duurt dat langer dan tien seconden, dan
  gaat de bestelling later vanzelf verder. Antwoordt een aanbieder drie keer niet, dan krijgt hij een minuut rust.
- **Een volle grens** (`src/broker/grenzen.ts`): een betaalde bestelling mislukt niet, maar wacht. De klant leest dat we ruimte maken, en jij krijgt één mail per
  dag met wat je moet aanvragen.
- **Even geen servers over** (`src/cluster/voorraad.ts`): volgens status.hetzner.com had Hetzner dat in 2026 maandenlang bij sommige klanten. De app begint dan op een andere plek uit
  het pakket. Is er nergens een over, dan leest de klant dat wachten genoeg is en probeert de app het om de paar minuten opnieuw. Jij krijgt één mail per dag.
  Een pakket met één server (Klein) heeft maar één plek; kies in het beheer bij *Aanbod* een andere als het lang duurt.
- **DNS**: een cloud stuurt alleen wat verandert (`src/cluster/dnsgezet.ts`), en de Dienst stuurt niet door wat er al zo staat (`dnsdoor.ts`,
  `dnsgezien.ts`). Eén cloud kan hooguit 100 keer per dag lezen en 100 keer schrijven, zodat hij de vragen van de rest niet opmaakt.
- **De bewaker** vraagt de servers en projecten van alle klanten in één lijst op, niet per klant.
- **Vast werk loopt los van elkaar** (`losseRonden` in `tegelijk.ts`): een aanbieder die hangt, houdt berichten, incasso's en mail niet op.

**De proef met honderden klanten** meet dit na, met nagebootste aanbieders die de grenzen uit de tabel hebben. Er gaat niets naar buiten:

```
node --import ./scripts/ts.mjs scripts/proef-klanten.ts [klanten=500] [bestellen,verkeer,bijwerken,beheer,bewaker,haperen,storing,weggeweest,opzeggen]
```

Zonder onderdelen loopt alles, in een paar minuten. Hij eindigt met een fout als iets over zijn grens gaat. Met twaalf klanten draait hij bij elk voorstel mee
(`test/veel-klanten.test.ts`). Verander je een grens bij een aanbieder, pas dan ook `grenzen` in `test/helpers/veel-klanten.ts` aan.

### Hogere zonelimiet bij deSEC

Elk gratis adres is een eigen zone in het deSEC-account van de gedeelde zone, en elke klant met een eigen domein een zone in
het deSEC-account van de Dienst. deSEC heeft een limiet per account. In *Je dienst → Adressendienst* staat bij *Zones bij
deSEC* hoeveel zones er zijn (`GET /api/v1/domains/?cursor=`, per 500, volgende bladzijde in de kop `Link`) en de limiet
(`GET /api/v1/auth/account/` → `limit_domains`; alleen met een token dat tokens mag beheren, anders zegt de app dat).
**Hogere zonelimiet aanvragen** opent een mail (in het Engels) aan `support@desec.io` met het account, de zone, het
huidige aantal, het verwachte aantal en het doel. deSEC wil die mail vanaf het e-mailadres van het account.
De toestand staat in de kluis onder `console.aanbieder`; antwoorden bevatten
nooit sleutels (alleen de laatste 4 tekens). Een kluis van vóór de keuze van aanbieder (alles bij Scaleway) wordt bij
het lezen bijgewerkt: `hosting` (Scaleway, regio en formaat van de server), `backup.provider` en `server.provider`
`scaleway`, en `retired` van losse id's naar `{provider, serverId}`.

### Wat je nodig hebt (alles via de app)

Het eerste scherm van *Aanbieder worden* (en later *Je dienst* → **Wat je nodig hebt**, `#aanbieder/nodig`) is een lijst
met alles wat een aanbieder nodig heeft, met de status van nu (✓ geregeld, ! bijna, ○ nog niet), een korte uitleg, de
kosten en **Regelen**. Uitgangspunt: wat via een API kan, doet de app; wat de persoon zelf moet doen (een account openen
met naam, betaalgegevens of een ID-controle) wordt een begeleide stap: de app opent de juiste pagina en ziet daarna zelf
dat het gelukt is (hooguit één geplakte sleutel). Code: `src/console/benodigdheden.ts` en `web-console/nodig.js`; de
app draait dezelfde code. Dezelfde
panelen openen ook in een venster vanuit de stap *Accounts* en *Je dienst → Accounts en sleutels* (knoppen **Regel het met
één sleutel**, **Nog geen deSEC-account? Laat de app er een maken**, **Nagaan wat er bij Mollie nog aan moet**, **Regel de
mail via Scaleway**).

| Onderdeel | Wat de app doet | Wat jij doet |
|---|---|---|
| Domein | Kijkt of het domein bestaat en waar de DNS staat (DoH, zie PROVIDERS.md); is het nog vrij en is Openprovider gekoppeld, dan koopt hij het (`POST /domains/check` met prijs, `POST /customers`, `POST /domains`), alleen na je bevestiging met die prijs. Een premium-domein (`is_premium`, andere prijs) koopt hij niet | Het adres kiezen; bij een andere registrar (of een premium-domein) zelf kopen |
| DNS | Koppelt de DNS-aanbieder (ook Openprovider DNS), zet de records; staat het domein bij Openprovider, dan zet hij de nameservers en (bij deSEC) DNSSEC (`PUT /domains/{id}` met `name_servers`, `is_dnssec_enabled`, `dnssec_keys`) | Anders: nameservers (en DS) bij je registrar invullen; de app laat ze zien, met de naam van je huidige DNS-aanbieder, en kijkt elke halve minuut opnieuw |
| Server en back-ups | Alles (zie hierboven) | Kiezen waar |
| Scaleway | Met één persoonlijke sleutel: organisatie opzoeken, IAM-applicatie `eigen-cloud-dienst`, een policy met twee regels voor de hele organisatie (`ProjectManager`, `IAMManager`; en `InstancesFullAccess`, `ObjectStorageFullAccess`, `TransactionalEmailFullAccess`), een sleutel voor die applicatie, en (aangevinkt, standaard aan) je persoonlijke sleutel weggooien. Opnieuw proberen maakt niets dubbel; rechten die zijn veranderd zet hij terug | Account maken (naam, betaalmethode) en één API-sleutel voor jezelf |
| Servers voor klanten | Controleert de Hetzner-sleutel en kijkt of er in dat project al andere servers staan (dan raadt hij een apart project aan). Daarna staan de standaardpakketten bij Hetzner. Bewaren bestelt niets | Een account bij Hetzner, een apart project voor klanten, en één sleutel met lezen en schrijven |
| Mollie | Sleutel controleren, profiel en status (`GET /v2/profiles/me`), welke betaalmethoden aan staan voor de eerste betaling en de incasso (`GET /v2/methods?sequenceType=first|recurring`), en zegt wat er nog moet (bijv. "iDEAL staat nog niet aan") met een link naar het dashboard. Test of live staat er groot bij; live gaat in met *Wijzigingen toepassen* | Account maken en de ID-controle bij Mollie; methoden aanzetten in het dashboard. Hoe ver de aanmelding is (`/v2/onboarding/me`) kan alleen met OAuth; dat leest de app niet |
| Mail van je Dienst | *Via Scaleway*: het adres van je Dienst (`dienst.jouwbedrijf.nl`) als maildomein bij Transactional Email in het project `eigen-cloud-dienst`, SPF, DKIM en DMARC via je DNS-koppeling (alleen namen onder dat adres; de mail van je eigen domein verandert niet), SMTP-instellingen (gebruiker = project-ID, wachtwoord = de sleutel van de Dienst, afzender `noreply@dienst.…`), en de controle bij Scaleway. Ook: via de mail van je eigen cloud, of een eigen SMTP-server | Niets (zonder DNS-koppeling: de drie records zelf zetten; de app laat ze zien) |
| deSEC | Account maken (plaatje overtypen: `POST /api/v1/captcha/`, `POST /api/v1/auth/`), en na de bevestigingslink inloggen (`POST /api/v1/auth/login/`; dat token mag tokens maken) en een token dat zones mag maken en weghalen (`POST /api/v1/auth/tokens/` met `perm_create_domain`, `perm_delete_domain`); desgewenst een tweede token voor de adressendienst dat ook tokens mag beheren (`perm_manage_tokens`; die maakt per gratis adres een token met een beperkende policy). Geen policies op deze twee tokens: ze moeten alle zones van het account kunnen beheren | Op de link in de mail klikken |
| Openprovider (optioneel) | Inloggen controleren en het IP-adres van de server op de lijst van je API-gebruiker zetten (`GET /contacts?username_pattern=`, `PUT /contacts/{id}` met `api_client_ip_list.allow`, "API access IP whitelist"; de rest van de contactpersoon gaat ongewijzigd mee, `rcp_client_ip_list` voor het controlepaneel blijft zoals hij is). Is die lijst leeg (alles mag), dan blijft hij leeg. Daarna controleert de server van je Dienst zelf (`GET /v1/status/check/openprovider`) | Reseller-account met tegoed; API-toegang aanzetten. Lukt het niet via de API: het IP-adres staat er met een kopieerknop en een link |
| Gratis-adressendienst (optioneel, beheerders) | Zone bij deSEC aanmaken (met het adressen-token), domein kopen of de nameservers en DNSSEC goedzetten bij Openprovider. Is het een stukje van een domein dat je al hebt (`eigen.jouwbedrijf.nl`, de standaard), dan laat hij de NS- en DS-regels zien met kopieerknoppen (`src/console/deeldomein.ts`) | Aanzetten bij Adressendienst; bij een stukje van je domein: die regels bij je DNS-aanbieder zetten |
| Voorwaarden en privacy | Alleen status, dezelfde als `GET /api/aanbieder/juridisch`: ✓ als `termsUrl` en `privacyUrl` er allebei zijn | Maken in *Voorwaarden en privacy* (**Regelen** → `#aanbieder/voorwaarden`) |
| Op de lijst | Alleen status, dezelfde als `GET /api/aanbieder/lijst`: ✓ als je Dienst in de openbare lijst staat (met de sleutel van je Dienst); ! als je voorstel op GitHub nog open is | Aanmelden bij *Op de lijst* (**Regelen** → `#aanbieder/lijst`) |

Routes (console en app, zelfde JSON; nooit sleutels in een antwoord): `GET /api/aanbieder/benodigdheden?fresh=1`
(→ `{items: [{id, label, status: "ok"|"bijna"|"open", uitleg, kosten, detail, optioneel, actie: {label, soort:
"paneel"|"stap"|"hub", doel}, route?}], klaar, totaal, links, at, modus, kosten, waarschuwing, proefAanbieders}`; `route`,
`kosten` en `proefAanbieders` alleen bij *Zo gratis mogelijk*, zie *Gratis beginnen*; netwerkcontroles met korte time-outs (de lijst wacht hooguit
6 seconden op een controle; een later antwoord staat de volgende keer klaar), een minuut bewaard, `fresh=1` kijkt opnieuw), `POST /api/aanbieder/scaleway {accessKey, secretKey, verwijderen?}` (→ `{ok, steps, org,
applicatie, verwijderd}`), `POST /api/aanbieder/mollie {key?}` (→ `{ok, mode, profiel, methoden: {eerste, terugkerend},
todo: [{tekst, link}], test, links, onboarding, pending}`), `POST /api/aanbieder/desec/register {captchaId, solution,
email?}` (het plaatje: `POST /api/desec/captcha`), `POST /api/aanbieder/desec/finish {adressen?}` (→ `{ok, pending,
email, tokens}`), `POST /api/aanbieder/domein {voor?: "dienst"|"adressen", zone?}` (→ `{zone, voor, geregistreerd,
nameservers, bij, doel, goed, ds, dnssec, deel?: {van, naam, bestaat, bij, regels}, openprovider: {gekoppeld, domeinId, vrij, premium, prijs, fout}, kanDelegeren,
uitleg}`), `POST /api/aanbieder/domein/delegeren {voor?, zone?}`, `POST /api/aanbieder/domein/kopen {voor?, zone, prijs,
akkoord: true, houder?}`, `GET|POST /api/aanbieder/mail {manier: "scaleway"|"cloud"|"smtp", smtpUrl?, mailFrom?}` en
`GET|POST /api/aanbieder/openprovider {gebruiker?, wachtwoord?}`. De toestand staat in de kluis onder
`console.aanbieder` (`scw`, `mollie`, `desecAccount`, `mail`, `openprovider`, `opHandle`).

De Dienst heeft er één route bij: `GET /v1/status/check/openprovider` (met het beheertoken, zoals `/v1/status/overzicht`)
→ `{ok, ingesteld, detail}`: inloggen bij Openprovider en één domein opvragen, vanaf de server zelf (de IP-lijst geldt
voor het adres van de server).

### Gratis beginnen

Bovenaan *Wat je nodig hebt* kies je **Zo gratis mogelijk beginnen** of **Standaard** (`POST /api/aanbieder/modus
{modus: "gratis"|"standaard"}`, in de kluis als `console.aanbiederModus`; zonder keuze: Standaard, precies zoals het was).
Bij *Zo gratis mogelijk* staat bij elk onderdeel de gratis route (`route`) en wat het kost, en bovenaan een eerlijk totaal
(`kosten`): "€ 0 per maand tot je starttegoed op is; daarna ongeveer € X per maand voor de server (zonder btw)". X is het
goedkoopste geschikte formaat (≥ 2 GB) bij de gekoppelde aanbieders met een bekende prijs (live via `fetchSizes`, niet die
van de proef), anders de catalogus van je cloud, anders "vanaf ongeveer € 6" (zie de tabel). Code: `src/console/gratis.ts`
en `benodigdheden.ts`; de app draait dezelfde code.

| Onderdeel | Gratis route | Kosten |
|---|---|---|
| Domein | **Gratis adres bij deSEC**: `naam.dedyn.io`; het adres van je Dienst is die naam zelf (bijv. `esape.dedyn.io`). Later een eigen domein kan altijd (*Ik heb een eigen domein*, daarna opnieuw opzetten) | gratis |
| DNS | Bij deSEC, door de app gezet (de zone is de dedyn.io-naam) | gratis |
| Server | **Starttegoed** bij UpCloud of Exoscale, het kleinste geschikte formaat op de dichtstbijzijnde plek; daarna met één tik naar een betaalde server | gratis tot de einddatum of tot het tegoed op is, daarna ongeveer € X per maand |
| Back-ups | Exoscale: bij Exoscale (Object Storage, dezelfde sleutel), van het tegoed. UpCloud: bij Scaleway, want opslag bij UpCloud maak je met de hand aan en die verdwijnt na de proef | Scaleway: minder dan € 0,01 per maand (een paar MB × € 0,01606 per GB) |
| Mail van je Dienst | Via Scaleway Transactional Email, over HTTPS (`scwtem://`, zie hieronder) | gratis tot 300 mails per maand, daarna € 0,25 per 1.000 |
| Scaleway, Mollie | Een account is gratis; geen vaste kosten | wat je klanten gebruiken, per betaling; zit in je prijzen |
| deSEC, Voorwaarden, Op de lijst | Gratis | gratis |
| Openprovider, gratis-adressendienst | Niet nodig om te beginnen (de adressendienst vraagt een eigen domein) | — |
| Buiten de app | Een inschrijving bij de KvK (Mollie werkt alleen met een ingeschreven bedrijf) | eenmalig een bedrag |

**Gratis adres** (`POST /api/aanbieder/gratis-adres {naam, maken?}` → `{naam, status: "vrij"|"bezet"|"onbekend"|"van-jou"|
"ander"|"wacht"|"klaar", uitleg, ander, gebruikt, pending, url?}`): met het deSEC-token van je Dienst. Vrij of bezet zegt
DoH (staat de naam al in de DNS); maken is `POST /api/v1/domains/ {name}`. deSEC geeft één naam direct onder dedyn.io per
account (`status: "ander"` als er al een is) en antwoordt 400 bij een bezette naam. Daarna zet deSEC de naam in
dedyn.io; zolang die nog niet in de DNS staat, is het `wacht` en kijkt de console elke 15 seconden opnieuw. Het adres van
de Dienst wordt `https://naam.dedyn.io`, de DNS-koppeling deSEC met die zone (`saveDns`), en `defaultZone` geeft voor
`naam.dedyn.io` de naam zelf.

**Server op starttegoed** (`POST /api/aanbieder/proef {provider: "upcloud"|"exoscale", fields}` → `{hosting, backup,
backupUitleg, proef}`; `{eind: "2026-10-19"}` past de einddatum aan, leeg = weer geschat): de sleutel koppelen zoals bij
*Server en back-ups*, de dichtstbijzijnde regio met het kleinste geschikte formaat, en de back-ups (als die nog geen vaste
plek hebben). In de kluis: `console.aanbieder.proef {provider, at, eind, eindBron: "ingevuld"|"geschat", tegoed, startTegoed,
verhuisd?}`. Het tegoed leest de console alleen lezend: UpCloud `GET /1.3/account` → `credits` (in centen), Exoscale
`GET /v2/live-balance` → `balance` (bij *Wat je nodig hebt* en hooguit eens per 10 minuten bij de status). Waarschuwing
(`waarschuwing` in de lijst, `proef.waarschuwing` in `GET /api/aanbieder`): 3 dagen voor de einddatum, na de einddatum, of
als er minder dan 20% van het starttegoed over is. Die staat bij de server in *Wat je nodig hebt*, bovenaan *Je dienst* en
op het overzicht van je cloud, met **Verhuizen naar een betaalde server**. (De app kijkt op de achtergrond alleen naar je
cloud, niet naar je kluis; deze melding zie je dus als je de console of de app opent.)

**Verhuizen** (`POST /api/aanbieder/verhuizen` → `{keuze, kandidaten, backup, uitleg}`; met `{provider, region, akkoord:
true}` het verhuizen zelf): per gekoppelde aanbieder (behalve die van de proef) de goedkoopste regio met het kleinste
geschikte formaat, goedkoopste eerst; dan dezelfde stappen als **Opnieuw opzetten** (laatste back-up, nieuwe server die hem
terugzet, adres naar de nieuwe server, proefserver weg). De back-ups blijven waar ze staan.

**Mail over HTTPS.** Een proefserver bij UpCloud laat naar buiten alleen de webpoorten toe (SMTP 25, 465 en 587 kunnen
niet). Daarom zet *Regel het via Scaleway* bij *Zo gratis mogelijk* `BROKER_SMTP_URL=scwtem://<project-id>:<sleutel>@fr-par`:
de Dienst verstuurt dan via `POST /transactional-email/v1alpha1/regions/fr-par/emails` (`src/broker/mail.ts`), en de
console controleert de sleutel via de maildomeinen van het project. Bij Standaard blijft het SMTP (`smtp.tem.scaleway.com:587`).

Nagekeken op 12-10-2026:

| Wat | Bron |
|---|---|
| deSEC: namen direct onder dedyn.io, één per account; 400 bij een naam die al bestaat; tokens met `perm_create_domain` | [desec.readthedocs.io/en/latest/dns/domains.html](https://desec.readthedocs.io/en/latest/dns/domains.html) |
| UpCloud: proef van 7 dagen vanaf het activeren (creditcard ter controle, niet belast), hooguit 2 processors en 4 GB, naar buiten alleen 80, 443, 53 en 123 (SMTP dicht), daarna alles weg tenzij je minstens € 10 stort | [upcloud.com/docs/getting-started/free-trial/](https://upcloud.com/docs/getting-started/free-trial/), […/free-trial/upgrading/](https://upcloud.com/docs/getting-started/free-trial/upgrading/), [FAQ](https://upcloud.com/docs/getting-started/faq/) |
| UpCloud: een actiepagina noemt 30 dagen met € 500 tegoed | [upcloud.com/get-started](https://upcloud.com/get-started) |
| UpCloud: `credits` in `GET /1.3/account` is in centen | [developers.upcloud.com/1.3/3-accounts/](https://developers.upcloud.com/1.3/3-accounts/) (eenheid niet genoemd); upcloud-cli `internal/commands/account/show.go` ("Credits are returned in cents") |
| UpCloud Starter 2 GB: € 6 per maand (zonder lokale belasting) | [upcloud.com/pricing/](https://upcloud.com/pricing/) |
| Exoscale: € 20 (of CHF 20) tegoed na aanmelden, creditcard opslaan en achteraf betalen; geen vaste geldigheid genoemd | [community.exoscale.com/platform/quick-start/](https://community.exoscale.com/platform/quick-start/) |
| Exoscale: `GET /v2/live-balance` → `{balance, currency}` (bèta) | [openapi-v2.exoscale.com/operation/operation-get-live-balance](https://openapi-v2.exoscale.com/operation/operation-get-live-balance) |
| Scaleway Transactional Email: 300 mails per organisatie per maand gratis, daarna € 0,25 per 1.000 | [scaleway.com/en/pricing/managed-services/](https://www.scaleway.com/en/pricing/managed-services/) |
| Scaleway TEM: verzenden via `POST …/regions/fr-par/emails`; SMTP op 587, 465, 2465, 2587 | [scaleway.com/en/developers/api/transactional-email/](https://www.scaleway.com/en/developers/api/transactional-email/), [smtp-configuration](https://www.scaleway.com/en/docs/transactional-email/reference-content/smtp-configuration/) |
| Scaleway: een betaalmethode is nodig voordat je iets bestelt (creditcard met een controle van € 1 die terugkomt, of SEPA met identiteitscontrole) | [scaleway.com/en/docs/billing/how-to/add-payment-method/](https://www.scaleway.com/en/docs/billing/how-to/add-payment-method/) |
| Scaleway DEV1-S € 0,00898 per uur (≈ € 6,55 per maand, zonder btw); Object Storage € 0,01606 per GB per maand | [scaleway.com/en/pricing/virtual-instances/](https://www.scaleway.com/en/pricing/virtual-instances/), [pricing/storage](https://www.scaleway.com/en/pricing/storage/) |

Niet nagekeken: of UpCloud ook de poorten 465, 587 en 2587 dichthoudt (de lijst noemt alleen wat open is: 22 in, 80 en 443,
53 en 123 uit), of een UpCloud-proefaccount de API gebruikt zoals een gewoon account, wat een positief of negatief saldo bij
Exoscale precies betekent (de console toont het als "volgens Exoscale"), of Exoscale uitgaande mail beperkt, of Scaleway
TEM een maildomein onder dedyn.io accepteert, en de prijs bij Exoscale (geen prijs-API) en wat de KvK-inschrijving nu kost.

### Instellingen wijzigen zonder nieuwe server

Bedrijfsgegevens, btw, bewaker, sleutels (Mollie test → live, deSEC, Scaleway, Openprovider), mail en het adres van de
adressendienst kun je wijzigen zonder nieuwe server: **Instellingen wijzigen**, dan **Wijzigingen toepassen**. De console
stuurt dan alleen die instellingen (`INSTELBAAR` in `src/broker/instellingen.ts`) naar
`POST /v1/status/instellingen {at, env}` (met hetzelfde beheertoken als bij overdragen). De Dienst bewaart ze versleuteld
(sleutel afgeleid van `BROKER_SECRET`) in zijn database, maakt meteen een back-up en start opnieuw (Docker start hem
weer); bij het starten gaan ze vóór `dienst.env` als ze nieuwer zijn dan `BROKER_ENV_AT`. Zo krijgt ook een server die
de back-up terugzet ze, en wint bij **Opnieuw opzetten** de nieuwe `dienst.env` (die heeft dezelfde instellingen, en een
nieuwere `BROKER_ENV_AT`). Een ander adres, een andere plek of de adressendienst aan of uit vraagt wel een nieuwe server;
de console zegt dat (`wijzigingen: "opnieuw"`). Het adres, `BROKER_SECRET` en de back-upplek wijzigen zo nooit.

## Back-up van de Dienst (`BROKER_BACKUP_*`)

- Elk uur (en bij het starten en stoppen) een kopie via de online back-up van SQLite (`db.backup`; dus ook de voorwaarden,
  privacyverklaring en verwerkersovereenkomst in `legal_docs`), samen met
  `aanbieder.key`, `bundles.json` en (als de adressendienst op dezelfde server draait, `BROKER_BACKUP_ADRESSEN`) ook
  diens `adressen.sqlite`, gzip, versleuteld (AES-256-GCM in blokken, zoals de back-ups van een cloud) met een
  sleutel afgeleid van `BROKER_SECRET` (HKDF, doel `dienst-backup`). Naam: `dienst/<JJJJMMDDTHHMMSSZ>-<x>.enc`.
- Bewaard: alles van de laatste 48 uur, daarna de nieuwste per dag tot 30 dagen; ouder gaat weg (de bucket heeft zelf
  ook 30 dagen object-lock).
- **Terugzetten**: start de Dienst met een lege datamap (geen `dienst.sqlite`), dan zet hij eerst de nieuwste back-up
  terug, vóórdat hij een nieuwe `aanbieder.key` zou maken. Lukt dat niet (opslag onbereikbaar), dan stopt hij; Docker
  start hem opnieuw. Zo komt er nooit een lege database als nieuwste back-up.
- `GET /v1/status` (openbaar, zonder gegevens): `{version, uptime, lastBackupAt, backup: "aan"|"fout"|"uit", closing}`.
- `POST /v1/status/handover` met `Authorization: Beheer <hex(HKDF(BROKER_SECRET, "dienst-beheer"))>`: laatste back-up,
  daarna geeft deze server op alles behalve `/v1/status` een 503 en maakt hij geen back-ups meer (de console gebruikt
  dit bij opnieuw opzetten en verwijderen).

## Bundels (`bundles.json`)

Staat er geen `<datamap>/bundles.json`, dan gelden voorbeeldbundels. De verkoopprijzen koos Rene op 24-12-2026;
wie zelf een Dienst draait, past ze aan in het beheer of in dit bestand.
Heeft de Dienst een `HETZNER_TOKEN`, dan staan de servers bij Hetzner en is er ook een instappakket met één server.
Zonder dat token staat alles bij Scaleway, en dan leveren Compleet en Ruim verlies op. Bij *Klaar voor klanten* staat dan een waarschuwing per
pakket dat meer kost dan het opbrengt (`metVerlies` in `src/broker/gereed.ts`); die houdt bestellen niet tegen. Geschatte kosten per klant per maand,
excl. btw, met de prijzen van 1 januari 2027 (bronnen en rekenwijze bij `DEFAULT_COSTS` in `src/broker/config.ts`):

| Pakket | Servers | Verkoopprijs nu (excl. btw) | Kosten met Hetzner | Kosten met alleen Scaleway |
|---|---|---|---|---|
| Klein | 1 | € 17,95 (€ 14,83) | € 10,70 | niet in het aanbod |
| Compleet | 2 en een witness | € 34,95 (€ 28,88) | € 22,68 | € 87,70 |
| Ruim | 3 en een witness | € 69,95 (€ 57,81) | € 49,17 | € 123,32 |

Jouw eigen tijd, de server van de Dienst en terugbetalingen zitten daar niet in. Met Hetzner blijft er dus per
klant per maand ongeveer € 4,13 (Klein), € 6,20 (Compleet) of € 8,64 (Ruim) over. Klein heeft geen reserve: valt de server uit, dan is de cloud weg tot hij hersteld is; dat staat in de
omschrijving en in de voorbeeldvoorwaarden. Van een groter pakket naar Klein gaat niet vanzelf (de cloud haalt zelf geen
servers weg); een klant vraagt dat via *Hulp vragen*. Formaat van het bestand:

```json
[
  {
    "id": "compleet",
    "title": "Compleet",
    "description": "Voor twee mensen, met 100 GB opslag. Valt er een server uit, dan neemt een andere het over.",
    "monthly": { "currency": "EUR", "value": "34.95" },
    "includes": { "dataServers": 2, "witnesses": 1, "storageGb": 100, "mail": true, "domain": true },
    "placement": [
      { "provider": "scaleway", "region": "nl-ams-1", "size": "DEV1-M", "country": "NL", "kind": "data" },
      { "provider": "scaleway", "region": "nl-ams-2", "size": "PLAY2-MICRO", "country": "NL", "kind": "data" },
      { "provider": "scaleway", "region": "fr-par-1", "size": "DEV1-S", "country": "FR", "kind": "witness" }
    ],
    "storage": [
      { "region": "nl-ams", "purpose": "replica" },
      { "region": "fr-par", "purpose": "backup" }
    ]
  }
]
```

Nieuw per bundel: `includes.users` (aantal gebruikers in de cloud, standaard 1) en `extraUserMonthly`
(`{ "currency": "EUR", "value": "2.50" }`, prijs per extra gebruiker per maand incl. btw; weglaten of `null` = niet te koop).
In plaats van een lijst mag het bestand ook een object zijn: `{ "bundles": [ … ], "costs": { "servers": { "DEV1-M": "16.44" }, "storageGbMonthly": "0.0168", "scalewayServerMonthly": "5.74", "customerMonthly": "1.35" } }`.
`costs` zijn je geschatte kosten (excl. btw, per maand) per serverformaat, per GB opslag per kopie, per server bij Scaleway
(IP-adres en schijf) en per klant (Mollie en domeinnaam); het beheer
zet die naast de prijs van de klant (marge). Hoeft niet: `serversJaar` (per formaat de prijs per maand als je een jaar vooruit betaalt) en `perBetaling`
(wat één betaling bij Mollie kost, een deel van `customerMonthly`); die tellen mee bij een jaar vast. `storageZuinigGbMonthly` en `domeinMonthly` staan bij *Goedkopere opslag en een domeinnaam apart*. Niet opgegeven formaten krijgen de plaatshouders uit `DEFAULT_COSTS` in
`src/broker/config.ts`. **Controleer ze met je eigen facturen.**

**Aanbod en kosten in het beheer.** Bundels die je in het beheer (Aanbod) wijzigt of toevoegt, en de geschatte kosten
per serverformaat en per GB (Kosten → *Prijzen die we aannemen*), worden in de database bewaard en gaan vanaf dan vóór
`bundles.json`. Een Dienst die vanuit de app is opgezet, heeft geen `bundles.json`: daar doe je dit alleen in het beheer.

**Servers en opslag per bundel in het beheer.** Bij Aanbod kies je per bundel *Servers en opslag wijzigen*: per server
de soort (gegevens of witness), de regio bij Scaleway, UpCloud of Hetzner en het formaat, met de live prijs
(`GET /v1/admin/placement`: per aanbieder de regio's uit de adapter in de registry en `fetchSizes` met de sleutel van de
Dienst, 10 minuten bewaard; UpCloud geeft geen prijzen door), plus de
plek van de werkkopie en de back-up. `PUT /v1/admin/bundles/:id {placement, storage}` controleert: bekende regio's,
formaten die er te koop zijn, één server of minstens twee met gegevens (elk ≥ 2 GB geheugen), zo nodig een witness, hooguit 9
servers, werkkopie en back-up op verschillende plekken. De aantallen in `includes` volgen de servers; ontbrekende
formaten in de kostentabel krijgen de live prijs. Een wijziging geldt voor nieuwe bestellingen.

### Een pakket zonder derde server

Bij twee servers met gegevens en geen witness beslist de opslag van de klant mee wie de baas is (CLUSTER.md, *Je eigen opslag beslist mee*). Bij drie of meer servers met gegevens hebben die
samen al een meerderheid en voegt een witness niets toe. Bij Aanbod staat per pakket of het kan en wat het scheelt, met de knop *Zonder derde server* (`src/broker/scheids.ts`):

| Pakket (Hetzner) | Scheelt per klant per maand, excl. btw | Wat mag uitvallen, nu en dan |
|---|---|---|
| Compleet | € 5,99 | een server, of alles in één stad; dat blijft zo |
| Ruim | € 13,05 | een server, of alles in één stad; dat blijft zo |

- **Niets gaat vanzelf.** De standaardpakketten houden hun witness tot de eigenaar kiest. De prijs verandert ook niet: bij *Prijs en herziening* staat daarna welke prijs past als de vergoeding gelijk blijft.
- **Het moet kunnen.** De opslag van klanten staat bij Scaleway. Staat een van de twee servers daar ook en de andere niet, dan kan een storing bij Scaleway twee van de drie stemmen tegelijk weghalen.
  Zo'n pakket weigert het beheer (`keurScheids`). `vangtOp` rekent per pakket uit wat er weg mag vallen.
- **Voor nieuwe klanten.** Wie er al was houdt zijn servers en kan ze ook vervangen: de serverproxy, de bewaker en de servers bij OVHcloud kijken naar het pakket van nu én dat van toen hij het nam
  (`src/broker/plaatsen.ts`). Stapt hij zelf over op zo'n pakket, of geeft de Dienst hem na opschorten nieuwe toegang, dan gaat zijn witness weg zodra zijn opslag heeft laten zien dat hij het kan (`pasServersAan`).
- **In de cloud van de klant.** Het pakket zegt `opslagBeslist: true`; Beheer geeft dat door als de instelling `opslag_scheids`. De klant kan het zelf wijzigen bij Meebeslissen, en dan blijft dat zo. Een cloud met een
  versie van voor 1.340 doet er niets mee.
- **Wat je opgeeft.** Is de opslag een keer onbereikbaar, dan werken de clouds door, maar neemt een reserve het zolang niet vanzelf over. Dat geldt dan voor alle klanten met zo'n pakket tegelijk.
- **Tests**: `test/dienst-zonderderde.test.ts` (regels, beheer en bestaande klanten), `test/zonderderde-cloud.test.ts` (echte servers: een nieuwe cloud, en een die zijn derde server kwijtraakt) en
  `test/browser/zonderderde.spec.ts`. Alleen met nagebootste aanbieders en opslag.

### Servers bij UpCloud en Hetzner

Een bundel kan servers ook bij UpCloud (Amsterdam, Frankfurt, Helsinki, Stockholm) of Hetzner (Falkenstein, Neurenberg,
Helsinki) zetten, ook gemengd met Scaleway: `"provider": "upcloud"` of `"hetzner"` per server. Alleen Europese regio's.
Opslag en het versturen van mail blijven bij Scaleway (het eigen project van de klant), dus de Scaleway-sleutel blijft nodig.

Bij Scaleway krijgt elke klant een eigen project met een sleutel die alleen daar werkt. UpCloud en Hetzner kunnen dat
niet via hun API (Hetzner-projecten en hun tokens maak je alleen in de console, UpCloud-subaccounts zien standaard alle
servers). Daarom houdt de Dienst zijn eigen token (`UPCLOUD_TOKEN`, `HETZNER_TOKEN`; in de app bij Aanbieder worden →
Accounts) en krijgt het cluster van de klant een eigen token voor de **serverproxy** van de Dienst
(`/v1/servers/upcloud/…` en `/v1/servers/hetzner/…`, `src/broker/servers.ts`). Het pakket bevat dan in `providers`
`{ "id": "hetzner", "fields": { "token": "…", "api": "https://<dienst>/v1/servers/hetzner" } }`; de gewone adapters van
het cluster praten daarmee zoals met de aanbieder zelf. De proxy:

- zet op elke nieuwe server het label `eigen-order=<bestelling>` en laat alleen servers met dat label zien, stoppen en
  verwijderen (een andere klant in hetzelfde account is onzichtbaar);
- staat alleen plekken en formaten uit de bundel toe, en niet meer servers dan de bundel plus 2 (tijdens verhuizen);
- maakt servers alleen van een Ubuntu-image of openbare template, zonder SSH-sleutels of schijven van de Dienst;
- laat formaten en prijzen lezen, en verder niets van het account van de Dienst.

Opschorten trekt het token in en zet de servers uit; hervatten geeft een nieuw token (in het pakket). De bewaker telt
servers bij alle aanbieders. Na opzeggen verwijder je de servers zelf (label `eigen-order=<bestelling>`), net als bij
Scaleway. Een oudere console of app kent `providers` niet en kan een bundel met UpCloud of Hetzner niet starten.

### Servers bij OVHcloud

Keuze van Rene, 29-12-2026: servers voor klanten bij OVHcloud, omdat die het goedkoopst zijn. Een VPS-1 (2 vCPU, 4 GB, 40 GB) kostte die dag € 4,49 per maand
zonder btw, of € 3,81 met twaalf maanden vooruit. OVHcloud verkoopt een VPS per maand via een bestelling, en levert hem na tien minuten tot een uur. Dat past niet
bij een cloud die zelf een server aanmaakt en weggooit, dus koopt en verdeelt de Dienst ze (`src/broker/ovh`, tabel `ovh_servers`).

- **Kopen staat uit** tot een eigenaar het aanzet (*Aanbod → Servers bij OVHcloud*). Dan nog koopt de Dienst alleen voor een betaalde bestelling, of als een cloud bij verhuizen
  een server extra nodig heeft, met een hoogste aantal per dertig dagen. Kost een server meer dan 10% boven je kostentabel, dan koopt hij niet, want dan klopt je prijs niet meer.
  In al die gevallen wacht de bestelling en krijg jij een mail (`grenzen.ts`).
- **Nooit twee keer.** Valt de verbinding weg op het moment van kopen, dan weet niemand of er gekocht is. De server komt dan op *Kijk hiernaar*, met een mail. Jij vult het bestelnummer
  in of zegt dat er niets gekocht is.
- **De klant** merkt alleen de stap *Servers klaarzetten*. Zijn cloud vraagt een server via `/v1/servers/ovh/…` (`proxy.ts`) en ziet alleen zijn eigen servers. Is er een onderweg, dan antwoordt de
  Dienst `server_onderweg` en vraagt de cloud het elke minuut opnieuw, zes uur lang zonder dat het als mislukt telt. Naast het pakket mag er één server extra zijn, voor verhuizen.
- **Na een klant** wordt de server opnieuw ingericht en de lege ruimte één keer volgeschreven. Pas daarna gaat hij naar een volgende klant. Zolang niemand hem nodig heeft is hij opgezegd en loopt hij af op de dag
  tot wanneer betaald is. Bij een opgezegde klant loopt de huur door tot het einde van de nazorg (30 dagen).
- **Een jaar vast.** Legde een klant een jaar vast, dan zegt het beheer na de bedenktijd bij welke server jij dat bij OVHcloud ook kunt doen, en wat het scheelt. Dat doe je zelf in het beheer van OVHcloud;
  de Dienst leest elke dag tot wanneer hij vastligt.
- **Uitgaande mail** over poort 25 houdt OVHcloud tegen. Dat maakt niet uit: clouds van de Dienst versturen via Scaleway.
- **Geen eigen slot op de schijf.** De schijf van een VPS is niet door ons versleuteld; de back-ups zijn dat wel.

Alles is getest tegen een nagebootste OVHcloud (`test/helpers/nep-ovh.ts`, `test/dienst-ovh.test.ts`), gebouwd volgens developers.eu.ovhcloud.com/reference.

### Plekken en prijzen in `bundles.json`

In `bundles.json`: gebruik alleen regio's die de console kent (`nl-ams-1`, `nl-ams-2`, `nl-ams-3`, `fr-par-1`, `pl-waw-1`) en
controleer of het formaat in die zone te koop is. Een prijswijziging geldt voor nieuwe bestellingen;
lopende Mollie-abonnementen houden hun bedrag tot de jaarlijkse herziening, zie hieronder (ook als de klant later van bundel wisselt en terug, krijgt hij
de prijs die op dat moment in `bundles.json` staat).

## Eerlijke prijs: verdeling en herziening

In het beheer onder **Prijs en herziening** (`src/broker/prijs`, `web-dienst/prijs.js`).

- **Verdeling.** Klanten zien bij elk pakket, bij hun abonnement en op de factuur waar hun geld heen gaat: servers, opslag, betaling en
  domeinnaam, onze vergoeding en btw. De kosten zijn de schattingen van het scherm Kosten. Op de factuur staan ze zoals ze waren toen er
  betaald werd. Een nieuwe Dienst laat de verdeling zien; een Dienst die al klanten had, zet dat zelf aan. Zijn de kosten hoger dan de
  prijs, of kennen we een prijs niet, dan ziet de klant geen verdeling.
- **Herziening.** Hooguit één keer per jaar gaat het bedrag van lopende abonnementen mee met de kosten, omhoog en omlaag. Per cloud
  staat in `prijs_basis` bij welke servers en kosten zijn bedrag hoort; alleen het verschil met nu telt (plus btw), dus de vergoeding
  blijft gelijk. Een eigenaar bekijkt de lijst en bevestigt hem. Niets gaat vanzelf in. Klanten krijgen minstens 60 dagen vooraf bericht
  in de app, en per mail als de Dienst mail verstuurt. Intrekken kan tot het eerste bedrag is ingesteld.
- **Mollie.** Een nieuw bedrag in een abonnement geldt volgens Mollie voor alle toekomstige betalingen
  (<https://docs.mollie.com/reference/update-subscription>). De Dienst zet het daarom pas om als `nextPaymentDate` op of na de
  ingangsdatum valt. Wisselt een klant voor die tijd zelf van bundel of gebruikers, dan vervalt de wijziging voor hem.
- De voorbeeldvoorwaarden (paragraaf 3) beschrijven dit. Zonder die afspraak in de gepubliceerde tekst kan een herziening niet. Laat
  een jurist de tekst nakijken; zolang mail dicht is, is een bericht in de app misschien niet genoeg.

- **Prijs bij gelijke vergoeding** (`prijs/vast.ts`). Per pakket onthoudt de Dienst wat hij overhoudt. Koopt hij goedkoper in en past hij de kosten aan, dan
  zegt het scherm welke prijs daarbij hoort. De eigenaar neemt hem over voor nieuwe klanten; wie al klant is gaat mee met de herziening. Kiest hij zelf een
  prijs bij Aanbod, dan is de vergoeding die daarbij hoort de nieuwe vaste.

### Goedkopere opslag en een domeinnaam apart

Twee keuzes waarmee de kosten van een pakket omlaag gaan. Het scherm *Prijs en herziening* zegt daarna welke prijs bij dezelfde vergoeding hoort.

- **Back-ups in goedkopere opslag** (per pakket, Aanbod, *Servers en opslag wijzigen*; `zuinig` bij de opslag van de bundel). De cloud van een nieuwe klant
  schrijft zijn back-ups dan in de goedkope soort van Scaleway (één plek binnen de regio in plaats van meerdere). De werkkopie, de database en kleine bestanden blijven
  in gewone opslag, en een cloud met maar één opslag gebruikt het nooit (`laagBijSchrijven` in `src/cluster/lagen.ts`). Wie al klant is houdt wat hij heeft.
  De prijs per GB staat bij Kosten (`storageZuinigGbMonthly`, standaard 0.0088). Dat bedrag is een aanname voor 2027: vergelijk het met je factuur.
- **Domeinnaam apart** (`src/broker/prijs/domeinnaam.ts`, instelling `domein_apart`, standaard uit). De kosten per klant (`customerMonthly`) bevatten een domeinnaam
  (`domeinMonthly`, standaard 1.00), ook voor wie een gratis adres of een eigen domeinnaam gebruikt. Staat dit aan, dan telt die alleen mee bij wie er een via ons
  registreert of naar ons verhuist, en die betaalt hem bovenop zijn pakket: wat hij ons kost met btw, of een hogere prijs die de eigenaar kiest.
  `GET /v1/info` geeft per pakket `metDomein` (de hele prijs, ook bij een jaar vast) en `domeinPrijs`; een bestelling met een domeinnaam stuurt dat bedrag als
  `domeinPrijs` mee, anders weigert de Dienst (een oudere app laat het niet zien). Wie al klant was met een domeinnaam via ons, betaalt hem al: zijn bedrag blijft gelijk.
  Wie er geen heeft, gaat bij de volgende herziening omlaag.

### Een jaar vast

Staat uit tot een eigenaar het aanzet (`prijs/jaar.ts`, `prijs/jaarstand.ts`). Keuzes van Rene, 29-12-2026: een korting mag niet ten koste gaan van de
vergoeding, en wie een jaar vastlegt kan niet tussentijds stoppen en krijgt geen geld terug.

- **De prijs.** De korting is hooguit wat wij besparen: servers met een prijs in `serversJaar`, en elf betalingen minder. Over twaalf maanden blijft er
  minstens evenveel over als bij losse maanden. De eigenaar mag een hogere prijs kiezen, geen lagere; stijgen de kosten, dan stijgt de laagste prijs mee.
- **Bestellen** met `termijn: "jaar"` (`POST /v1/orders`). De eerste betaling is het hele jaar; het abonnement bij Mollie begint een jaar later met het gewone
  maandbedrag (`orders.amount`). Daardoor kloppen opzeggen (tot het einde van het jaar), de herziening (pas daarna) en de factuur (twaalf maanden) vanzelf.
- **Dat jaar** liggen pakket, gebruikers en extra opslag vast. Meer nodig? Dan vraagt de klant dat, en kan de aanbieder ruimte zonder kosten geven.
- **Wat wel terugkomt.** Binnen 14 dagen ontbinden geeft het hele bedrag terug. Stopt de aanbieder of levert hij niet, dan ook; dat doet hij met de hand
  bij Terugbetalen. Zo staat het in de voorbeeldvoorwaarden. Laat een jurist die nakijken, zeker voor consumenten.
- **Het einde.** 45 dagen vooraf krijgt de klant één keer bericht, in de app en per mail. Daarna loopt het per maand door en is het elke maand opzegbaar.
  Opnieuw een jaar kiezen, of tijdens het abonnement overstappen naar een jaar, kan nog niet.
- Klanten zien de keuze pas als de gepubliceerde voorwaarden hem noemen (of als de aanbieder een eigen pagina met voorwaarden heeft).
- **Inkopen op jaarcontract doe je pas na de bedenktijd**: zegt een klant binnen 14 dagen af, dan zit je anders zelf aan het jaar vast.

## De weg van een klant in de app

Wie zijn cloud laat regelen, ziet niets van sleutels, servers of DNS (`web-console/klant.js`). Vier stappen:

1. **Je e-mailadres.** Eerst komt er een kluis op de telefoon (`POST /api/setup/klant`), dan logt de klant in met een code. Dat adres is meteen ook
   zijn meldadres, tenzij het onder zijn eigen domein valt.
2. **Je adres.** Een naam onder jouw zone voor gratis adressen (de app stelt een vrije naam voor), een nieuwe domeinnaam, of een die hij al heeft. De app
   laat alleen zien wat jij kunt leveren: zonder gratis adressen en zonder Openprovider (`domeinen: false` in `GET /v1/info`) blijft alleen de eigen
   domeinnaam over, en die moet de klant zelf instellen. Bij *Klaar voor klanten* staat dan een waarschuwing.
3. **Je pakket**, met wat hij op de wachtlijst koos al ingevuld, en betalen met iDEAL.
4. **Je cloud.** Na het betalen bewaart hij zijn herstelsleutel, en daarna start de cloud zonder dat hij nog iets doet. Gaat de app onderweg dicht, dan
   gaat hij verder waar hij was. Heeft de aanbieder even geen servers over, dan wacht de app en probeert hij het opnieuw. Sluit hij hem tijdens het starten, dan komt er geen tweede server (`console.startPoging`).

Wie zo'n cloud huurt, krijgt een eenvoudig overzicht (`web-console/huur.js`): openen, abonnement, hulp en inloggen op de computer. Servers en back-ups
staan bij elkaar onder *Techniek*. Wijst een eigen domeinnaam nog niet naar de Dienst, dan staan daar de twee nameservers met uitleg.

De link in een uitnodiging (`/uitnodiging/<code>`) opent een pagina die zegt hoe je de app installeert en daarna bij deze aanbieder begint.

## Wat er gebeurt na betaling

1. **DNS-zone** bij deSEC (met DNSSEC-sleutels).
2. **Domein**: registreren of verhuizen bij Openprovider met nameservers `ns1.desec.io` en `ns2.desec.org`
   en de DNSSEC-sleutel. Bij een eigen domein moet de klant die nameservers zelf instellen.
3. **Scaleway-project** `eigen-cloud-<klant>-<bestelling>`.
4. **IAM**: applicatie, policy (alleen dat project) en een API-sleutel.
5. **Mail**: domein bij Scaleway TEM; DKIM (en DMARC als die er nog niet is) in de zone. SPF niet: dat
   beheert het cluster zelf en voegt `spfExtra` uit het pakket toe.
6. **DNS-token** voor de proxy.
7. **Klaar**: het pakket wordt versleuteld bewaard en de klant krijgt een mail.

Elke stap kijkt eerst of het onderdeel al bestaat; opnieuw proberen maakt dus niets dubbel. Tijdelijke
fouten (netwerk, 5xx, 401, 429) worden steeds later opnieuw geprobeerd; na 10 keer krijg je een mail.
Een blijvende fout (andere 4xx) zet de bestelling op *mislukt*, met een leesbare melding, en je krijgt
een mail. Na oplossen: in het beheer bij de klant **Opnieuw proberen** (of `dienst:cli -- opnieuw <id>`).

Een gemiste Mollie-webhook wordt opgevangen: open eerste betalingen worden tot 48 uur lang elke 5 minuten
zelf nagekeken.

## Abonnement zelf regelen (in de app)

Onder **Abonnement** ziet de klant zijn bundel, de volgende betaaldatum, de betaalmethode (bijv.
"NL** **** **** 1234" of "Visa •••• 4242"), alle betalingen met hun factuur, en eventueel een openstaand bedrag.
Hij kan daar zelf:

- **Van bundel wisselen.** Kan alleen als de cloud klaar is en de betalingen in orde zijn. Het Mollie-abonnement
  krijgt het nieuwe bedrag (en een nieuwe omschrijving, uniek per klant dankzij het korte ordernummer). **Er is
  geen verrekening naar rato:** de lopende maand blijft zoals betaald, het nieuwe bedrag geldt vanaf de
  volgende betaling. Het pakket wordt wél meteen bijgewerkt: de console mag direct extra servers bouwen en de
  bewaker rekent meteen met de grenzen van de nieuwe bundel. Bij teruggaan naar een kleinere bundel moet de
  console zelf servers weghalen: dat doet hij meteen na het wisselen (`src/console/bundel.ts`, nooit de leider), en lukt het dan
  niet, de volgende keer dat de klant zijn abonnement opent. De bewaker meldt het als er toch te veel blijven draaien.
  Naar een pakket met één server gaat niet vanzelf; dat vraagt de klant aan.
- **Betaalmethode wijzigen.** De klant betaalt € 0,01 (eerste betaling; daarmee maakt Mollie een nieuwe
  machtiging). Als die betaald is, zet de dienst de nieuwe machtiging op het abonnement (`mandateId`) en stort
  de cent terug. Lukt het terugstorten niet (bijv. te weinig saldo bij Mollie), dan komt dat alleen in het
  logboek (`mandate-refund-error`); de wijziging gaat gewoon door. Voor de cent komt geen factuur.
- **Achterstand betalen.** Een eenmalige betaling (geen incasso) van alles wat nog openstaat. Dat kan ook als het
  abonnement is opgeschort (dan gaat de cloud daarna vanzelf weer aan) of opgezegd.
- **Opzegging terugdraaien.** Zie *Opzeggen* hieronder.
- **Domein meenemen.** Bij een geregistreerd of verhuisd domein (klaar of opgezegd) haalt de dienst de
  verhuiscode op bij Openprovider. Bij een eigen domein kan dat niet; dat beheert de klant al zelf.

## Overstappen naar een andere aanbieder

Een klant kan met zijn cloud naar een andere aanbieder (een andere Dienst van de lijst) of naar zelf beheren. De
console regelt dat (paneel *Abonnement* → *Overstappen*, zie de README): bestellen bij de nieuwe aanbieder, de cloud
laten slapen, de opslag kopiëren, de instellingen omzetten, wakker worden bij de nieuwe aanbieder en hier opzeggen. Wat
de Dienst daarbij doet:

- **Gratis adres van de adressendienst**: de nieuwe aanbieder bestelt `mode: "sub"` met de `transferCode` en neemt het
  adres over (zie 4b). Hier hoeft niets.
- **Eigen domein, of geregistreerd/verhuisd via ons**: deSEC-zonenamen zijn uniek over alle accounts, dus de zone moet
  hier weg voordat de nieuwe aanbieder hem kan maken. De console vraagt dat pas aan als de cloud slaapt:
  `POST /v1/orders/:id/dns-vrijgeven {overstap: true}` (klanttoken). Alleen bij `own`, `register` en `transfer` (een
  gratis adres: 400). Zolang het abonnement loopt alleen met `{overstap: true}` (anders 409); na opzeggen ook zonder.
  Nog eens aanroepen verandert niets. Bij een domein dat wij registreerden gaat eerst DNSSEC uit bij het register
  (Openprovider `PUT /domains/{id}` met `is_dnssec_enabled: false`): de nameservers blijven `ns1.desec.io`/`ns2.desec.org`,
  maar de nieuwe zone heeft andere sleutels; zonder DS-records blijft het domein bereikbaar tot de nieuwe aanbieder de
  verhuizing (met de verhuiscode) afrondt en zijn eigen sleutels zet. Bij een eigen domein beheert de klant de DS-records
  zelf (`dnssec: "zelf"`); de console laat hem na het overstappen de nieuwe zien (`kit.ds` van de nieuwe aanbieder).
- **Wachten bij de nieuwe aanbieder**: bestaat de zone nog in een ander deSEC-account (deSEC antwoordt 409, of 400 met
  "conflict"), dan mislukt de stap *DNS-zone* niet maar wacht hij: de stap blijft *bezig* met de tekst "Wacht tot je
  vorige aanbieder je DNS vrijgeeft", wordt elke `BROKER_LOOP_MS` opnieuw geprobeerd (zonder oplopende wachttijd en
  zonder de mail na 10 pogingen) en de stappen die de zone niet nodig hebben (project en sleutel bij Scaleway) lopen
  alvast door. Na een dag wachten krijgt `BROKER_ADMIN_EMAIL` één mail (de zone kan ook bij iemand anders staan).
- **Terug** (overstappen mislukt): de nieuwe aanbieder zegt op en geeft de zone vrij; daarna zet
  `POST /v1/orders/:id/dns-terug` de zone hier weer neer, met DKIM van de mail-relay en de acme-verwijzingen, en zet
  DNSSEC weer aan bij een domein dat wij registreerden. 409 zolang de zone nog bij de andere aanbieder staat. Bij een
  gratis adres van de adressendienst: `{transferCode}` (de nieuwe code uit het pakket van de andere aanbieder) en het
  adres komt terug.
- **Na het overstappen** zegt de console het abonnement hier op. De cloud sliep al (alle servers weg; servers die nog
  bestonden heeft de console met de projectsleutel weggehaald). Buckets en project ruim je na de opzegtermijn op zoals
  bij elke opzegging (handmatig, zie *Opzeggen*).

## Facturen

Elke echte betaling krijgt een factuur: de eerste betaling, elke maandelijkse incasso en een betaalde
achterstand (niet de € 0,01 van een nieuwe betaalmethode). De klant krijgt een korte mail ("Factuur
EC-2026-0001") en bekijkt of print de factuur in de app.

- **Nummering**: `EC-<jaar>-<volgnummer>` met vier cijfers, doorlopend per jaar en zonder gaten (het nummer wordt
  in dezelfde databasetransactie toegekend als de factuur wordt opgeslagen). Factuurdatum = de dag waarop de
  betaling binnenkwam bij de dienst.
- **Btw**: de bedragen zijn inclusief btw. De dienst rekent terug: bedrag excl. btw = incl. / (1 + btw%),
  afgerond op centen; het btw-bedrag is het verschil, zodat excl. + btw altijd precies het betaalde bedrag is.
  Bijvoorbeeld € 34,95 = € 28,88 + € 6,07 btw (21%).
- **Inhoud**: jouw bedrijfsgegevens (`BROKER_COMPANY_*`), de gegevens van de klant (naam, bedrijf en adres van
  de domeinhouder als die er is, plus het e-mailadres), de omschrijving met de periode (bijv. "10 oktober –
  9 november 2026"), excl./btw/incl. en "Betaald op … via …".
- **Vastgelegd**: alle gegevens van een factuur worden bij het maken versleuteld bewaard. Een latere wijziging
  van je bedrijfsgegevens, btw-tarief of bundel verandert oude facturen dus niet. Stel `BROKER_COMPANY_*` in
  vóórdat de eerste klant betaalt.
- Eén factuur per betaling, ook als Mollie de webhook twee keer stuurt.
- **Je eigen boekhouding blijft nodig.** De dienst maakt facturen, maar doet geen boekhouding en geen
  btw-aangifte. Neem de facturen (`facturen`) en de uitbetalingsoverzichten van Mollie (*settlements*, met
  de kosten die Mollie inhoudt) mee in je administratie. Creditnota's (bijv. bij een terugboeking of
  chargeback) maakt de dienst niet; die maak je zelf.
- Betalingen van vóór deze versie hebben geen factuur gekregen.

## Beheer vanaf de opdrachtregel

Alles hieronder kan ook in het beheer (`/beheer`, in de app **Beheer openen**): klanten en bestellingen (Klanten; ook
opnieuw proberen, opschorten, hervatten, opruimen en het gratis adres teruggeven), de bewaker (Kosten → *Nu
controleren*), facturen (Geld), eigenaren en medewerkers met *Tweede stap wissen* (Medewerkers) en de sleutel (Op de
lijst). De opdrachtregel is voor wie de Dienst zelf met Docker draait. Dezelfde omgevingsvariabelen en datamap als de dienst:

```bash
npm run dienst:cli -- klanten              # alle klanten en hun bestellingen
npm run dienst:cli -- order <id>           # details, stappen en laatste gebeurtenissen
npm run dienst:cli -- opnieuw <id>         # mislukt klaarzetten opnieuw proberen
npm run dienst:cli -- opschorten <id>      # sleutel intrekken + servers uit (gegevens blijven)
npm run dienst:cli -- hervatten <id>       # nieuwe sleutel; de console haalt het nieuwe pakket op
npm run dienst:cli -- opruimen <id>        # na opzegging: laat zien wat er weg zou gaan
npm run dienst:cli -- opruimen <id> --zeker
npm run dienst:cli -- bewaker              # nu op te veel servers controleren
npm run dienst:cli -- facturen             # alle facturen: nummer, datum, bedrag, bestelling
npm run dienst:cli -- facturen <id>        # alleen die van één bestelling
npm run dienst:cli -- eigenaar <e-mail>    # eerste (of extra) eigenaar voor het beheer
npm run dienst:cli -- medewerkers          # alle medewerkers, hun rol en tweede stap
npm run dienst:cli -- tweede-stap-wissen <e-mail>   # telefoon kwijt: opnieuw laten instellen
npm run dienst:cli -- sleutel              # publieke sleutel van je Dienst, met een regel voor aanbieders.json
npm run dienst:cli -- adres-vrijgeven <id> [--zeker]   # gratis adres (adressendienst) van een opgezegde bestelling teruggeven
```

`klanten` laat per bestelling ook het maandbedrag en het aantal facturen (en het betaalde totaal) zien.

In Docker: `docker exec dienst node dist/broker/cli.js klanten`.

**Betalingsproblemen.** Mislukt een maandelijkse incasso, dan krijgen klant en jij een mail en staat de
bestelling op *betalingsprobleem*. De cloud blijft werken. Mollie probeert het zelf nog een paar keer, ongeveer elke dag
([docs.mollie.com/payments/recurring](https://docs.mollie.com/payments/recurring), nagekeken 27-12-2026); al die pogingen
tellen hier als één maand (`src/broker/incasso.ts`). Lukt geen enkele poging, dan stopt Mollie het abonnement zonder bericht.
Daarom kijkt de Dienst het elke dag na. Is de incasso gestopt, dan krijgen klant en jij een mail en staat het bij
*Achterstanden*; zodra de klant betaalt of een betaalmethode kiest, begint er een nieuw abonnement. Over maanden waarin zo
niets is afgeschreven, komt er later geen rekening meer: neem dus contact op als iemand niet reageert. De klant ziet het
openstaande bedrag in de app (onder Abonnement) en kan het daar in één keer betalen (iDEAL e.d.); daarna staat
de bestelling weer op *klaar* en krijgt hij een factuur. Lukt Mollie het intussen toch, dan gaat het dubbele vanzelf
terug. Gebeurt het betalen niet, neem dan contact op en schort na
een afgesproken termijn (bijv. 14 dagen) op (in het beheer bij de klant: *Opschorten*). Betaalt de klant daarna, dan gaat zijn
cloud vanzelf weer aan (de servers die toen aan stonden, met een nieuwe sleutel). Schort je op om een andere reden dan betalen, doe dat
dan pas als er niets openstaat: dan gaat hij alleen weer aan als jij *Hervatten* kiest. Lukt de volgende maandelijkse incasso wel, dan
blijft de eerdere maand openstaan (hij is immers nooit betaald) en de bestelling op *betalingsprobleem*. Heb je een achterstand
buiten de dienst om geregeld (bijv. een overschrijving), boek hem dan af in het beheer: bij de klant onder Betalingen
**Al betaald? Afboeken…** (rol Financiën of Eigenaar, met een notitie). De mislukte incasso's krijgen `settled_by =
"hand:<e-mail>"`, de bestelling staat weer op *klaar*; een factuur komt er niet (die maak je zelf).

**Opzeggen.** De klant zegt op in de app; het Mollie-abonnement stopt meteen en alles blijft werken tot
het einde van de betaalde maand (`endsAt`). Daarna bewaar je de gegevens nog 30 dagen, en blijft de cloud draaien. Zolang dat
duurt kan de klant de opzegging in de app terugdraaien: dan komt er een nieuw Mollie-abonnement met de bestaande machtiging,
dat op `endsAt` begint, of morgen als die datum voorbij is. Na het wissen (of na ontbinden) moet hij opnieuw bestellen; zijn
eigen gratis adres kan hij dan weer nemen. `opruimen --zeker`
verwijdert de IAM-applicatie (met sleutels en policy), trekt het maildomein in en schakelt de DNS-toegang
uit. **Handmatig** (bewust, omdat het onherroepelijk is): servers en volumes verwijderen, buckets leegmaken
(de back-upbucket heeft object-lock) en daarna het project verwijderen in de Scaleway-console. De DNS-zone
en de domeinnaam blijven staan tot de klant verhuist of de domeinnaam vervalt (zet dan autorenew uit bij
Openprovider).

## Beheer door de aanbieder (`/beheer`)

Medewerkers beheren de dienst in de browser op `https://<dienst>/beheer`, of in de Eigen Cloud-app (onderdeel
*Aanbieder*, dezelfde pagina's in een WebView). De pagina's staan in `web-dienst/` (gewoon HTML/JS, geen bouwstap) en
worden door de dienst zelf geserveerd, met een strenge Content-Security-Policy. **Docker:** het image moet de map
`web-dienst/` meenemen (`COPY web-dienst ./web-dienst` in de `Dockerfile`); zonder die map werkt de API wel, maar is
`/beheer` er niet.

### Eerste eigenaar

Vanuit de app opgezet: dat is het e-mailadres uit de stap *Bedrijf*. Met Docker: zet `BROKER_OWNER_EMAIL=jij@jouwbedrijf.nl`
en start de dienst, of voer één keer `npm run dienst:cli -- eigenaar jij@jouwbedrijf.nl` uit
(Docker: `docker exec dienst node dist/broker/cli.js eigenaar jij@jouwbedrijf.nl`). Open daarna `/beheer`, vraag een code
aan en stel je tweede stap in. Daarna nodig je zelf medewerkers uit (Medewerkers). De laatste eigenaar kan nooit worden
verwijderd of een andere rol krijgen.

### Werkplek

Het plan voor dienstverleners staat in DIENSTVERLENERS.md; de code in `src/broker/werkplek`.

- **Alle clouds**: elke lopende cloud met waarom hij aandacht vraagt (stil, probleem, opslag vol, loopt achter), kans op vertrek, en voor wie
  geld mag zien ook marge en groei. Per cloud blijft één regel per dag bewaard (`gezondheid_dagen`).
- **Klantgroepen**: een cloud zit in hooguit één groep. Een bericht kan naar één groep.
- **Hulpvragen**: toewijzen, voorrang, notities voor collega's, vaste antwoorden, en het oordeel van de klant via een ondertekende link.
- **Storingspagina** (`GET /storingen`): uit tot je hem aanzet; toont alleen berichten die je zelf openbaar plaatst.

### Clouds die je beheert

Een klant kan zijn cloud door de aanbieder laten beheren (`src/broker/beheerd`). Hij kiest dat op de wachtlijst of bij het bestellen, en kan het
later wijzigen bij Abonnement. Het zit in de prijs van de bundel. Bij Aanbod zet je de keuze uit; wie het al koos, houdt het.

- **De herstelsleutel heeft alleen de klant** (keuze van Rene, 27-12-2026). Hij zet zijn cloud zelf op in de app. De Dienst bouwt hem dus niet
  en kan ook niets terughalen als de sleutel kwijt is.
- **Onderweg** (Alle clouds): wie wil dat jij beheert en nog niet draait, met waar hij is gebleven: toegelaten, besteld, betaald, klaar.
- **Wij beheren**: een eigen filter bij Alle clouds. Zo'n cloud vraagt al na twee dagen aandacht als hij nog niet gestart is, in plaats van na
  een week. Meldt hij zich niet, dan leest de klant dat jij het uitzoekt.
- **Herstarten** kan per server op de pagina van een klant (Kosten en marge, Servers bekijken). Er wordt niets gewist, en binnen vijf
  minuten gaat er geen tweede server van dezelfde klant uit.
- De rest werkt zoals bij elke klant: regels per klantgroep, vanzelf bijwerken, hulpvragen, en meekijken als de klant dat toestaat.

### Wederverkopers

Een wederverkoper biedt Eigen Cloud onder zijn eigen naam aan zijn klanten aan (`src/broker/wederverkoop`). De Dienst levert, factureert en
blijft de contractpartij; dat staat ook op de uitnodigingspagina.

- **Toegang**: zijn medewerkers hebben de rol `wederverkoper` met alleen het recht `eigen`. Elke gewone beheerroute weigert hen; hun eigen
  routes staan onder `/v1/admin/eigen/…` en zoeken alleen binnen hun klanten. `test/dienst-wederverkoop.test.ts` loopt alle routes na.
- **Klanten**: wie bestelt met een code van een wederverkoper hoort vanzelf bij hem. Je kunt een klant ook met de hand koppelen.
- **Vragen** gaan eerst naar hem (uit te zetten); hij kan ze doorzetten. De Dienst ziet alle vragen.
- **Aandeel**: een percentage (standaard 25%) van onze vergoeding: wat er van een betaling overblijft na btw en de geschatte kosten, min wat
  terugging. De vergoeding ligt vast op het moment van betalen (`wederverkoop/vergoeding.ts`) en is nooit minder dan nul. Is de prijs van een
  server nog niet ingevuld bij Kosten, dan kun je die maand nog niet afrekenen. Een ander percentage geldt vanaf de volgende maand. Afspraken
  van eerder gaan over de omzet tot je ze zelf omzet. De Dienst maakt niets vanzelf over; je legt zelf vast dat een maand betaald is.
- Een wederverkoper ziet e-mailadressen van klanten. Sluit dus een verwerkersovereenkomst met hem en noem hem in je privacyverklaring.

### Meekijken bij een klant

Met **Meekijken…** op de pagina van een klant krijgt een medewerker (recht `tickets`, of een wederverkoper bij zijn eigen klant) een link naar
de cloud van die klant met een bewijs dat tien minuten en één keer werkt. De cloud vraagt met zijn eigen sleutel bij
`POST /v1/orders/:id/helper` wie dat is. Zonder de code die de klant zelf maakt, geeft de link niets. Zie DIENSTVERLENERS.md.

### Klussen en het collectief

Beide staan uit tot de aanbieder ze aanzet, en staan los van het abonnement. De klant vindt ze bij Abonnement (`src/broker/samen`).

- **Klussen**: meedenken, overzetten of laten bouwen. De klant vraagt (het gesprek loopt als hulpvraag), de aanbieder doet een voorstel:
  een schatting in kwartieren of een vaste prijs. Pas na akkoord op dat bedrag begint het werk; meer tijd vraagt een nieuw akkoord.
  Zonder "begin meteen" kan er in de bedenktijd geen tijd worden geschreven. De klant betaalt als het klaar is en krijgt een factuur.
  Stopt hij, dan betaalt hij wat er gedaan is. Een wederverkoper krijgt hier geen aandeel van. Het slot op bestellen geldt ook hier.
- **Collectief**: een afspraak, geen rechtsvorm. Leden sturen wensen in (de aanbieder bekijkt ze eerst), stemmen, en kunnen samen een
  wens betalen. Een toezegging is terug te nemen tot de bouw begint en altijd 14 dagen; is er meer toegezegd dan nodig, dan betaalt
  ieder naar verhouding minder. De cijfers van een afgelopen jaar rekent de Dienst uit; vaste lasten en inkoopvoordeel vult de aanbieder in.

### Regels en pakketten

Bij **Regels en pakketten** (recht `offering`) kies je per instelling of de klant hem zelf kiest, of hij vooraf ingevuld is, of vastgezet, voor
alle klanten of per klantgroep. Per bundel kies je welke onderdelen erbij horen; wie een bundel kiest, ziet wat er niet bij zit. Het reist mee met de
gezondheidsmelding: de cloud stuurt in `kent` welke instellingen en onderdelen hij heeft (namen, geen keuzes van gebruikers) en krijgt in `regels`
terug wat er geldt. Een cloud die iets nog niet kent, slaat het over tot hij is bijgewerkt.

**Vanzelf ruimte maken** (`zelf-ruimte`) is ook zo'n onderdeel, al is het geen app. Het staat standaard aan: grote bestanden die een klant drie maanden niet
opende, gaan van zijn servers en blijven in de opslag (CLUSTER.md). De klant krijgt een week van tevoren bericht en kan nee zeggen bij *Opslag en kosten*; prijzen ziet
hij daar niet. Het ophalen uit de opslag betaalt de aanbieder. Wil je dat niet, haal het vinkje dan weg bij die bundel. De keuze van de klant blijft bewaard.
Er gaat alleen iets van een server als de opslag op twee plekken staat. Bij elke bundel uit het beheer is dat zo (`checkStorage`); bij eigen bundels uit
`bundles.json` zonder tweede plek gebeurt er niets.

### Rollen

| Rol | Mag |
|---|---|
| **Eigenaar** | Alles: ook medewerkers, huisstijl, het logboek en (als hij op deze server draait) de adressendienst |
| **Beheer** | Klanten en clouds inzien en opschorten/hervatten/opzeggen/opnieuw/opruimen, kosten, aanbod (bundels en prijzen), uitnodigingscodes, berichten, hulpvragen |
| **Support** | Klanten en clouds inzien (zonder abonnement en kosten), hulpvragen beantwoorden, berichten lezen |
| **Financiën** | Klanten inzien, betalingen, facturen, achterstanden, terugbetalen, omzet, kosten |

Rechten (in `src/broker/staff.ts`, `PERMISSIONS`): `customers.read`, `customers.act`, `costs`, `money`, `refund`, `offering`,
`invites`, `announcements.read`, `announcements`, `tickets`, `health`, `staff`, `brand`, `audit`, `adressen`. `GET /v1/admin/me` geeft de
rechten van de ingelogde medewerker; de pagina's tonen alleen wat mag, de API controleert het altijd zelf (anders 403).

### Inloggen: altijd twee stappen

1. **Code per mail**: `POST /v1/admin/auth/start {email}` → altijd 202 (alleen medewerkers krijgen echt een mail, zodat
   niemand kan uitzoeken wie medewerker is); zelfde code-regels als bij klanten (6 cijfers, 15 minuten, 5 pogingen, 5 codes
   per adres per uur). `POST /v1/admin/auth/verify {email, code}` → `{pending, next: "enrol"|"second", methods: ["totp","device"]}`.
   `pending` is een tijdelijke aanmelding (10 minuten, 5 foute pogingen), géén sessie.
2. **Tweede stap (verplicht)**. Bij de eerste keer (`next: "enrol"`) stelt de medewerker er één in:
   - **Authenticator-app (TOTP, RFC 6238)**: `POST /v1/admin/auth/enrol/totp {pending}` → `{secret, uri, qrSvg}` (`otpauth://totp/…`,
     SHA1, 6 cijfers, 30 s); `POST /v1/admin/auth/enrol/totp/confirm {pending, code}` → sessie. Inloggen: `POST /v1/admin/auth/totp {pending, code}`.
     Eén stap (30 s) speling naar voren en achteren; een gebruikte code (of een oudere) werkt niet nog eens.
   - **Toestelsleutel (vingerafdruk)**: `POST /v1/admin/auth/challenge {pending}` → `{challenge, message}`; de app ondertekent
     `message` = `eigen-dienst-login:<challenge>`; `POST /v1/admin/auth/enrol/device {pending, publicKey, signature, label}` → sessie.
     Inloggen: `challenge` en dan `POST /v1/admin/auth/device {pending, signature, publicKey?}`. Elke uitdaging werkt één keer.
3. **Sessie**: `{token, staff, permissions}`. Daarna `Authorization: Staff <token>`. Het token (32 willekeurige bytes) staat alleen
   als hash in de database en vervalt na **12 uur niets doen**. Klanttokens (`Bearer`) werken niet in het beheer en andersom.

Ingelogd kan een medewerker onder *Mijn account* een tweede methode toevoegen of weghalen (`/v1/admin/me/totp`,
`/v1/admin/me/device`, …), maar nooit de laatste. Telefoon kwijt? Een eigenaar wist de tweede stap (Medewerkers →
*Tweede stap wissen*, of `dienst:cli -- tweede-stap-wissen <e-mail>`); de medewerker stelt hem bij de volgende keer opnieuw in.

### Brug met de app (vingerafdruk)

De pagina's roepen deze functies aan als `window.EigenNative` ze heeft (in de app); in een gewone browser is alleen de
authenticator-app beschikbaar.

| Functie | Wat de app doet | Antwoord |
|---|---|---|
| `EigenNative.dienstKey(origin)` | Geeft de publieke sleutel van **deze Dienst** (`origin` = `location.origin`, bijv. `https://dienst.jouwbedrijf.nl`). Bestaat er nog geen, dan maakt de app een ECDSA P-256-sleutelpaar in de Android Keystore (`KeyGenParameterSpec` met `PURPOSE_SIGN`, `DIGEST_SHA256`, `setUserAuthenticationRequired(true)`, biometrie). Eén sleutel per origin. | SPKI (DER) als base64 (`publicKey.getEncoded()`) |
| `EigenNative.dienstSign(challenge, origin)` | Toont de vingerafdrukvraag (BiometricPrompt met `CryptoObject`) en ondertekent de UTF-8-tekst `eigen-dienst-login:<challenge>` met `SHA256withECDSA` met de sleutel van `origin`. | Handtekening als base64: DER (zoals Android hem geeft) of 64 bytes r‖s |
| `EigenNative.deviceName()` *(optioneel)* | Naam van het toestel, bijv. "Pixel 8 van Rene" | tekst |

Antwoorden mag op drie manieren: direct een niet-lege tekst teruggeven, een Promise teruggeven, of (gebruikelijk op Android,
want de vingerafdrukvraag is asynchroon) een lege tekst teruggeven en later in de WebView
`window.eigenDienstKey(waarde, fout)` resp. `window.eigenDienstSigned(waarde, fout)` aanroepen (bijv. via
`webView.evaluateJavascript("window.eigenDienstSigned('…', null)")`). Bij annuleren of een fout: `waarde` = `null` en `fout` =
een korte Nederlandse tekst. De pagina wacht hooguit 2 minuten. De challenge bestaat uit base64url-tekens (veilig in een
JS-tekst). De WebView heeft een gewone `<dialog>` nodig (Chrome-WebView kan dat); `prompt()` wordt niet gebruikt.

### Logboek

Elke handeling in het beheer komt in de tabel `audit` (wie, wat, waarop, wanneer, details): inloggen, tweede stap,
medewerkers, opschorten/hervatten/opzeggen/opnieuw/opruimen, terugbetalen, aanbod, huisstijl, uitnodigingen, hulpvragen en
berichten. Alleen eigenaren zien het (*Logboek*, `GET /v1/admin/audit`). Acties op een bestelling komen ook in de
gebeurtenissen van die bestelling (`staff-suspend` met `by`).

### Beheer-API

Alles met `Authorization: Staff <token>`; fouten als `{error}` (401 niet ingelogd, 403 niet met deze rol, 404, 409, 400; 502
als Mollie of Scaleway een fout gaf).

| Methode en pad | Recht | Wat |
|---|---|---|
| `GET /v1/admin/me` | ingelogd | Medewerker, rechten, huisstijl, `adressendienst` (draait die op deze server) |
| `POST /v1/admin/auth/logout` | ingelogd | Sessie beëindigen |
| `POST /v1/admin/me/name` `{name}` | ingelogd | Eigen naam (klanten zien die bij antwoorden) |
| `POST /v1/admin/me/totp`, `…/totp/confirm {code}`, `DELETE /v1/admin/me/totp` | ingelogd | Authenticator-app toevoegen/weghalen |
| `POST /v1/admin/me/device/challenge`, `POST /v1/admin/me/device {publicKey, signature, label}`, `DELETE /v1/admin/me/device/:id` | ingelogd | Telefoon koppelen/ontkoppelen |
| `GET /v1/admin/overview` | iedereen | Aantallen per status, omzet deze maand, achterstanden, open hulpvragen, ongezonde clouds (wat de rol mag zien) |
| `GET /v1/admin/customers?q=&status=a,b&health=problem&limit=&offset=` | customers.read | Bestellingen met klant, status, gebruikers, gezondheid. `q` zoekt in e-mail, domein, ordernummer en uitnodigingscode |
| `GET /v1/admin/orders/:id` | customers.read | Details: stappen, gebeurtenissen, techniek (zonder geheimen), gezondheid, abonnement (beheer/financiën), kosten, hulpvragen, mogelijke acties |
| `POST /v1/admin/orders/:id/suspend` · `resume` · `cancel` · `retry` | customers.act | Zelfde als de opdrachtregel |
| `POST /v1/admin/orders/:id/cleanup` `{sure?}` | customers.act | Zonder `sure`: alleen het plan |
| `POST /v1/admin/orders/:id/adres-vrijgeven` `{sure?}` | customers.act | Gratis adres (adressendienst) van een opgezegde bestelling teruggeven; zonder `sure` alleen het plan (`actions.adres`) |
| `POST /v1/admin/orders/:id/afboeken` `{note?}` | money | Achterstand buiten de dienst om betaald: mislukte incasso's afboeken, weer *klaar* (`actions.afboeken`; 409 als niets open staat) |
| `POST /v1/admin/bewaker` | customers.act | Bewaker nu draaien → `{findings, enforce}` |
| `PUT /v1/admin/orders/:id/beheerd` `{beheerd}` | customers.act | Beheer van deze cloud overnemen of teruggeven |
| `POST /v1/admin/orders/:id/herstart` `{server}` | customers.act | Eén server opnieuw starten. 409: hij staat uit, of er startte net een andere |
| `GET /v1/admin/beheerd` · `PUT …` `{aan}` | offering | Kunnen klanten kiezen dat jij beheert |
| `GET /v1/admin/orders/:id/servers` | costs | Servers in het Scaleway-project (alle zones), toegestaan aantal, geschatte kosten, prijs en marge |
| `GET /v1/admin/costs` | costs | Per actieve bestelling prijs excl. btw, geschatte kosten, marge en totalen |
| `PUT /v1/admin/costs` `{servers: {formaat: "4.50" \| null}, storageGbMonthly?}` | offering | Geschatte kosten wijzigen (leeg of `null` = formaat weg); gaat voor `bundles.json` |
| `GET /v1/admin/payments?status=&orderId=` | money | Betalingen (zonder de € 0,01), met factuur, terugbetaald en nog terug te betalen |
| `POST /v1/admin/payments/:id/refund` `{amount?, description?}` | refund | Terugbetalen via Mollie (`POST /payments/{id}/refunds`); zonder bedrag: alles wat nog kan |
| `GET /v1/admin/invoices?orderId=` · `GET /v1/admin/invoices/:id` | money | Facturen; één factuur als HTML |
| `GET /v1/admin/arrears` | money | Bestellingen met een betalingsprobleem, openstaand bedrag en mislukte incasso's |
| `GET /v1/admin/revenue?months=12` | money | Per maand (NL-tijd, dag van betalen): incl., excl., btw, terugbetaald, netto, aantal |
| `GET /v1/admin/placement` | offering | Regio's van Scaleway met formaten en live prijzen, plekken voor opslag en de regels (zie *Bundels*) |
| `GET /v1/admin/bundles` · `PUT /v1/admin/bundles/:id` · `DELETE /v1/admin/bundles/:id` | offering | Aanbod; `PUT` voegt toe of wijzigt (alleen meegegeven velden; servers en opslag blijven staan). Verwijderen kan niet zolang klanten de bundel hebben |
| `GET /v1/admin/brand` · `PUT /v1/admin/brand` | brand | Huisstijl: `{name, accentColor:"#rrggbb", contact:{email,phone,website}, termsUrl, privacyUrl}`; lege tekst = terug naar de standaard |
| `PUT /v1/admin/brand/logo` `{dataUrl}` of `{type, data(base64)}` · `DELETE …/logo` | brand | PNG of SVG, hooguit 200 KB; SVG zonder scripts of externe verwijzingen |
| `GET /v1/admin/invites` · `POST /v1/admin/invites {label?, bundle?, maxUses?, expiresAt?}` · `DELETE /v1/admin/invites/:code` | invites | Uitnodigingscodes (8 tekens, getoond als `ABCD-EFGH`) |
| `GET /v1/admin/wachtlijst?stand=wacht\|toegelaten\|afgewezen&q=` · `GET …/:id` | invites | De wachtlijst met aantallen en instellingen; één inschrijving met het bericht dat erbij hoort |
| `POST /v1/admin/wachtlijst {naam, email, hoe?, taal?, toelaten?}` · `POST …/toelaten {ids}` of `{eerste: n}` · `POST …/:id/afwijzen` · `…/terug` · `POST …/:id/bericht {zelf?}` · `DELETE …/:id` | invites | Toevoegen (met `toelaten` meteen aan de beurt), toelaten, afwijzen, terugzetten, bericht mailen (of met `zelf` noteren dat je het zelf stuurde), wissen |
| `PUT /v1/admin/wachtlijst/instelling {open?, mail?, maanden?}` | staff | Inschrijven openzetten, zelf mailen, bewaartijd |
| `GET /v1/admin/tickets?status=active\|open\|answered\|closed\|all&q=` · `GET /v1/admin/tickets/:id` | tickets | Hulpvragen |
| `POST /v1/admin/tickets/:id/messages {message, close?}` · `…/close` · `…/reopen` | tickets | Antwoorden (klant krijgt een mail), sluiten, heropenen |
| `GET /v1/admin/announcements?state=` | announcements.read | Berichten met `state` actief/gepland/afgelopen |
| `POST /v1/admin/announcements {title, body, severity: info\|onderhoud\|storing, startsAt?, endsAt?, audience?: "orders", orderIds?}` · `…/:id/end` | announcements | Bericht plaatsen of beëindigen |
| `GET /v1/admin/health` | health | Alle actieve clouds met hun laatste melding |
| `GET /v1/admin/staff` · `POST /v1/admin/staff {email, role, name?}` · `PATCH /v1/admin/staff/:id {role}` · `DELETE /v1/admin/staff/:id` · `POST /v1/admin/staff/:id/reset` | staff | Medewerkers; een nieuwe medewerker krijgt een mail |
| `GET /v1/admin/audit?limit=&before=&staff=&action=` | audit | Logboek, nieuwste eerst; `before` = id voor de volgende bladzijde |
| `GET /v1/admin/juridisch` | brand | Voorwaarden, privacyverklaring en verwerkersovereenkomst: per document de tekst, versie, datum, wie, eerdere versies; de links die de app laat zien en of dat eigen links zijn (`own`) |
| `GET /v1/admin/juridisch/:soort/voorbeeld` · `POST …/:soort/weergave {body}` | brand | Een voorbeeldtekst uit de gegevens van de Dienst (met `subverwerkers`); de pagina zoals klanten hem zien (HTML, niet bewaard) |
| `PUT /v1/admin/juridisch/:soort` `{body, announce?, summary?}` | brand | Nieuwe versie bewaren en publiceren (ongewijzigd: geen nieuwe versie); `announce`: bericht aan alle klanten (30 dagen). `soort` = `voorwaarden`, `privacy` of `verwerkersovereenkomst` |
| `GET /v1/admin/lijst` | brand | Regel voor `aanbieders.json` (`entry`, met land/omschrijving/`standaard` uit de huidige lijst en `adressen` als de adressendienst hier draait), `opLijst`, `actueel`, `sleutelKlopt`, `nieuweLijst` (de hele lijst met deze regel, om te plakken), `voorwaarden` (`termsUrl`, `privacyUrl`) en `editUrl`. Hetzelfde voor de console: `GET /v1/status/lijst` met het beheertoken |
| `GET /v1/admin/adressendienst` · `GET …/logboek?naam=` · `POST …/namen/:naam/vrijgeven {sure: true}` | adressen | Beheer van de adressendienst op deze server (404 als die er niet draait); zie ADRESSEN.md |

### Extra gebruikers

Een bundel heeft `includes.users` gebruikers. De klant koopt er bij met `POST /v1/orders/:id/users {count}` (`count` = het
totaal aantal extra gebruikers, 0–100; alleen als de cloud *klaar* is). Net als bij bundel wisselen: het Mollie-abonnement
krijgt het bedrag **huidige bundelprijs + count × extraUserMonthly** vanaf de volgende betaling, zonder verrekening, en het
pakket krijgt meteen `users` = inbegrepen + extra. Let op: daarmee gaat de klant ook naar de huidige bundelprijs als je die
intussen hebt veranderd. Bij bundel wisselen gaan de extra gebruikers mee (tegen de prijs van de nieuwe bundel; heeft die
bundel geen prijs per extra gebruiker, dan vervallen ze). De cloud moet de limiet zelf afdwingen met `kit.users`.

### Extra opslag en ruimte per klant

Staat uit tot je het aanzet bij Aanbod (`src/broker/ruimte`). Een klant koopt dan bij in stappen van 100 GB. Zonder eigen prijs betaalt hij
de geschatte kosten met btw: opslag per GB, keer het aantal kopieën. Wie al kocht houdt zijn prijs, ook als hij daarna van bundel wisselt;
de jaarlijkse herziening telt de extra opslag mee. Minder nemen kan alleen als het gebruikte erin past. Op de pagina van een klant geef je
opslag of gebruikers zonder kosten; dat verandert zijn bedrag niet, ook niet bij een herziening. Bij 90% en bij vol krijgt de klant één
bericht. Er wordt nooit iets geblokkeerd, gewist of vanzelf bijgekocht.

### Alleen hulp

Voor wie zijn servers, opslag en adres op eigen naam heeft en die zelf betaalt (`src/broker/apart`). Staat uit tot je het aanzet bij Aanbod,
met een vast bedrag per maand (vooraf ingevuld: 7,50 met btw, een eigen aanname). De klant bestelt het in de beheerapp van zijn cloud
(`src/console/hulp.ts`, `web-console/hulp.js`). De Dienst maakt niets aan en krijgt geen sleutel: alleen een code waarmee de cloud zijn
gezondheid meldt. Met die code kom je niet bij DNS of iets anders. Regels van de aanbieder, een ander pakket, opschorten en opruimen gelden
hier niet, updates volgt de cloud zoals elke eigen cloud, en na opzeggen blijft alles draaien. Bestellen valt onder hetzelfde slot als de bundels.

### Inloggen bij Google

Met de knop "Doorgaan met Google" halen klanten hun agenda's, contacten en taken op door alleen in te loggen (`src/broker/google.ts`). Google wil dat
er voor al die clouds één aanmelding is en dat het geheim daarvan nergens openbaar staat. Daarom heeft alleen de Dienst het. Je stelt het in bij Aanbod:

- **Wie ziet de knop**: niemand (zo begint het), één cloud om te proberen, of alle klanten. Zet hem pas voor iedereen aan als Google je heeft goedgekeurd.
- **Je aanmelding bij Google**: de Client ID en het Client secret. Het scherm toont welk adres en welke rechten je bij Google opgeeft.
- Zonder gepubliceerde privacyverklaring gaat de knop niet open. In het voorbeeld (*Voorwaarden en privacy*) staat dan vanzelf een hoofdstuk over Google.

Zo loopt het: de cloud vraagt de Dienst om het adres van Google, de klant logt daar in, en Google stuurt hem naar `/google/terug` bij de Dienst. Die laat
zien naar welke cloud het gaat en stuurt pas na een tik door. De cloud wisselt de code daarna in bij de Dienst, die er alleen het geheim aan toevoegt.
De Dienst ziet de toegang dus langskomen, maar bewaart en logt er niets van. Wie onderweg een code onderschept, heeft daar niets aan: er hoort een
bewijs bij dat alleen die ene cloud heeft (PKCE). Ophalen doet de cloud zelf, rechtstreeks bij Google. De knop vraagt nooit om Drive of Gmail.

Ligt de Dienst plat of zet je de knop uit, dan wacht het bijwerken tot hij er weer is; gekoppeld blijft het. Wie de koppeling verwijdert of de cloud verlaat, wordt ook bij
Google afgemeld (`src/koppelingen/intrekken.ts`).

```
POST /v1/orders/<orderId>/google/begin      Authorization: Token <kit.dns.token>   → { "adres": "https://accounts.google.com/…" }
POST /v1/orders/<orderId>/google/toegang    Authorization: Token <kit.dns.token>   → het antwoord van Google
GET/PUT /v1/admin/google                    recht van Aanbod
```

### Een bedrijf overzetten van Microsoft 365

Een bedrijf komt in één keer over: de beheerder logt één keer in bij Microsoft en geeft toestemming, de eigenaar van de cloud kiest wie en wat er
meekomt (`src/bedrijfover`, scherm *Een bedrijf overzetten*). Microsoft wil daarvoor één aanmelding van Eigen Cloud, en die heeft alleen de Dienst
(`src/broker/microsoft.ts`). Je stelt het in bij Aanbod: niemand (zo begint het), één cloud om te proberen, of alle klanten. Zonder gepubliceerde
privacyverklaring gaat het niet open.

Eén keer te doen in Microsoft Entra, bij App-registraties:

1. Nieuwe registratie voor *accounts in elke organisatie*, platform *Web*, met de omleidings-URI van het scherm (`<Dienst>/microsoft/terug`).
2. API-machtigingen, Microsoft Graph, *toepassingsmachtigingen*: `User.Read.All`, `GroupMember.Read.All`, `Mail.Read`, `Calendars.Read`,
   `Contacts.Read`, `Tasks.Read.All`, `Sites.Read.All`. Allemaal alleen lezen (`src/bedrijfover/rechten.ts`).
3. In het manifest `"groupMembershipClaims": "DirectoryRole"`. Zo ziet de Dienst dat iemand echt beheerder is (`wids`).
4. Een clientgeheim. Dat vul je met de toepassings-ID in bij Aanbod.
5. Uitgeversverificatie (gratis, met een account bij het Microsoft-partnerprogramma en een eigen domein). Zonder dat waarschuwt Microsoft.

Zo loopt het: de cloud vraagt de Dienst om een adres, de beheerder logt daar in, en de Dienst kijkt of die persoon globale beheerder of beheerder van
bevoorrechte rollen is. Dan ziet hij naar welke cloud alles gaat, geeft bij Microsoft toestemming, en krijgt een code van zes cijfers (een kwartier
geldig, hooguit vijf pogingen). Pas als de eigenaar die code in zijn cloud invult, hoort dat bedrijf bij die cloud. Niemand kan dus het bedrijf van een
ander naar zijn eigen cloud halen, en een bedrijf hoort bij hooguit één cloud. De Dienst geeft daarna steeds een toegang van een uur door en bewaart of
logt die niet. Bij afronden, stoppen of na 90 dagen vergeet de Dienst het bedrijf. Wat de cloud zelf doet staat boven in `src/bedrijfover/index.ts`.

Heeft een cloud geen Dienst, dan kan de beheerder van het bedrijf zelf zo'n registratie maken, alleen voor zijn eigen organisatie (uitgelegd in het scherm).

**Google Workspace** kan nog niet in één keer: daar moet een superbeheerder met de hand een serviceaccount en rechten invullen (domeinbrede delegatie),
en voor heel Gmail en Drive eist Google elk jaar een betaalde keuring.

```
POST /v1/orders/<orderId>/microsoft/begin      Authorization: Token <kit.dns.token>   → { "adres": "https://login.microsoftonline.com/…" }
POST /v1/orders/<orderId>/microsoft/afronden   {code}                                 → { "tenant": "…" }
POST /v1/orders/<orderId>/microsoft/toegang                                           → het antwoord van Microsoft
POST /v1/orders/<orderId>/microsoft/weg                                               de Dienst laat het bedrijf los
GET/PUT /v1/admin/microsoft                    recht van Aanbod
```

### Gezondheid van clouds

Een cloud meldt zich (bijvoorbeeld elke 5 minuten) met het DNS-token uit zijn pakket, net als bij de DNS-proxy:

```
POST /v1/orders/<orderId>/health
Authorization: Token <kit.dns.token>
{ "version": "1.7.3", "healthy": true, "problems": [], "storageUsedBytes": 123456789, "users": 2,
  "nodes": [{ "id": "n1", "region": "nl-ams-1", "status": "ok" }] }
→ 200 { "ok": true, "next": 300 }       // next = aanbevolen seconden tot de volgende melding
```

403 bij een verkeerd token, een andere bestelling of een opgeschorte bestelling; 400 als `healthy` geen true/false is; 429
bij meer dan 120 meldingen per uur. Alleen deze velden worden bewaard (ingekort: hooguit 20 problemen van 200 tekens en 20
servers); al het andere wordt genegeerd. **Stuur nooit inhoud** (mail, agenda, foto's, namen van gebruikers).

Automatische berichten: is een cloud langer dan `BROKER_HEALTH_UNHEALTHY_MS` ongezond, of heeft een klare cloud die zich
al eens meldde langer dan `BROKER_HEALTH_SILENT_MS` niets laten horen, dan krijgt die klant automatisch een bericht
(soort *storing*), komt de cloud in het overzicht onder *Clouds met een probleem* en krijgt `BROKER_ADMIN_EMAIL` een mail.
Meldt de cloud zich weer gezond, dan wordt het bericht beëindigd. Gecontroleerd bij elke melding en in de achtergrondlus.

Stilte telt pas vanaf dat de Dienst zelf zonder onderbreking luisterde: was hij een nacht weg, dan krijgt niemand een onterecht bericht. Zwijgt meer dan
de helft van alle clouds (en minstens vijf), dan ligt het bijna altijd aan de Dienst. Jij krijgt dan één mail, de klanten geen bericht (`src/broker/bewaking.ts`).

### Mail die de Dienst zelf stuurt

`src/broker/post.ts` houdt een rij bij in de database, met de inhoud versleuteld. Lukt een mail niet, dan gaat hij later alsnog, tot drie dagen lang en ook na een
herstart. Weigert de mailserver een adres voorgoed, dan vervalt de mail en staat dat in het logboek. Nieuwe mail:

- `voorBeheer(ctx, soort, …)` voor jou: het eerste bericht gaat meteen, meer van dezelfde soort komen samen in één mail.
- `voorKlant(ctx, klant, …)` voor een klant, in zijn eigen taal. `naVerzenden` hoort het als hij echt weg is.
- `trySend` en `mailKlant` proberen het meteen en zetten het anders in de rij. Moet je weten of een mail echt weg is, zoals bij de bevestiging van een
  ontbinding, gebruik dan `zonderRij(ctx.mail)` en houd het zelf bij.
- Inlogcodes gaan nooit in de rij.

## Nog niet getest met echte accounts

Alles is getest tegen nep-versies van de API's (`test/broker.test.ts`), gebouwd volgens de documentatie.
Controleer met echte (test)accounts vóór je live gaat:

- **Servers bij OVHcloud**: zet het hoogste aantal op 1 en laat één eigen proefbestelling lopen. Kijk na: de maten en de jaarprijs (`upfront12`) in de prijslijst, de naam van de server in de regels van de
  bestelling (`domain`), of het opstartscript van een cloud niet te lang is voor `postInstallScript`, het wissen, en het opzeggen (`terminationPolicy`).
- **Inloggen bij Google**: de hele weg met één proefcloud (*Aanbod → Inloggen bij Google → Alleen één cloud*), ook of Google het bewijs (PKCE, S256)
  aanneemt van een client van het soort Webapplicatie en of afmelden (`/revoke`) de toegang echt weghaalt.
- **Een bedrijf overzetten**: de hele weg met een eigen proefbedrijf bij Microsoft 365 (*Alleen één cloud*): inloggen, toestemming, de rol in `wids`,
  mail, agenda's, OneDrive, een gedeelde schijf, afronden, en daarna de app weghalen bij *Bedrijfstoepassingen*.
- **Openprovider domeincheck**: de vorm van het antwoord (`data.results[].status` = `free`, prijs onder
  `price.reseller` of `price.product`).
- **Openprovider verhuizen**: de dienst verhuist door `POST /domains` mét `auth_code` te sturen. Openprovider
  heeft mogelijk een apart `POST /domains/transfer`; pas dit aan als dat nodig blijkt.
- **Openprovider houder**: het opsplitsen van telefoonnummers (landcode / netnummer / abonneenummer) en
  extra velden die sommige extensies vragen (bijv. `.eu`, `.be`).
- **Scaleway rechten**: de namen in `SCW_PERMISSION_SETS` en of die samen genoeg zijn voor servers, IP's,
  volumes, Object Storage en TEM; en welke rechten de sleutel van de dienst zelf nodig heeft.
- **Scaleway TEM**: de vorm van de records (`records.dkim/dmarc/spf` of `dkim_config`/`spf_config`) en
  de recordnaam van DKIM (`<project-id>._domainkey`).
- **Scaleway Object Storage**: dat de projectsleutel buckets in het eigen project aanmaakt.
- **Mollie live**: de eerste betaling met machtiging en het abonnement in live-modus (in testmodus
  werkt alles met nep-betalingen).
- **Formaten per zone**: of `DEV1-M`, `PLAY2-MICRO` en `DEV1-S` in de gekozen zones beschikbaar zijn.
- **Mollie abonnement wijzigen**: `PATCH /customers/{id}/subscriptions/{id}` met `amount`/`description` (bundel
  wisselen) en met `mandateId` (nieuwe betaalmethode). Volgens de documentatie kan dat; nog niet live geprobeerd.
- **Mollie terugstorten**: `POST /payments/{id}/refunds` voor de € 0,01; werkt alleen met genoeg saldo bij Mollie.
- **Mollie betaalmethode wijzigen met € 0,01**: of elke methode (iDEAL, creditcard) een eerste betaling van
  € 0,01 accepteert en daarna een geldige machtiging oplevert.
- **Mollie opzegging terugdraaien**: een nieuw abonnement met `startDate` in de toekomst en `mandateId`; de
  omschrijving krijgt "vanaf <datum>" erbij omdat Mollie unieke omschrijvingen per klant wil.
- **Mollie achterstand**: een betaling met `sequenceType: "oneoff"` en `customerId`.
- **Mollie terugbetalen vanuit het beheer**: `POST /payments/{id}/refunds` met een deelbedrag; de status van de
  terugbetaling wordt elke zes uur nagekeken (zie "Nazorg").
- **Mollie terugboeking (storno)**: dat een teruggeboekte betaling `paid` blijft met `amountChargedBack`, en dat de webhook dan komt.
- **Kosten per serverformaat**: de prijzen in `DEFAULT_COSTS` zijn plaatshouders; zet je echte prijzen in het beheer (Kosten).
- **Openprovider verhuiscode**: `GET /domains/{id}/authcode` → `data.auth_code`, en als dat niets geeft één keer
  `POST /domains/{id}/authcode/reset`. Gebouwd volgens de documentatie, nog niet met een echt account getest.
  Controleer ook per extensie of de code direct terugkomt (bij sommige registries gaat hij per mail naar de houder).

- **Overstappen**: welk antwoord deSEC geeft als een zone al in een ander account bestaat (de Dienst rekent op 409, of
  400 met "conflict"/"exists"); `PUT /domains/{id}` bij Openprovider om DNSSEC uit en weer aan te zetten; en of een
  verhuizing tussen twee Openprovider-resellers met `POST /domains` + `auth_code` werkt.

**Wat je nodig hebt** (gebouwd volgens de documentatie, tegen nep-API's getest, nog niet tegen echte accounts). Nagekeken:
de IAM-aanroepen en velden van Scaleway (scaleway-sdk-go `api/iam/v1alpha1`), de namen van de rechten (docs-content
`iam/policies-permissions/permission-sets`: `ProjectManager` en `IAMManager` per organisatie, de rest per project), een
regel met `organization_id` = alle projecten (Terraform-documentatie `scaleway_iam_policy`), Transactional Email
(`api/tem/v1alpha1`, SMTP: gebruiker = project-ID, wachtwoord = geheime sleutel), Mollie (`GET /v2/profiles/me` is voor
een API-sleutel, statussen `unverified`/`verified`/`blocked`, `GET /v2/methods?sequenceType=` geeft alleen methoden die
aan staan; de officiële client mollie-api-node), deSEC (desec.readthedocs.io: account, inloggen, tokens, rechten),
Openprovider (swagger.json op de branch `v1beta` van openprovider/api-documentation: `full_name`, `data.results`,
`is_premium`, `api_client_ip_list`, `records: {add, remove, replace, update}`), Quad9 en DNS4EU (DoH-adressen,
privacy). Niet na te gaan: of een persoonlijke sleutel zichzelf mag weggooien (anders zegt de app het en gooi je hem zelf
weg); Openprovider: of `PUT /contacts/{id}` alleen de meegestuurde velden wijzigt (daarom gaat de hele contactpersoon
mee), recordnamen relatief, TXT zonder aanhalingstekens, minimale TTL 900 en de eigen nameservers
(`ns1.openprovider.nl`, `ns2.openprovider.be`, `ns3.openprovider.eu`); de aanmeldpagina van Mollie
(`my.mollie.com/dashboard/signup`).

**Opzetten vanuit de app** (nog niet tegen echte accounts gedraaid): of `GET /account/v3/projects?organization_id=…`
werkt met een sleutel van een IAM-applicatie met `ProjectManager`; of een nieuwe IAM-sleutel binnen een paar seconden
bij Object Storage werkt (de console probeert het 4 keer); `DELETE …/servers/{id}/user_data/cloud-init`; of
`eigen-caddy` met alleen HTTP-01 een certificaat haalt; of `docker run … --entrypoint node <image> -e …` in het image de
nieuwste versie vindt; en `GET /v2/methods` bij Mollie met een live-sleutel.

## Ontbinden binnen de bedenktijd (herroepingsknop)

Sinds juni 2026 moet een consument een overeenkomst die op afstand is gesloten ook online kunnen ontbinden, met een goed
zichtbare knop, een bevestigingsstap en meteen een ontvangstbevestiging (richtlijn (EU) 2023/2673, artikel 6:230oa BW; uitleg
bij de ACM en KVK). Zo werkt het (`src/broker/herroepen.ts`, `src/broker/bedenktijd.ts`):

- **In de app**, onder *Abonnement*, zolang de bedenktijd loopt: *Hier de overeenkomst ontbinden*, naam (al ingevuld),
  *Ontbinding bevestigen*. De klant is ingelogd, dus de Dienst voert het zelf uit: incasso stoppen, abonnement per vandaag uit,
  alle betalingen helemaal terug via Mollie. Lukt iets niet, dan probeert hij het opnieuw, en na vijf keer krijg jij een mail.
- **Zonder app of account** op `<dienst>/herroepen` (ook te openen met `?bestelling=…&email=…&naam=…`). Mailadres en domeinnaam of
  bestelnummer moeten kloppen. Omdat ook een ander die gegevens kan kennen, wordt dit alleen vastgelegd en bevestigd; een
  medewerker met het recht `refund` kiest in het beheer bij *Herroepingen* **Uitvoeren** of (met een reden) **Niet uitvoeren**.
- **Bevestiging per mail** met de verklaring, de datum, de tijd en een kenmerk, altijd naar het mailadres van de klant. Zonder
  ingestelde mailserver (`BROKER_SMTP_URL`) komt die alleen in het logboek: zet die dus aan voordat je klanten toelaat.
- **Termijn**: 14 dagen na de betaling, en langer als de laatste dag een zaterdag, zondag of feestdag is.
- **Vooraf vertellen**: het staat bij het bestelformulier, in de mail met de eerste factuur en in de voorbeeldvoorwaarden.

Keuze: de klant krijgt alles terug, ook als er al een domeinnaam is geregistreerd. Kosten inhouden mag alleen onder strenge
voorwaarden. Na een herroeping ruim je de servers op zoals na opzeggen. Laat de teksten door een jurist nakijken.

## Nazorg

`src/broker/nazorg.ts` en `payments.ts`:

- **Terugboeking (storno)**: laat een klant een incasso terugboeken, dan krijgt hij "Betalingsprobleem", een mail en een
  openstaand bedrag in de app. Betaalt hij alsnog, dan komt er geen tweede factuur voor dezelfde maand.
- **Terugbetaling volgen**: bij te weinig saldo laat Mollie een terugbetaling stil wachten. Na drie dagen, of als hij mislukt, krijg
  je een mail en staat het in het overzicht. Een mislukte terugbetaling kun je opnieuw doen.
- **Einde**: na de einddatum blijft een cloud 30 dagen draaien, zodat de klant alles kan meenemen. Een week voor het wissen krijgt
  hij een mail; daarna staat hij bij jou onder **Op te ruimen**. Wissen doe je zelf, want dat kan niet terug.

## Klaar voor klanten (het slot op bestellen)

Bestellen staat bij een nieuwe Dienst **dicht** (`src/broker/gereed.ts`). In het beheer, bij **Klaar voor klanten**, staan acht
punten: de klantweg, mail, terugzetten, rustige updates, een groot archief, de verkoopregels, de Cyberbeveiligingswet, en hulp.
Wat de Dienst zelf kan zien (is er een proefbestelling betaald, opgezegd en terugbetaald, staan de teksten er, is er een
back-up) rekent hij uit; de rest tekent de eigenaar af met één zin bewijs. Pas als alles af is, kan de eigenaar bestellen
openzetten. Hij kiest bij **Wie mag bestellen?** uit niemand, wie hij toelaat van de [wachtlijst](#wachtlijst), of iedereen; ook voor de
wachtlijst moeten de acht punten af zijn. Dichtzetten kan altijd; bestaande klanten merken dat niet. Met een proefsleutel van Mollie (`test_…`) blijft het
altijd dicht.

**Proefbestelling**: log in de app bij de Dienst in met het e-mailadres van een medewerker. Verstuurt de Dienst nog geen mail, dan
geeft het beheer de eigenaar een inlogcode op het scherm (bij het punt "De hele weg van een klant"). Die mag bestellen terwijl het slot
dicht is. Let op: ook met proefbetalingen maakt de Dienst een echt project, echte servers en echte DNS aan, en die kosten geld.
Zeg op en ruim op als je klaar bent.

**Een Dienst van vóór dit slot** begint na het bijwerken ook dicht: zet hem open in het beheer. `/v1/info` geeft `bestellen`
(true of false: kan er iemand bestellen) en `wie` (`niemand`, `wachtlijst` of `iedereen`), zodat de app het vooraf laat zien.

**Afspraken**: hoe snel je antwoordt, hoe snel je aan een storing begint, hoe lang vooraf klanten horen dat je stopt, en wie je
vervangt. Ze komen in het voorbeeld van de voorwaarden (de naam van de vervanger niet) en bij Hulp in de app. Vragen die te
lang wachten, krijgen in het beheer "Te laat".

## Wachtlijst

Wie klant wil worden, schrijft zich in op `<BROKER_PUBLIC_URL>/wachtlijst`, of met één tik in de app nadat hij bij de Dienst is ingelogd.
In het beheer staan de inschrijvingen bij **Wachtlijst**. Alleen wie je toelaat kan daarna bestellen en betalen, langs dezelfde weg als elke
andere klant. De code staat in `src/broker/wachtlijst/`.

Iedereen kiest hoe hij het wil (`hoe`): **beheerd** (de aanbieder houdt de cloud draaiende) of **zelf**. Op de pagina
staat beheerd voorop en alvast gekozen, in de app staat het uit. In het beheer zie je de keuze bij elke inschrijving; het bericht na het toelaten past
zich erop aan. Klaarzetten doet de klant altijd zelf in de app: alleen hij heeft de herstelsleutel, ook als jij beheert (keuze van Rene, 27-12-2026).

1. **Inschrijven openzetten** (Wachtlijst, *Instellingen van de wachtlijst*, alleen de eigenaar). Dat kan pas als je bedrijfsnaam, een
   e-mailadres voor vragen en een gepubliceerde privacyverklaring er staan. Gebruik je de tekst van de Dienst, dan moet de wachtlijst erin
   staan; het voorbeeld heeft die alinea. Inschrijven kan al terwijl bestellen dicht is.
2. **Toelaten**: één persoon, of *De eersten toelaten* voor wie het langst wacht. Afwijzen, terugzetten en wissen kan ook. Ken je iemand zelf, kies dan
   *Iemand uitnodigen*: hij komt op de lijst, is meteen aan de beurt en je krijgt het bericht dat je kunt sturen.
3. **Bestellen openen voor de wachtlijst** bij [Klaar voor klanten](#klaar-voor-klanten-het-slot-op-bestellen). Wie eerder is toegelaten, ziet
   in de app dat hij aan de beurt is en kan verder zodra dit open staat.
4. **Bericht**: staat *De Dienst mailt zelf* aan, dan krijgt iedereen die is toegelaten vanzelf een mail zodra bestellen kan. Staat het uit
   (de standaard), dan gaat er niets uit: het beheer zet de tekst klaar om te kopiëren of in je eigen mail te openen, met *Ik heb het verstuurd*.

Het bericht bevat de link naar de app en één uitnodigingscode ("Wachtlijst") die de Dienst in de app klaarzet. De code opent niets: of iemand mag
bestellen hangt aan zijn e-mailadres, en dat bewijst hij met de inlogcode.

**Tegen misbruik**: een onzichtbaar veld, een ondertekend tijdstip (2 seconden tot 24 uur), 5 inschrijvingen per uur per bezoeker en 300
per dag. De pagina antwoordt altijd hetzelfde, dus je kunt er niet mee nagaan wie er op de lijst staat. Met mail aan krijgt een adres hooguit
drie keer de vraag om te bevestigen en hooguit één keer per dag; wie niet bevestigt, wordt na 30 dagen gewist.

**Bewaren**: wie wacht of is toegelaten maar geen klant werd, blijft 12 maanden staan (1 tot en met 24, in te stellen), wie is afgewezen 30
dagen. Met de link uit de mail ziet iemand zijn eigen inschrijving en haalt hij zich er zelf af.

## Datalekken

In het beheer staat een register (`src/broker/incidenten.ts`). De AVG vraagt om elk datalek vast te leggen, ook als je het niet
meldt. Per datalek staat er wat je voor wanneer doet:

| Wie | Binnen | Waarom |
|---|---|---|
| Je klanten | 48 uur | Dat belooft de verwerkersovereenkomst |
| Autoriteit Persoonsgegevens | 72 uur | AVG artikel 33, voor gegevens waar je zelf over gaat (klantgegevens, facturen) |
| NCSC, eerste melding (Cyber Resilience Act, artikel 14) | 24 uur | Alleen als iemand een fout in de app of software misbruikt, of als er iets ernstig misging bij het maken of uitgeven. Alleen voor wie de software uitbrengt |
| NCSC, aanvulling | 72 uur | Wat je dan weet, en wat gebruikers zelf kunnen doen |
| NCSC, eindverslag | 14 dagen nadat het herstel uit is, of bij een voorval een maand na de aanvulling | De oorzaak, hoe erg het was en wat je deed |

Bij de meldingen aan het NCSC staat een tekst klaar met wat ze willen weten. Is de eerste melding niet nodig, dan vervallen de andere twee.

Alleen het bericht aan klanten verstuurt de Dienst zelf, na je bevestiging. Een oefening gaat nooit naar klanten.

**Als er echt iets is**: 1. zet het vast en noteer wanneer je het ontdekte; 2. stop het lek (sleutel intrekken, cloud
opschorten); 3. licht klanten in met wat je weet, ook als dat nog niet alles is; 4. beslis of je het meldt en schrijf op waarom;
5. los het op en rond het af.

## Cyberbeveiligingswet en Cyber Resilience Act

Uitgezocht op 24-12-2026, geen juridisch advies. Laat het nakijken.

- **Cyberbeveiligingswet** (sinds 15-08-2026): kleine bedrijven (minder dan 50 mensen, hooguit 10 miljoen euro) vallen er meestal
  buiten. Ongeacht de grootte vallen er wel onder: aanbieders van DNS-diensten en bedrijven die domeinnamen registreren. In de
  Europese richtlijn (NIS2, artikel 6) horen doorverkopers van domeinnamen daar ook bij. Zij moeten zich aanmelden bij het NCSC.
  **Advies: begin zonder Openprovider**, dus alleen met klanten die zelf een domeinnaam hebben. Laat een jurist nakijken of het beheren
  van DNS via deSEC en gratis adressen als DNS-dienst telt.
- **Cyber Resilience Act**: geldt voor wie een app of software uitbrengt die bij een betaalde dienst hoort. Sinds 11-09-2026 moet
  een misbruikte fout binnen 24 uur worden gemeld. Kleine bedrijven krijgen geen boete voor het missen van die 24 uur. Vanaf
  11-12-2027 komt er meer bij: een risicoanalyse, technische documentatie, een CE-markering en een einddatum voor updates. Die papieren maakt elke versie van
  Eigen Cloud zelf ([cra/LEESMIJ.md](cra/LEESMIJ.md)). Breng je Eigen Cloud onder je eigen naam uit of pas je hem aan, dan kun je zelf de maker zijn. Laat dat nakijken.

Bronnen: [NCTV-brochure](https://www.nctv.nl/site/binaries/site-content/collections/documents/2026/03/18/informatiebrochure-cyberbeveiligingswet/26-0814-informatiebrochure-cyberbeveiligingswet-2026.pdf),
[Vereniging van Registrars](https://www.verenigingvanregistrars.nl/dossiers/cyberbeveiligingswet/),
[Europese Commissie over de CRA](https://digital-strategy.ec.europa.eu/en/policies/cra-summary).

## Voorwaarden, privacy en verwerkersovereenkomst

De Dienst host ze zelf (`src/broker/juridisch.ts`): `/voorwaarden`, `/privacy` en `/verwerkersovereenkomst`, eenvoudige
pagina's in je huisstijl met versie en datum, links naar elkaar en eerdere versies (`?versie=N`). In het beheer
(*Voorwaarden en privacy*, recht `brand`) kies je **Maak een voorbeeld**: een Nederlandse tekst uit de gegevens van je Dienst
(bedrijf, KvK, adres, contact, btw, bundels en prijzen, maandelijks opzegbaar via het Mollie-abonnement, 30 dagen bewaren na
het einde, medewerkers zien alleen techniek, en de subverwerkers zoals ze echt zijn ingesteld: Scaleway voor de clouds,
de server en de back-ups van de Dienst (`BROKER_HOSTING`, `BROKER_BACKUP_ENDPOINT`), de mailserver, Mollie, deSEC,
Openprovider en de gratis-adressendienst). Wat de Dienst niet weet, staat er als `[vul in: …]`. Je past de tekst aan
(opmaak: `#`, `##`, `-`, `**vet**`, `[tekst](https://…)`), bekijkt hem zoals klanten hem zien en publiceert. Elke keer
opslaan is een nieuwe versie (tabel `legal_docs` in dezelfde database, dus vanzelf in de back-up). Bij een wijziging kun je
alle klanten een bericht sturen (het gewone berichtensysteem, 30 dagen zichtbaar). **Een voorbeeld is geen juridisch
advies: laat het nakijken.**

Zolang je geen eigen link hebt (Huisstijl of `BROKER_TERMS_URL`/`BROKER_PRIVACY_URL`), wijzen `termsUrl` en `privacyUrl` in
`/v1/info` en `/v1/brand` naar deze pagina's; de app en het bestellen linken er dan vanzelf naartoe. Een eigen link gaat voor.

## Juridisch en administratief (kort)

- **Reseller-voorwaarden**: lees de voorwaarden van Openprovider (houdergegevens moeten kloppen, je bent
  aanspreekpunt bij misbruik) en de gebruiksvoorwaarden van Scaleway en deSEC voor doorverkoop.
- **Facturen en boekhouding**: zie *Facturen*. Controleer met je boekhouder of de factuur aan je eisen voldoet
  (bijv. of je zakelijke klanten om hun btw-nummer wilt vragen). De btw-aangifte doe je zelf.
- **Btw**: je prijzen voor consumenten zijn inclusief 21% btw. Voor zakelijke klanten in andere EU-landen
  geldt mogelijk verlegging; voor consumenten elders in de EU het btw-tarief van hun land (OSS).
- **Verwerkersovereenkomst**: je verwerkt persoonsgegevens (e-mailadres, houdergegevens, betaalgegevens via
  Mollie). Bied klanten een verwerkersovereenkomst aan (de Dienst maakt een voorbeeld, zie hierboven) en sluit er zelf een
  met Scaleway en Openprovider (meestal via hun voorwaarden). Beloof niet dat je de inhoud niet *kunt* lezen: dat geldt voor de
  opslag, de back-ups en de Kluis, niet voor een draaiende server in jouw account (TRUST.md). De voorbeeldteksten zeggen het zo.
- **Privacyverklaring**: welke gegevens, waarom, hoe lang (bijv. houdergegevens zolang het domein loopt,
  boekhouding 7 jaar), en wie de subverwerkers zijn (Mollie, Openprovider, deSEC, Scaleway).
- **Algemene voorwaarden**: opzegtermijn, wat er gebeurt bij wanbetaling (opschorten na X dagen),
  bewaartermijn na opzegging (30 dagen), en dat de klant zelf verantwoordelijk is voor zijn hoofdsleutel.

## API (voor de app en de console)

JSON; fouten als `{ "error": "…" }`. Inloggen met `Authorization: Bearer <token>`.

| Methode en pad | Wat |
|---|---|
| `GET /v1/status` | `{version, uptime, lastBackupAt, backup, closing}`; zie *Back-up van de Dienst* |
| `POST /v1/status/instellingen` | `{at, env}` met `Authorization: Beheer …`; zie *Instellingen wijzigen zonder nieuwe server* |
| `GET /v1/info` | Naam, bundels (met `includes.users` en `extraUserMonthly`), links naar voorwaarden en privacy, `brand`, `freeZone` (zone voor gratis adressen: van de adressendienst of `BROKER_FREE_ZONE`; `null` = uit), `domeinen` (kan deze Dienst domeinnamen registreren), `bestellen` en `wie` (zie *Klaar voor klanten*), `wachtlijst` (de link als inschrijven open is, anders `null`) |
| `GET /wachtlijst` · `GET /wachtlijst/mijn?i=&s=` | De openbare pagina om je in te schrijven, en je eigen inschrijving met de link uit de mail (zie *Wachtlijst*) |
| `GET /v1/bestellen` | Ingelogd → `{mag, reden, wachtlijst: {open, stand}, hoe}`: mag deze klant bestellen, en zo niet, staat hij op de wachtlijst; `hoe` is wat hij daar koos (`beheerd`, `zelf` of `null`) |
| `POST /v1/wachtlijst` `{naam?, hoe?, voor?, bundel?, tekst?}` | Ingelogd: zet jezelf op de wachtlijst → hetzelfde als `/v1/bestellen`. 409: inschrijven is dicht |
| `GET /voorwaarden` · `/privacy` · `/verwerkersovereenkomst` (`?versie=N`) | De gepubliceerde tekst als pagina in de huisstijl (404 als hij er nog niet is); eerdere versies blijven te lezen |
| `GET /v1/juridisch` | `{documents: [{kind, title, url, version, updatedAt}]}`: wat er gepubliceerd is |
| `GET /v1/brand` · `GET /v1/brand/logo` | Huisstijl van de aanbieder: `{name, accentColor, contact:{email,phone,website}, termsUrl, privacyUrl, logoUrl}`; het logo als PNG/SVG |
| `GET /v1/invite/:code` | `{valid, code?, reason?, brand, bundle?}` (hoofdletters en streepjes maken niet uit) |
| `POST /v1/auth/start` `{email}` | Mailt een code van 6 cijfers (15 minuten, 5 pogingen) → 202 |
| `POST /v1/auth/verify` `{email, code}` | → `{token, customer}` (token 90 dagen geldig; elk gebruik verlengt dat) |
| `GET /v1/domains/check?name=` | → `{domain, available, price}` |
| `POST /v1/orders` | `{bundle, domain:{mode,name,authCode?,transferCode?}, registrant?, acceptTerms:true, invite?, beheerd?}` → `{orderId, checkoutUrl}`. Zonder `beheerd` telt wat er op de wachtlijst is gekozen. Een ongeldige `invite` geeft 400; een geldige wordt bij de bestelling bewaard en geteld. `transferCode` (ook op het hoogste niveau toegestaan) alleen bij `mode: "sub"` met de adressendienst: het adres overnemen van een andere aanbieder; een foute code geeft 400, een adres dat niet bestaat 404 |
| `POST /v1/orders/:id/betalen` | De eerste betaling is niet afgemaakt → `{orderId, checkoutUrl}`: dezelfde link als hij nog werkt, anders een nieuwe. 403: bestellen is dicht; 409: al betaald of vervallen. Een te veel betaalde link gaat vanzelf terug |
| `GET /v1/orders/:id` | Status en stappen |
| `GET /v1/orders/:id/kit` | Het pakket (alleen als het klaar is, of opgezegd en nog niet gewist; anders 409). Bij een gratis adres van de adressendienst met `dns.transferCode` (de overdrachtscode van de klant); bij een eigen of geregistreerd domein met `ds` (de DS-records van de zone, DNSSEC) |
| `GET /v1/me` | Klant en bestellingen. Herstellen op een nieuw toestel gebruikt dit: inloggen met e-mail en code → nieuwste bestelling → `kit` → de console zoekt met de herstelsleutel de versleutelde configuratie in de opslag van het pakket (de dienst kan die zelf niet lezen) |
| `POST /v1/orders/:id/cancel` | Opzeggen → `{ok, endsAt}` (`endsAt` hier als datum `JJJJ-MM-DD`) |
| `GET /v1/orders/:id/billing` | Abonnement en betalingen, zie hieronder |
| `POST /v1/orders/:id/beheer` | `{aan}` → `{aan}`: laat de aanbieder je cloud beheren, of doe het zelf. 409: de aanbieder biedt dit niet aan |
| `POST /v1/orders/:id/bundle` | `{bundle}` → `{ok, bundle:{id,title,monthly}, effective:"JJJJ-MM-DD"}`. 400: onbekende of dezelfde bundel; 409: niet *klaar* |
| `POST /v1/orders/:id/payment-method` | → `{checkoutUrl}` (betaling van € 0,01). 409: geen lopend abonnement |
| `POST /v1/orders/:id/settle` | → `{checkoutUrl}` (eenmalige betaling van het openstaande bedrag). 409: niets open |
| `POST /v1/orders/:id/resume` | → `{ok, status:"ready", nextPaymentDate}`. 409: niet opgezegd, of al gewist |
| `GET /v1/orders/:id/authcode` | → `{domain, authCode}`. 409: eigen domein, of niet *klaar*/*opgezegd* |
| `POST /v1/orders/:id/dns-vrijgeven` | `{overstap: true}` → `{ok, domain, released: true, dnssec: "uitgezet"\|"zelf"\|"mislukt"}`. Overstappen: de DNS-zone weghalen uit ons deSEC-account, zodat de nieuwe aanbieder hem kan maken. Zie *Overstappen* |
| `POST /v1/orders/:id/dns-terug` | `{transferCode?}` → `{ok, domain, ds?, dnssec?, transferCode?}`. Na een mislukte overstap de DNS weer hier. Zie *Overstappen* |
| `GET /v1/invoices/:id` | De factuur als HTML (om te bekijken of af te drukken; A4) |
| `POST /v1/orders/:id/users` | `{count}` → `{ok, users:{included,extra,total}, amount, effective}`. Zie *Extra gebruikers* |
| `GET /v1/tickets` · `POST /v1/tickets {subject, message, orderId?}` | Eigen hulpvragen; een nieuwe vraag mailt de medewerkers (eigenaar, beheer, support) en `BROKER_ADMIN_EMAIL` |
| `GET /v1/tickets/:id` · `POST /v1/tickets/:id/messages {message}` | Gesprek (`messages: [{from: "customer"\|"staff", name, body, at}]`) en reageren |
| `GET /v1/announcements` | Actieve berichten voor deze klant: `[{id, title, body, severity, startsAt, endsAt, auto, createdAt}]` |
| `POST /v1/orders/:id/health` | Voor de cloud, met `Authorization: Token <dns-token>`; zie *Gezondheid van clouds* |
| `/v1/admin/…` | Beheer door medewerkers; zie *Beheer door de aanbieder* |
| `POST /v1/mollie/webhook` | Voor Mollie |
| `GET /betaald?order=&soort=` | Waar de klant na het betalen terugkomt (`betaald.ts`). De tekst volgt de betaling: gelukt, niet afgerond, of nog bezig |
| `/v1/desec/domains/:zone/…` | DNS-proxy met `Authorization: Token <dns-token>` |

Alles onder `/v1/orders/:id/…` en `/v1/invoices/:id` werkt alleen voor de eigen bestellingen en facturen
(anders 404). Een fout bij Mollie of Openprovider geeft 502 met een melding.

`GET /v1/orders/:id/billing`:

```
{ orderId, status, domain,
  bundle: { id, title, monthly: { currency, value } },   // monthly = wat de klant nu betaalt
  nextPaymentDate: "JJJJ-MM-DD" | null,                   // uit het Mollie-abonnement (alleen als het loopt)
  endsAt: number | null,                                  // ms (middernacht NL-tijd); alleen na opzeggen
  mandate: { method, label, status } | null,              // bijv. "NL** **** **** 1234" of "Visa •••• 4242"
  payments: [{ id, date, amount, status, description, invoiceId | null, terug? }],   // nieuwste eerst; zonder de € 0,01; terug = terugbetaald
  outstanding: { currency, value } | null,                // wat nog betaald moet worden, ook na opschorten of opzeggen
  bundles: [{ id, title, monthly, current }],
  users: { included, extra, extraUserMonthly: { currency, value } | null },
  beheer?: { aan: boolean, kan: boolean },                // beheert de aanbieder de cloud, en kan de klant daarvoor kiezen
  canResume: boolean,
  doorTot?: number,                                       // ms; tot wanneer opzeggen terug te draaien is (alleen als canResume)
  incassoStil?: true,                                     // er wordt niets meer afgeschreven tot de klant betaalt of een betaalmethode kiest
  toegang?: number,                                       // ms; de cloud kreeg na opschorten een nieuwe sleutel: de console haalt het pakket opnieuw op
  domainTransferable: boolean }                           // geregistreerd/verhuisd én klaar of opgezegd
```
