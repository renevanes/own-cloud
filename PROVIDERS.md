# Aanbieders — het adapter-raamwerk

Eigen Cloud draait bij aanbieders die jij kiest. Welke aanbieders dat kunnen zijn, is **open**: elke aanbieder is
één adapter in de code, en iedereen kan er een toevoegen met een pull request op GitHub. Geen enkele aanbieder is
speciaal; de console, de app en het cluster halen alles uit dezelfde lijst.

Standaard zitten erin:

| Aanbieder | Land | Servers | Opslag (S3) | DNS | Reverse DNS | Live prijzen |
|---|---|---|---|---|---|---|
| Scaleway | 🇫🇷 | ✓ Amsterdam, Parijs, Warschau | ✓ | ✓ (Domains and DNS) | — | ✓ |
| Hetzner | 🇩🇪 | ✓ Falkenstein, Neurenberg, Helsinki | ✓ | ✓ | ✓ | ✓ |
| UpCloud | 🇫🇮 | ✓ Amsterdam, Frankfurt, Helsinki, Stockholm | ✓ (eigen endpoint) | — (heeft geen DNS) | — | — |
| Exoscale | 🇨🇭 | ✓ Genève, Zürich, Frankfurt, München, Wenen, Sofia | ✓ (SOS) | ✓ | ✓ | — (geen prijs-API) |
| OVHcloud | 🇫🇷 | ✓ Gravelines, Straatsburg, Frankfurt, Warschau, Londen | ✓ | ✓ | — | ✓ (openbare catalogus) |
| TransIP | 🇳🇱 | ✓ Amsterdam (3 datacenters) | ✓ (Object Store) | — | — | — (vaste prijslijst) |
| Leaseweb | 🇳🇱 | ✓ Amsterdam (2 datacenters) | ✓ | — | — | — (deels bekend) |
| Cyso Cloud | 🇳🇱 | ✓ Amsterdam | ✓ | — | — | — (vaste prijslijst) |
| Leafcloud | 🇳🇱 | ✓ Amsterdam | ✓ | — | — | — |
| IONOS Cloud | 🇩🇪 | ✓ Frankfurt, Berlijn, Parijs, Logroño, Londen | ✓ | — | — | — (vaste prijslijst) |
| SysEleven (secunet) | 🇩🇪 | ✓ Hamburg, Düsseldorf | ✓ | — | — | — (vaste prijslijst) |
| Infomaniak | 🇨🇭 | ✓ Genève (2) | ✓ (sleutels vanzelf) | — | — | — (alleen frank) |
| cloudscale.ch | 🇨🇭 | ✓ Rümlang, Lupfig | ✓ | — | — | — (alleen frank) |
| Safespring | 🇸🇪 | ✓ Stockholm | ✓ (ook Oslo) | — | — | — (vaste prijslijst) |
| Elastx | 🇸🇪 | ✓ Stockholm | — | — | — | — (alleen kronen) |
| Binero | 🇸🇪 | ✓ Stockholm | ✓ (sleutels vanzelf) | — | — | — (alleen kronen) |
| STACKIT, T Cloud Public, Impossible Cloud, Intercolo, Contabo | 🇩🇪 | — | ✓ | — | — | — |
| Storadera | 🇪🇪 | — | ✓ | — | — | — |
| Cubbit | 🇮🇹 | — | ✓ (eigen endpoint) | — | — | — |
| Outscale, Clever Cloud | 🇫🇷 | — | ✓ | — | — | — |
| Amazon Web Services | 🇺🇸 | ✓ Frankfurt, Dublin, Parijs, Stockholm | ✓ (S3) | — | — | — (alleen dollars) |
| Microsoft Azure | 🇺🇸 | ✓ Nederland, Brussel, Frankfurt, Parijs, Dublin, Gävle, Kopenhagen, Warschau, Wenen, Milaan, Madrid | — (geen S3) | — | — | ✓ (openbare prijslijst) |
| Google Cloud | 🇺🇸 | ✓ Eemshaven (3 zones), Saint-Ghislain, Frankfurt, Parijs, Hamina, Warschau, Milaan, Madrid | ✓ (via S3) | — | — | — (alleen per onderdeel) |
| DigitalOcean | 🇺🇸 | ✓ Amsterdam, Frankfurt, Londen | ✓ (Spaces) | — | — | — (alleen dollars) |
| Vultr | 🇺🇸 | geen nieuwe servers met gegevens; bestaande blijven. Scheidsrechter kan nog. Opslag wel | ✓ | — | — | — (alleen dollars) |
| Akamai (Linode) | 🇺🇸 | ✓ Amsterdam, Parijs, Stockholm, Milaan, Madrid, Londen. Frankfurt niet voor een nieuwe server | ✓ | — | — | — (alleen dollars) |
| Backblaze B2, Wasabi | 🇺🇸 | — | ✓ (alleen in Europa) | — | — | — |
| deSEC | 🇩🇪 | — | — | ✓ (gratis) | — | — |
| Openprovider | 🇳🇱 | — | — | ✓ (voor domeinen die daar staan) | — | — |
| Eigen opslag | — | — | ✓ (NAS, MinIO, Garage) | — | — | — |

Het land is dat van het bedrijf zelf; wie de eigenaar is staat in `web/shared/soevereiniteit.js` (Contabo is bijvoorbeeld van het Amerikaanse KKR). De
Amerikaanse aanbieders staan er met alleen hun datacenters in Europa, maar ook voor gegevens daar kan Amerikaans recht gelden.

Staat een aanbieder er niet bij, dan kan de eigenaar hem in de app zelf toevoegen als hij OpenStack (servers) of S3 (opslag) gebruikt. Zie
[Aanpassen en zelf toevoegen](#aanpassen-en-zelf-toevoegen).

Een cloud mag aanbieders mengen: servers bij de een, de back-up bij een ander, de DNS bij een derde. Hoe meer
landen en aanbieders, hoe beter je cloud een grote storing overleeft.

## Hoe het in elkaar zit

```
src/cluster/adapters/types.ts       het contract: ProviderAdapter, Provider, DnsProvider, Field, …
src/cluster/adapters/<id>.ts        één bestand per aanbieder, met één ProviderAdapter-object
src/cluster/adapters.ts             de registry: de ENIGE lijst van aanbieders
        │
        ├─ src/cluster/providers.ts makeProvider(): servers maken/opruimen (console én cluster)
        ├─ src/cluster/dns.ts       makeDns(): records bijwerken (het cluster doet dat zelf)
        ├─ src/cluster/cloudinit.ts Caddy-certificaten via DNS (als de adapter een Caddy-module heeft)
        └─ src/console/catalog.ts   storeOffers / serverOffers / dnsOffers / fetchSizes voor de console
```

De adapters staan in `src/cluster/` en niet bij de console, omdat de servers van je cluster ze zelf gebruiken:
zelfherstel maakt servers bij, het opruimen zoekt vergeten servers, en de leider zet de DNS-records. De console
gebruikt dezelfde code.

### Het contract

```ts
interface ProviderAdapter {
  id: string;            // korte id, kleine letters: sleutel in config.providers, dns[].type en placement.provider
  name: string;          // merknaam, bijv. "Hetzner Cloud"
  owner: string;         // bedrijf en land, bijv. "Hetzner Online GmbH (Duitsland)"
  home: string;          // land van het bedrijf (rechtsgebied), ISO-code
  signupUrl: string;     // waar je een account maakt
  keyHelp: string;       // waar maak je de sleutel en welke rechten zijn nodig (Nederlands, gewone taal)
  fields: Field[];       // inloggegevens: { key, label, secret?, help?, optional?, placeholder? }
  servers?: {
    regions: RegionInfo[];                                   // { id, label, country, city }
    create(fields): Provider;                                // create / destroy / list / setPtr? / country
    fetchSizes(fields, region): Promise<SizeOption[]>;       // { size, label, ramGb, cpus, monthly | null }
    check?(fields): Promise<KeyCheck[]>;                     // "Sleutels controleren", alleen lezen (zie hieronder)
  };
  storage?: {
    name: string;
    regions: StorageRegion[];                                // { id, label, country, endpoint (https) }
    customEndpoint?: boolean;                                // gebruiker vult zelf het endpoint in
    keyHelp: string;
    signupUrl?: string;
    pricePerGbMonth?: number | null;                         // lijstprijs in euro per GB (10^9 bytes) per maand; null = onbekend
    priceInfo?: { stepGb?, vat: "excl" | "onbekend", checked: "JJJJ-MM-DD", source: url, note? };
  };
  dns?: {
    name?: string;
    fields?: Field[];                                        // standaard dezelfde als `fields`
    keyHelp?: string;
    connect(fields, zone): Promise<{ nameservers: string[] }>;  // sleutel en zone controleren (of zone aanmaken)
    create(name, fields, zone): DnsProvider;                 // setRecords(sub, type, values, ttl)
    caddy?(fields): string;                                  // Caddy DNS-01-regel, alleen met module in Dockerfile.caddy ("" = veld ontbreekt)
    check?(fields, zone): Promise<KeyCheck[]>;               // "Sleutels controleren" voor DNS, alleen lezen; maakt nooit een zone aan
  };
  quick?: { title; signupUrl; keysUrl };                     // "alles met één sleutel" (nu alleen Scaleway)
  testOnly?: boolean;                                        // alleen in tests zichtbaar (de aanbieder "local")
}

interface Provider {
  create(spec: { cluster, nodeId, kind, region, size, userData }): Promise<ServerInfo>;  // { serverId, ipv4, ipv6, country, monthlyCost? }
  destroy(serverId): Promise<void>;          // bestaat al niet meer = geen fout
  list(cluster): Promise<{ serverId, nodeId }[]>;  // fout bij verkeerde sleutel (zo test de console het inloggen)
  setPtr?(server, hostname): Promise<void>;
  country(region): string;
}
```

Afspraken waar een adapter zich aan houdt:

- **Terugvinden.** `create` geeft de server een label, tag of naam met het cluster en de node-id, en `list` vindt
  precies díe servers terug (niet die van een ander cluster in hetzelfde account). Het cluster ruimt alles op wat
  `list` teruggeeft en niet in het register staat; een te ruime `list` kost dus servers van iemand anders.
- **Cloud-init.** `userData` is een shellscript (cloud-init). Het bevat geen geheimen. Moet de API het in base64,
  dan codeert de adapter het.
- **Firewall.** De server zet zelf zijn firewall (ufw). Laat de aanbieder standaard niets binnen (zoals Exoscale),
  dan maakt de adapter een regel die alles doorlaat (Exoscale) of alleen de poorten van Eigen Cloud (AWS, Azure en
  Google: `OPEN_PORTS` in `adapters/http.ts`, TCP 25, 80, 443, 465, 993 en 7946) en doet de server de rest. Komt er een poort bij, pas die lijst dan aan. Kan de aanbieder er een eigen
  firewall voor zetten, dan regelt `protect(serverId, poorten)` dat (nu UpCloud); de leider houdt hem bij (`src/cluster/firewall.ts`).
- **DNS-waarden** komen in zonebestand-notatie: A/AAAA een adres, MX `10 mail.voorbeeld.nl.`, TXT tussen
  aanhalingstekens (lang: `"…" "…"`). Een lege lijst haalt de records weg. Zet records alleen als ze anders zijn.
- **Fouten** die de gebruiker ziet zijn Nederlands en zeggen wat hij moet doen ("Maak eerst de zone … aan").
- **Gegevens zijn data.** Alles behalve functies gaat naar de schermen van de console; houd het zonder geheimen.
- **Sleutels controleren is alleen lezen.** `check` doet uitsluitend GET (of HEAD) en geeft een lijstje
  `{ id, label, ok, detail }` (helpers in `adapters/check.ts`): `ok` is `true` (✓), `false` (✗, `detail` zegt in
  gewone taal wat je waar aanpast) of `null` (?, de aanbieder laat het niet zien, of niet gecontroleerd omdat
  inloggen al mislukte). Vaste regels: `login` "Inloggen lukt", `servers` "Servers bekijken", `sizes` "Formaten en
  prijzen ophalen", `rights` "Rechten voor servers maken" / "Rechten om DNS te wijzigen", `zone` "DNS-zone bekijken".
  Rechten alleen beoordelen als de API ze echt laat zien; anders `ok: null` met "Kan de aanbieder niet laten zien;
  blijkt bij het starten". De console toont het lijstje bij elke gekoppelde aanbieder (knop "Sleutels
  controleren", route `POST /api/check`) en na een mislukte koppeling. Zonder `servers.check` gebruikt de console
  een algemene controle (`list` en `fetchSizes`). Opslag is voor elke aanbieder S3 en wordt generiek gecontroleerd
  (ListBuckets, HeadBucket, één bestandsnaam opvragen).

### Kosten en budget

Het overzicht van de console toont bij **Kosten** wat de cloud ongeveer per maand kost, per aanbieder en in totaal
(`GET /api/costs`; het budget zet je met `POST /api/costs/budget`). Zo wordt het berekend (`src/cluster/costs.ts`):

- **Servers**: per draaiende server de maandprijs die de aanbieder bij het aanmaken gaf (`ServerInfo.monthlyCost`,
  nu alleen Hetzner), anders de prijs van dat formaat uit `fetchSizes` zoals de console die bij het koppelen heeft
  opgehaald. Een prijs uit de eigen prijslijst (hieronder) gaat voor. UpCloud geeft centen per uur (`/price`);
  een maand is hooguit 672 uur. Je cloud kent daar de pakketten Starter (gewone schijf, 99,99%), Premium (snelle schijf, 99,999%) en de oude zonder voorvoegsel, die er voor
  nieuwe klanten niet meer zijn ([bron](https://upcloud.com/docs/products/cloud-servers/configurations/), 31-12-2026). In `/price` heten ze `server_plan_STARTER-…` en
  `server_plan_PREMIUM-…` (nagekeken 1-1-2027). Een Starter heeft een langzamere schijf en wordt niet vanzelf gekozen, ook niet bij het profiel Zuinig: na opnieuw
  installeren is die schijf niet nagekeken (`src/cluster/schijfsnelheid.ts`). Geen prijs (Exoscale, AWS, Google, of UpCloud via een Dienst): "onbekend". Slaapt de cloud, dan zijn er geen servers en kosten die
  niets; is hij onbereikbaar, dan tellen de servers uit het manifest nog mee.
- **Opslag**: de bytes in elke bucket (de console telt ze hooguit eens per uur, het cluster eens per 6 uur) maal
  `storage.pricePerGbMonth` van de aanbieder van die opslag (herkend aan de naam `<id>-<regio>`). UpCloud rekent per
  aangebroken 250 GB en Hetzner per 1000 GB (`storage.priceStep`); alle opslag daar telt als één instantie.
- **Oude versies** (alleen het cluster): een back-up met versiebeheer bewaart ook wat is gewijzigd of gewist, en aanbieders rekenen dat mee.
  Eens per dag telt `S3Store.oudeVersies` ze, per klasse. Mag de sleutel het niet zien, dan zegt het scherm dat.
- **Verkeer** (alleen het cluster): elke server telt wat zijn netwerkkaart verstuurt en wat hij met de eigen opslag en andere servers uitwisselt
  (`verkeermeter.ts`; van andere adressen onthoudt hij niets). De leider telt dat elk uur op per maand (`verkeerstand.ts`, tabel `netverkeer`) en rekent het
  door naar een hele maand zodra er een week gemeten is. Wat het kost en wat gratis is staat in `tarieven.ts`, met bron en datum; geeft de aanbieder het zelf
  door, dan gaat dat voor (`servers.fetchVerkeer` bij Hetzner, `storage.fetchPrijzen` bij Scaleway). Een prijs die ontbreekt of in dollars is, is "onbekend".
  Niet te zien: een nieuwe server die bij zijn start de database uit de opslag haalt.

  | Aanbieder | Uit een server | Uit de opslag |
  | --- | --- | --- |
  | Scaleway | gratis | 75 GB per maand gratis, daarna € 0,01 per GB, ook tussen Amsterdam en Parijs; gratis naar een server op dezelfde plek |
  | UpCloud | gratis, bij heel veel verkeer langzamer | gratis |
  | Hetzner | 20 TB per server gratis, daarna € 1 per TB | 1 TB gratis, daarna € 1 per TB |
  | OVHcloud | gratis | gratis |
  | Exoscale | 1,42 GiB per uur per server gratis, daarna € 0,02 per GiB | € 0,02 per GiB |
  | IONOS | 2 TB per maand gratis voor alles samen, daarna € 0,03 per GB | telt samen met de servers |
  | Azure | 100 GB gratis, daarna een prijs in dollars | telt samen met de servers |
  | TransIP, Cyso | onbekend | € 0,01 en € 0,055 per GB |
  | Contabo, Impossible Cloud, Safespring | onbekend | gratis |

- **Tijdelijke servers** (`tijdelijk.ts`): de extra server bij een update en die van de oefening tellen niet als hele maand, maar voor wat ze de afgelopen
  30 dagen echt kostten.
- **Btw**: alle bedragen zijn zonder btw, ook die van Hetzner (die geeft beide). In de app kan de eigenaar een percentage kiezen (`cost_btw`). Dat komt er pas op
  het scherm en bij het budget bij; bewaren gebeurt zonder.
- **Niet meegeteld**: losse schijven, kopieën en adressen die ergens zijn achtergebleven (`onderdeelprijs.ts` kent er wel de prijs van), en wat je bij Vaste kosten
  zelf invult, zoals een domeinnaam of mail-relay. De console toont alleen servers en opslag.
- **Eigen prijslijst** (`src/cluster/prijzen.ts`, scherm *Prijzen*): de leider haalt de prijzen van elke aanbieder waar je cloud een sleutel van
  heeft op de achtergrond op en bewaart ze in `prijslijsten`: elke 6 uur, elke dag (standaard) of elke week, en na een fout elk uur opnieuw. Schermen lezen
  alleen die lijst. Verandert er iets, dan komt het in `prijs_wijzigingen` (bewaartijd bij Regels) en, als je het gebruikt, bij de meldingen
  (`kosten.prijs`). Vlak voor de cloud een server koopt kijkt hij de prijs altijd nog eens na. Een nieuwe adapter doet mee met `fetchSizes`, `fetchBij`
  (vast adres en schijf) en `storage.fetchPrijzen`.
- **Verbruik en tegoed** (`src/cluster/verbruik.ts`): `servers.account(cfg, maand)` leest wat er in een maand echt verbruikt is, per soort, en welk tegoed er
  nog is. Alleen lezen, hooguit eens per uur, tot 11 maanden terug, bewaard in `verbruik`. Kan een aanbieder dat niet, dan zegt `accountUitleg`
  waarom en rekent de cloud het zelf uit (`geschat`).

  | Aanbieder | Waar het vandaan komt | Bijzonder |
  | --- | --- | --- |
  | UpCloud | `/account` en `/account/billing/summary/<maand>` | geldt voor het hele account, met tegoed |
  | Scaleway | `/billing/v2beta1/consumptions` van je project | vraagt het recht BillingReadOnly voor de hele organisatie; de actie `verbruik-lezen` (MIJN-CLOUD.md) zet dat klaar |
  | OVHcloud | verbruik van je Public Cloud-project | de sleutel moet dat mogen lezen |
  | Azure | Cost Management, van je hele abonnement | alleen als er in euro's wordt afgerekend |
  | Hetzner, Exoscale | geen bedragen via de API | de cloud rekent het uit |
  | AWS, Google Cloud | alleen tegen betaling of via een eigen export | de cloud rekent het uit |

  Mag een sleutel het niet lezen, geef dan `uitleg` en `magNiet: true`. *Aanbieders* zegt dat dan meteen bij het invullen van de sleutel (`verbruikCheck`),
  met wat je bij de aanbieder aanzet. De sleutel wordt gewoon bewaard: zonder dit recht rekent de cloud het zelf uit.

  Alleen UpCloud is in het echt gebruikt; Scaleway, OVHcloud en Azure volgen de documentatie en zijn getest tegen een nagebootste API.

**In de app** (Instellingen, Mijn cloud, *Kosten*; `src/kosten.ts`, `web/features/kosten.js`) komt daar een laag bovenop: vaste kosten die de
eigenaar zelf invult, een budget voor de cloud en per gebruiker, de verdeling per gebruiker (servers en vaste kosten gelijk,
opslag naar wat ieder bewaart) en de afgelopen maanden. De leider kijkt elk kwartier. Bij 80% van het budget, erboven, en bij
een tegoed voor minder dan 14 en minder dan 4 dagen komt er één bericht per maand in het postvak, en een aandachtspunt in
Gezondheid. Er wordt nooit iets geblokkeerd. Gebruikers zien hun deel alleen als de eigenaar dat aanzet.

Het budget van de beheerconsole gaat met de andere instellingen naar het cluster (`budget_month`, en `cost_servers` met de
maandprijs per `aanbieder/regio/formaat`). Een budget uit de app (`cost_budget`) gaat voor, tot je in de console een ander
bedrag kiest. De console toont alleen zijn eigen budget.

Lijstprijzen voor opslag (`pricePerGbMonth`), nagekeken op 12-10-2026:

| Aanbieder | Prijs per GB per maand | Bron |
|---|---|---|
| Scaleway | € 0,01606 excl. btw (Standard Multi-AZ, € 0,000022 per GB per uur; prijslijst toont Parijs) | [scaleway.com/en/pricing/storage](https://www.scaleway.com/en/pricing/storage/) |
| Hetzner | € 6,49 per maand met 1 TB opslag en 1 TB verkeer (`priceStep`, nagekeken op 29-12-2026); daarboven per TB-uur | [hetzner.com/storage/object-storage](https://www.hetzner.com/storage/object-storage/) |
| Exoscale | onbekend: de prijs wordt op de pagina met JavaScript geladen (prijzen zijn excl. btw) | [exoscale.com/pricing](https://www.exoscale.com/pricing/) |
| OVHcloud | € 0,00661 in één gebouw, € 0,01303 in drie gebouwen (Parijs, Milaan); de zuinige klasse is goedkoper maar rekent € 0,0037 per GB die je leest | [ovhcloud.com/en-ie/public-cloud/prices](https://www.ovhcloud.com/en-ie/public-cloud/prices/) (31-12-2026) |
| UpCloud | € 5 per aangebroken 250 GB (`priceStep`, nagekeken op 23-12-2026) | [upcloud.com/pricing](https://upcloud.com/pricing/) |
| AWS (S3) | onbekend: de prijslijst is in dollars | [aws.amazon.com/s3/pricing](https://aws.amazon.com/s3/pricing/) |
| Google Cloud | onbekend: de prijslijst is in dollars | [cloud.google.com/storage/pricing](https://cloud.google.com/storage/pricing) |
| TransIP | € 0,01 excl. btw, verkeer naar buiten ook € 0,01 per GB (nagekeken op 27-12-2026) | [transip.nl/public-cloud](https://www.transip.nl/public-cloud/) |
| Leaseweb | € 0,01733, uit een overzicht van een ander (27-12-2026) | |
| Eigen opslag | onbekend (geen aanbieder) | |

Weet je een prijs zeker, zet hem dan in de adapter (`pricePerGbMonth` en `priceInfo` met datum en bron).

### Alle onderdelen

Bij *Alle onderdelen* (`web/features/onderdelen.js`, `src/cluster/onderdelen`) ziet de eigenaar elk ding dat bij een aanbieder staat: servers, schijven,
kopieën, adressen, netwerken, firewalls, opslag, SSH-sleutels, domeinen en certificaten. Ook wat niet bij je cloud hoort, zolang de sleutel het mag zien.

- **Lezen**: `servers.onderdelen(fields, lees)` en `dns.onderdelen(fields, lees, zone)` in de adapter. Die geeft alleen een lezend verzoek (`haal`, altijd
  GET) aan `src/cluster/onderdelen/bij/<aanbieder>.ts`, en dat bestand maakt er `RuwOnderdeel` van. Per soort één `lees("schijf", …)`: weigert de
  aanbieder er een (401 of 403), dan gaat de rest door en staat er bij *Nagekeken per aanbieder* wat de sleutel niet mag zien.
- **Geheimen**: alles wat de aanbieder teruggeeft gaat eerst langs `schoon.ts`. Van een sleutel of wachtwoord blijft alleen over dat hij er is.
- **Bij elkaar leggen** (`samen.ts`): wat je cloud zelf weet naast wat de aanbieder zegt, waar het aan vastzit, van wie het is, en wat er anders staat. "Kost
  misschien onnodig geld" staat er alleen bij iets wat nergens aan hangt, of wat van je cloud was en niet meer gebruikt wordt.
- **Eigen apparaten** (soort `apparaat`, `eigen.ts`): je telefoon of NAS staat er ook bij, zonder wat alleen bij een server hoort. Wat vast is (welke taken) wordt
  bewaard; wat steeds verandert (laatst gezien, tot wanneer de kopie loopt) komt er pas bij het openen bij, anders zou de lijst met wijzigingen volstromen.
- **Wanneer**: de leider kijkt elk uur, na werk aan je servers, en als iemand op verversen tikt (hooguit eens per minuut). Alleen een echte
  wijziging gaat naar de tabellen. Hoe lang de wijzigingen blijven staat bij Regels.
- **Prijzen** (`prijs.ts`): wat de aanbieder bij het onderdeel zelf zegt, en anders de prijslijst (`src/cluster/onderdeelprijs.ts`). Van een schijf of adres dat
  aan een server vastzit staat er niets: dat zit vaak in de prijs van die server. Wat van je cloud was en niets meer gebruikt telt mee bij *Kosten*.

**Aanpassen** (`onderdelen/aanpassen.ts`, `web/features/onderdeelaanpassen.js`): wat er mag beslist `kan`, per onderdeel, met de reden als het nu niet kan.

- **Andere naam** (`namen.ts`): staat alleen in je cloud, met het nummer van de server als sleutel. `place(n)` geeft hem overal. Komt er een andere server voor in de
  plaats, dan gaat de naam mee (`neemNaamMee`).
- **Opnieuw starten** (`src/cluster/herstart.ts`, taak `herstart`): eerst neemt een reserve de leiding over. Dat het gevraagd is wordt bewaard vóór het verzoek,
  want de server die het vraagt kan zelf uitgaan; zo gebeurt het nooit twee keer. Klaar is het pas als de machine echt later is gestart.
- **Groter maken** (`src/cluster/vergroten.ts`): een plan van *Profiel* met één server, dus met dezelfde controles en dertig dagen terug te draaien. De prijs op
  het scherm gaat mee; is die intussen anders, dan gebeurt er niets.
- **Weghalen** (`opruimen.ts`): alleen een schijf, kopie of adres die niets gebruikt, met wachtwoord. Je cloud leest de aanbieder vlak ervoor opnieuw. Kon hij de
  servers daar niet lezen, dan haalt hij niets weg. Per aanbieder zegt `servers.opruimen` waar het staat (`plek`, uit `bij/weg.ts`) en hoe het weggaat
  (`weg`). Zonder dat verwijst het venster naar het account. Een server haal je hier nooit weg: dat gaat bij *Servers*.

Een firewall, netwerk of DNS pas je hier niet aan; dat doet je cloud zelf.

Alles is getest tegen nagebootste antwoorden volgens de documentatie van de aanbieders (`test/onderdelen-lezen.test.ts`, `test/onderdelen-aanpassen.test.ts`), niet tegen echte accounts.

## Aanpassen en zelf toevoegen

In de app, bij *Aanbieders*, zet de eigenaar een aanbieder naar zijn hand (`src/cluster/aanbiedereigen.ts`, `aanbiederroutes.ts`,
`web/features/aanbiederaanpassen.js`):

- **Aanpassen**: locaties aan, uit of erbij, servertypes uit of erbij, een eigen prijs per type of per GB opslag, en het adres van een opslaglocatie.
- **Zelf toevoegen**: een aanbieder met OpenStack en/of S3. De id begint met `zelf-`.
- **Opslag koppelen**: een extra back-up bij elke aanbieder met opslag, met wachtwoord en alleen als schrijven en teruglezen lukt. Heeft de locatie een goedkopere soort, dan kan het ook als
  werkopslag (`purpose: "replica"`): zonder versies en slot, zodat wat er al staat later goedkoper kan worden gezet.
- **Opslag maken**: bij Scaleway en UpCloud maakt je cloud de opslag helemaal zelf (`storage.maken`, `src/cluster/opslagmaken.ts`). De eigenaar vult één keer een sterke sleutel in. Bij Scaleway
  komt er een eigen project met een sleutel die alleen daar iets mag, en bij een back-up niets mag wissen. Bij UpCloud krijgt elke back-up een eigen gebruiker met een beleid waarmee je cloud alleen
  kan lezen en toevoegen, en staan oude versies aan (`alleenToevoegen` bij de opslag); of wissen echt niet lukt wordt geprobeerd, niet aangenomen. De sterke sleutel staat alleen in
  het geheugen van de server die bezig is (`opslagbezig.ts`), nooit in een instelling, taak of logboek. De kern gebruikt niets van een server, zodat de console in de app hem ook kan draaien.
  De bucket krijgt per plek steeds dezelfde naam: wie later terugkomt, gebruikt wat er nog staat. `weg` haalt opslag met precies die naam weer helemaal weg; dat gebruikt alleen de oefening
  met overstappen (CLUSTER.md), voor opslag die ze zelf maakte. Kan een nieuwe aanbieder dit ook met de sleutel voor de servers (`metServers`), vul `weg` dan in.
  In Beheer kan hetzelfde (*Opslag*, *Opslag laten maken*; `src/console/opslaglaten.ts`), zonder dat de sterke sleutel langs je cloud gaat. Wie wil, bewaart hem daar in de kluis (`console.sterk`):
  dan staat hij ook in `kluis.enc`, maar nooit in `admin-config.enc` of op een server. Werk dat na het antwoord doorloopt, gebruikt `doorgaan` (`src/console/bezig.ts`) en `nu()` van de kluis.
- **Een back-up die er al staat op slot** (*Opslag*, *Back-up op slot zetten* in Beheer; `src/console/opslot.ts`, en `kopie-upcloud` in MIJN-CLOUD.md): je cloud krijgt een nieuwe sleutel die alleen kan lezen en
  toevoegen, en waar de sleutel voor de servers ook bij de opslag kan, een eigen account voor de servers (`servers.eigenAccount`). Eerst staat alles klaar en is het geprobeerd, dan neemt je cloud het over, en
  dan pas gaat de vorige sleutel weg. Geeft je cloud halverwege geen antwoord, dan blijven beide sleutels werken en onthoudt de kluis welke nog weg moet (`console.vorigeSleutels`). Een nieuwe aanbieder vult
  `storage.maken.opSlot` in.
- **Back-ups nakijken van buiten je servers** (Beheer, *Instellingen*, *Back-ups nakijken*, en elke week vanzelf als je Beheer opent; `src/console/nakijken.ts`): Beheer vraagt het rechtstreeks aan de aanbieder, met
  de sleutels uit de kluis. Van elke map bekijkt het een stuk (`S3Store.blad`) en daarvan opent het er een paar, liefst wat pas overschreven is: gaat het open met jouw sleutel, en klopt de inhoud met de naam?
  Is er iets kapot, dan zoekt het door te halveren vanaf wanneer, op de klok van de aanbieder, en is er een knop om van voor dat moment verder te gaan. Het zegt het ook als er iets gewist is waar je cloud niet
  kan wissen, als er al dagen niets bij kwam, en als je cloud ergens zelf nog kan wissen. Hooguit een paar MB per opslagplaats, want het draait ook op een telefoon. De uitslag staat alleen in de kluis
  (`console.nagekeken`). De back-uptests van je cloud (CLUSTER.md) blijven de grondige: die lezen alles.
- **Oude back-ups opruimen**: waar de sleutel van je cloud niets mag wissen, doet de eigenaar het in Beheer (*Instellingen*, *Back-ups opruimen*; `src/console/opruimen.ts`). Eerst laat
  Beheer met de gewone sleutel zien wat er per opslagplaats weg mag, hoeveel back-ups er blijven en van wanneer de oudste is. Pas na een ja gaat precies dat weg, met de sterke sleutel. Wat weg mag volgt uit de
  keuze bij Back-ups en Regels, die je cloud in `manifest.enc` zet. Geeft je cloud geen antwoord, dan gaat er niets weg. Een andere aanbieder met zo'n beperkte sleutel vult `storage.maken.eigenaar` in.
- **Loskoppelen** kan met elke opslag, ook als die niet in de app is gekoppeld: alleen als alles in genoeg andere staat en daaruit bewezen terug te halen is. Bij de aanbieder wordt niets gewist.

Alles staat in één gedeelde instelling (`aanbieders_eigen`) die over de ingebouwde adapters heen gaat. `getAdapter` geeft dus altijd de aangepaste
versie. Iets wat uit staat krijgt `uit: true` in plaats van te verdwijnen: het telt niet mee voor iets nieuws, maar een server die er al staat houdt zijn
naam en prijs. Wie zelf een lijst van locaties of types toont voor iets nieuws, slaat `uit` dus over.

Sleutels en opslag die in de app zijn ingevuld hebben `uitApp`. Stuurt de beheerconsole zijn eigen lijst, dan blijven ze staan
(`eigenopslag.ts`). Verzoeken aan een zelf ingevuld adres gaan via `stuur` en komen nooit op het eigen netwerk uit.

## Een aanbieder toevoegen

Gebruikt hij OpenStack? Dan hoef je alleen in te vullen waar hij afwijkt: zie `openstackaanbieders.ts`, en `openstack.ts` voor wat er gedeeld is. Heeft hij
een gewone API met een token en één verzoek per server, dan is een `RestWolk` genoeg: zie `restaanbieders.ts` en `rest.ts`. Heeft hij alleen S3-opslag,
dan is het één blok in `opslagaanbieders.ts`.

1. **Adapter schrijven.** Maak `src/cluster/adapters/<id>.ts` met één `export const <id>: ProviderAdapter`.
   Kijk naar `hetzner.ts` (eenvoudig, met token) of `exoscale.ts`/`ovh.ts` (ondertekende verzoeken). Gebruik
   `api()` en `getJson()` uit `adapters/http.ts`: die gaan via `fetch`, zodat tests een nep-API kunnen inprikken.
   Een basis-URL die tests willen omleiden mag uit een omgevingsvariabele komen (`EIGEN_<ID>_API`).
2. **In de registry zetten.** Importeer hem in `src/cluster/adapters.ts` en zet hem in `BUILTIN`. De volgorde is
   de volgorde in de console. Meer hoeft niet: de console (opslag, servers, DNS), de prijzen, de
   verspreidingsvoorstellen en de Android-app volgen vanzelf.
3. **Testen tegen een nagebootste API.** Zet tests in `test/adapters.test.ts` (of een eigen `test/<id>.test.ts`):
   - vervang `globalThis.fetch` door een nep-API die per verzoek antwoordt en de toestand bijhoudt (servers, records);
   - **reken in de nep-API de handtekening of het token zelf na** volgens de documentatie van de aanbieder, los van
     de adapter-code, en weiger (401/403) als het niet klopt;
   - doorloop `create` → `list` → `destroy` (ook twee keer `destroy`), `fetchSizes`, en bij DNS `connect` en
     `setRecords` (nieuw, bijwerken, niets veranderd, weghalen, MX en TXT);
   - de registrytest controleert vanzelf dat je adapter compleet is (velden, uitleg, https-endpoints).
   Het voorbeeld onderaan `test/adapters.test.ts` ("een eigen aanbieder toevoegen") laat zien dat een geregistreerde
   adapter meteen in de console staat, te koppelen is, prijzen geeft en voor DNS te kiezen is.
4. **Android.** De app gebruikt je adapter zoals hij is. Neem dus voor verzoeken `src/verkeer.ts`, en van `node:crypto` alleen wat in
   `src/console/telefoon/crypto.ts` staat.
5. **Sleutels controleren.** Geef `servers.check` en/of `dns.check` (alleen lezen, zie hierboven) en zet de
   verwachte lijstjes in `test/fixtures/key-checks.json` (voor `test/key-check.test.ts`).
   Probeer het daarna met een echt account (zie "Testen met een echt account").
   Kan je API ook schijven, adressen en firewalls opsommen, geef dan `servers.onderdelen` (zie *Alle onderdelen*). Zonder dat zie je van je servers
   alleen wat de cloud zelf weet. Kan je API een losse schijf, kopie of los adres verwijderen, zet het pad dan in `WEG` (`onderdelen/bij/weg.ts`) en geef
   `servers.opruimen`.
   Heeft hij S3-opslag, kijk dan of zijn uitleg `If-Match` en `If-None-Match` bij PutObject belooft, ook met versiebeheer of een slot. Zo ja, zet
   hem met bron en datum in `src/cluster/opslagstem/beloofd.ts`: dan kan die opslag meebeslissen (CLUSTER.md, "Je eigen opslag beslist mee").
6. **Soevereiniteit.** Zet je aanbieder in `web/shared/soevereiniteit.js`: eigenaar, recht, datacenters en keurmerken, elk met
   datum en bron. Een test faalt zolang dat ontbreekt. Zie SOEVEREINITEIT.md. Zet er ook bij wat hij belooft, hoe het met privacy en vertrek
   zit, en of er lekken of storingen waren (`src/cluster/toets`, zie AANBIEDERS-TOETSEN.md).
7. **Hier documenteren.** Voeg je aanbieder toe aan de tabel bovenaan en schrijf een stukje zoals hieronder: welke
   sleutel en rechten, beperkingen, en wat je níet tegen een echt account hebt kunnen testen.
8. **Pull request** zoals in CONTRIBUTING.md: `npm run typecheck`, `npm test`.

## Testen met een echt account

De tests praten alleen met nagebootste API's. Of een adapter ook bij de echte aanbieder werkt, controleer je met

```sh
HCLOUD_TOKEN=… DOMAIN=vanes.nl npm run live-check            # alles waarvan de variabelen gezet zijn
npm run live-check -- ovh desec                              # alleen deze aanbieders
```

Het script (`scripts/live-check.ts`) doet **alleen lezende verzoeken**: per aanbieder dezelfde "Sleutels
controleren" als de console, plus `fetchSizes` in elke regio (aantal formaten en de goedkoopste met prijs). Er wordt
niets aangemaakt of gewijzigd en geheimen worden niet afgedrukt. Exitcode 1 als er iets met ✗ is.

Alleen de prijzen van UpCloud nodig? Start in GitHub *Live-test bij een aanbieder*; die staat standaard op **Alleen prijzen lezen**. Dan gaat er één vraag uit, om de prijslijst te
lezen (`scripts/live-prijzen.mjs`). De gewone proef en zijn opruiming starten dan niet.

| Aanbieder | Omgevingsvariabelen |
|---|---|
| Hetzner (servers, DNS) | `HCLOUD_TOKEN` |
| Scaleway (servers, DNS) | `SCW_SECRET_KEY`, `SCW_PROJECT_ID`, optioneel `SCW_ACCESS_KEY` (dan ook de rechten via IAM) |
| UpCloud | `UPCLOUD_TOKEN`, of `UPCLOUD_USERNAME` en `UPCLOUD_PASSWORD` |
| Exoscale (servers, DNS) | `EXOSCALE_KEY`, `EXOSCALE_SECRET` |
| OVHcloud (servers, DNS) | `OVH_APP_KEY`, `OVH_APP_SECRET`, `OVH_CONSUMER_KEY`, voor servers ook `OVH_PROJECT` |
| TransIP | `TRANSIP_PROJECT`, `TRANSIP_USERNAME`, `TRANSIP_PASSWORD` |
| Leaseweb | `LEASEWEB_CUSTOMER`, `LEASEWEB_PROJECT`, `LEASEWEB_USERNAME`, `LEASEWEB_PASSWORD` |
| Elke andere aanbieder met servers | `<AANBIEDER>_<VELD>`, zoals `IONOS_TOKEN` of `CYSO_APP_ID` en `CYSO_APP_SECRET` (`scripts/live-inlog.ts`) |
| AWS (servers) | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` |
| Azure (servers) | `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SUBSCRIPTION_ID` |
| Google Cloud (servers) | `GOOGLE_SERVICE_ACCOUNT` (inhoud van het sleutelbestand) |
| deSEC (DNS) | `DESEC_TOKEN` |
| S3-opslag (elke aanbieder) | `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, optioneel `S3_REGION`, `S3_BUCKET` |
| Zone voor DNS | `DOMAIN` (anders alleen "zones bekijken") |

Wat elke controle gebruikt (allemaal GET; bij Azure en Google vooraf één POST om in te loggen):

| Aanbieder | Verzoeken | Wat `?` blijft |
|---|---|---|
| Hetzner | `/v1/servers`, `/v1/server_types`, `/v1/zones?name=` | rechten: een token is "lezen" of "lezen en schrijven", dat laat de API niet zien |
| Scaleway | `instance/v1/zones/nl-ams-1/servers` en `/products/servers`, `domain/v2beta1/dns-zones`; met toegangssleutel IAM: `api-keys/{sleutel}` → `users/{id}` (eigenaar = alles) of `applications/{id}` → `groups` → `policies` → `rules` (permission sets `InstancesFullAccess` / `DomainsDNSFullAccess` / `AllProductsFullAccess`) | rechten zonder toegangssleutel (de console zoekt hem bij Scaleway-opslag met dezelfde geheime sleutel), of als de sleutel IAM niet mag lezen |
| UpCloud | `/1.3/account`, `/1.3/server`, `/1.3/plan`, `/1.3/price`, `/1.3/account/billing/summary/<maand>` | rechten (API-tokens hebben altijd API-toegang; wat ze mogen laat de API niet zien) |
| Exoscale | `/v2/instance`, `/v2/instance-type`, `/v2/dns-domain`, `/v2/api-key/{sleutel}` → `/v2/iam-role/{id}` (policy per dienst `compute`/`dns`: allow, deny of rules) | rechten bij een rol met eigen regels (CEL), of als de sleutel IAM niet mag lezen; een nog niet aangemaakte zone |
| OVHcloud | `/auth/time`, `/auth/currentCredential` (status en rechtenregels van de sleutel), `/cloud/project/{id}`, `…/instance`, `…/flavor?region=GRA11`, `/domain/zone/{zone}` | niets: de rechten staan in de sleutel zelf |
| AWS | EC2 `DescribeInstances`, `DescribeInstanceTypes` | rechten: blijken bij het starten |
| Azure | `/resourcegroups`, `Microsoft.Compute/skus`, `Microsoft.Authorization/permissions` | rechten bij een eigen, beperkte rol |
| Google Cloud | `aggregated/instances`, `machineTypes` | rechten: blijken bij het starten |
| deSEC | `/domains/`, `/domains/{zone}/` | rechten: wat een token mag schrijven ziet alleen een token met beheerrechten; een nog niet toegevoegd domein |

## Per aanbieder

### Scaleway (Frankrijk)

- **Servers**: Instances in Amsterdam (3 zones), Parijs en Warschau. Elke server krijgt een eigen IPv4-adres;
  herkend aan de tags `cluster=…` en `node=…`. Prijzen live uit de API.
- **Opslag**: Object Storage in Amsterdam, Parijs en Warschau.
- **DNS**: Domains and DNS. Het domein moet al in Scaleway staan (bij Scaleway geregistreerd, of als extern domein
  toegevoegd); de console maakt de zone niet zelf aan.
- **Sleutel**: Console → IAM → API-sleutels. Voor servers: `InstancesFullAccess`; voor opslag
  `ObjectStorageFullAccess`; voor DNS `DomainsDNSFullAccess`. Het project-ID staat bij Project → Instellingen.
- **Snelle route**: *Eén sleutel bij Scaleway* regelt opslag, servers en mail in één keer (`/api/quick/scaleway`).
  Dat is een extra van deze adapter; de rest van de code gaat niet van Scaleway uit.
- **Niet tegen een echt account getest**: DNS-notatie (MX als `data` met aparte `priority`, TXT zonder
  aanhalingstekens), en of `PATCH …/records` met `delete` een 404 geeft als er niets was.
- **Certificaten**: DNS-01 via `caddy-dns/scaleway`. Die module wil naast de geheime sleutel ook het
  organisatie-ID; de console zoekt dat bij het koppelen zelf op (`GET /account/v3/projects/{project_id}` van de zone)
  en bewaart het in de DNS-koppeling. Mag de sleutel het project niet lezen, dan blijft het bij HTTP-01 (zie onder).
- **Beperkingen**: geen reverse DNS via de adapter.

### Hetzner (Duitsland)

- **Servers**: Falkenstein, Neurenberg, Helsinki; labels `cluster`, `node`, `kind`; reverse DNS via de API.
- **Opslag**: Object Storage in Falkenstein, Neurenberg en Helsinki.
- **DNS**: de nieuwe DNS in de Cloud API (zones/rrsets). Maak de zone eerst aan in de Hetzner Console → DNS; een
  zone die nog in de oude DNS-console staat, werkt niet.
- **Sleutel**: Hetzner Console → je project → Beveiliging → API-tokens → *lezen en schrijven*. Hetzelfde token werkt
  voor servers en DNS. S3-sleutels maak je apart bij Object Storage.
- **Beperkingen**: uitgaande poort 25 is bij nieuwe accounts dicht (vraag openzetten aan of gebruik een relay).

### UpCloud (Finland)

- **Servers**: Amsterdam, Frankfurt, Helsinki, Stockholm; labels `cluster`, `node`, `kind`.
- **Opslag**: Managed Object Storage met een eigen endpoint (de gebruiker plakt het endpoint).
- **DNS**: UpCloud heeft geen DNS-dienst.
- **Sleutel**: UpCloud Hub → Account → API-tokens; zet API-toegang aan voor het account. Je servers krijgen daarna liefst een eigen subaccount (`upcloud-account.ts`): dat ziet de servers, en niet de opslag.
- **Beperkingen**: de plannen-API geeft geen prijzen; de console toont "prijs onbekend".

### Exoscale (Zwitserland)

- **Servers**: Compute API v2 op `https://api-<zone>.exoscale.com/v2`, zones `ch-gva-2`, `ch-dk-2`, `de-fra-1`,
  `de-muc-1`, `at-vie-1`, `at-vie-2`, `bg-sof-1`. Formaten `standard.<maat>` (bijv. `standard.small`); template
  *Ubuntu 24.04* (de nieuwste); cloud-init in base64; labels `cluster`, `node`, `kind`; publiek IPv4 + IPv6;
  reverse DNS via `/reverse-dns/instance/{id}`. Exoscale laat standaard geen verkeer binnen: de adapter maakt
  eenmalig de security group **eigen-cloud** die alles doorlaat (TCP, ICMP, IPv4 en IPv6); ufw op de server filtert.
- **Ondertekening** (EXO2-HMAC-SHA256): het bericht is
  `"<METHOD> <pad>\n<body>\n<waarden van de query-parameters, op naam gesorteerd>\n\n<expires>"`, de handtekening is
  `base64(HMAC-SHA256(geheim, bericht))`, en de header
  `EXO2-HMAC-SHA256 credential=<sleutel>[,signed-query-args=a;b],expires=<unix-tijd>,signature=<…>`. De tekst in de
  documentatie zegt "HMAC van het base64-gecodeerde bericht"; de referentie-implementatie (requests-exoscale-auth)
  doet base64 van de HMAC. Wij volgen de referentie-implementatie; de test rekent het zo na.
- **Opslag**: SOS in alle zones (`https://sos-<zone>.exo.io`).
- **DNS**: Exoscale DNS (v2 `dns-domain` en records). Je hebt een DNS-abonnement bij Exoscale nodig. De console maakt
  de zone zelf aan. Nameservers: `ns1.exoscale.ch`, `ns1.exoscale.com`, `ns1.exoscale.io`, `ns1.exoscale.net`.
- **Sleutel**: Portal → IAM → Rollen: een rol met de diensten *Compute* en *DNS* (en *SOS* voor opslag). Daarna IAM →
  API-sleutels → sleutel met die rol. Je krijgt een sleutel (begint met `EXO`) en een geheim.
- **Beperkingen**: geen prijs-API, dus "prijs onbekend" (de console kiest dan op geheugen); geen Caddy-module
  (certificaten via HTTP-01, zie onder).
- **Niet tegen een echt account getest**: de exacte namen van publieke templates (we zoeken op "Ubuntu 24.04"),
  `public-ip-assignment: "inet4"` samen met `ipv6-enabled: true`, of de API TXT-inhoud zonder aanhalingstekens wil
  (en lange DKIM-sleutels zelf splitst), MX-inhoud zonder punt aan het eind, en het formaat van de `labels`-filter
  (daarom filteren we de lijst zelf).

### OVHcloud (Frankrijk)

- **Servers**: Public Cloud-instances in één project, regio's `GRA11` (Gravelines), `SBG5` (Straatsburg), `DE1`
  (Frankfurt), `WAW1` (Warschau) en `UK1` (Londen). Image *Ubuntu 24.04*, uurfacturering. OVHcloud-instances hebben
  geen labels: de adapter herkent ze aan de naam `<cluster>-<node-id>` (node-id's zijn `n-<hex>`).
  Na het aanmaken wacht de adapter tot de instance een publiek IPv4-adres heeft.
- **Ondertekening**: `X-Ovh-Signature = "$1$" + sha1_hex(AS+"+"+CK+"+"+METHOD+"+"+URL+"+"+BODY+"+"+TIJD)`, met de
  servertijd uit `GET /auth/time` (zoals de officiële bibliotheken).
- **Prijzen**: uit de openbare catalogus `GET /order/catalog/public/cloud?ovhSubsidiary=FR` (zonder sleutel): de
  uurprijs van de `planCodes.hourly` van het formaat × 730. Lukt dat niet, dan "prijs onbekend".
- **Opslag**: Object Storage (S3) in `gra`, `sbg`, `de`, `waw`, `uk` (`https://s3.<regio>.io.cloud.ovh.net`).
  Sleutels: Public Cloud → Users & Roles → gebruiker met de rol *ObjectStore operator* → S3-sleutels genereren.
- **DNS**: OVHcloud DNS (`/domain/zone/{zone}/record` en daarna `/refresh`). De zone moet al bij OVHcloud staan.
- **Sleutel**: een *application key*, *application secret* en *consumer key*, plus het project-ID van je Public
  Cloud-project. Maak ze in één keer op
  <https://eu.api.ovh.com/createToken/> met precies deze rechten (vervang `{projectId}` en `{zone}`, of gebruik `*`):

  | Methode | Pad |
  |---|---|
  | GET | `/cloud/project/{projectId}/*` |
  | POST | `/cloud/project/{projectId}/instance` |
  | DELETE | `/cloud/project/{projectId}/instance/*` |
  | GET | `/domain/zone/{zone}` |
  | GET | `/domain/zone/{zone}/*` |
  | POST | `/domain/zone/{zone}/*` |
  | DELETE | `/domain/zone/{zone}/record/*` |

  (`/auth/time` en de openbare catalogus hebben geen sleutel nodig. Zonder DNS bij OVHcloud kun je de twee
  `/domain`-regels weglaten.) Een vooringevulde link staat in de code als `OVH_CREATE_TOKEN_URL`; de lijst als
  `OVH_ACCESS_RULES` (een test controleert dat elk verzoek van de adapter erdoor gedekt is).
- **Certificaten**: DNS-01 via `caddy-dns/ovh` met dezelfde drie sleutels (endpoint `ovh-eu`). De rechten hierboven
  op `/domain/zone/…` zijn genoeg (de module gebruikt GET, POST `…/record`, DELETE `…/record/*` en POST `…/refresh`).
- **Beperkingen**: geen reverse DNS via de adapter (stel hem in via het OVHcloud-beheer → Network → IP).
- **Niet tegen een echt account getest**: of `userData` platte tekst mag zijn (wij sturen het script zoals het is),
  de eenheid van `ram` bij formaten (wij gaan uit van GB, zoals bij `d2-2` = 2 GB), de prijs-eenheid in de catalogus
  (wij gaan uit van 1/100.000.000 euro), of `createToken` herhaalde parameters in de link accepteert, en of de
  record-API TXT-waarden mét aanhalingstekens teruggeeft (zo niet, dan zet de adapter ze bij elke ronde opnieuw).

### TransIP en Leaseweb (Nederland)

Allebei OpenStack, dus met dezelfde code (`openstack.ts`): inloggen bij Keystone v3, servers bij Nova, netwerk bij Neutron, images bij Glance.

- **TransIP**: regio `AMS2` met drie zones (`AMS2@AMS2-EQ3`, `-EU4`, `-GS5`). De server hangt rechtstreeks aan `net-public` en `net-public-ipv6`. Geen
  prijs-API: `transipPrijs` rekent de openbare prijslijst na, per 28 dagen omgerekend naar een maand. De gebruiker is een OpenStack-gebruiker, niet de
  inlognaam van TransIP.
- **Leaseweb**: het nieuwe platform, zones `eu-west-3-az1` en `-az2` in Amsterdam. Een server krijgt een los adres (floating IP) en start van een eigen
  schijf, want de types hebben er geen. Alleen van drie types is de prijs bekend; de rest vul je zelf in bij *Aanpassen*.
- **De deur**: een security group `eigen-cloud` met alleen mail, web en het verkeer tussen de servers. Geen SSH.
- **Opslag**: S3. Kent een opslag de regio in het verzoek niet, dan maakt de cloud de bucket zonder regio.
- **Niet tegen een echt account getest**: alles hierboven komt uit de documentatie en is getest tegen een nagebootste OpenStack (`test/helpers/nep-openstack.ts`).

### Zeven andere aanbieders met OpenStack

`openstackaanbieders.ts`, met dezelfde code als hierboven.

| Aanbieder | Inloggen | Netwerk | Bijzonder |
|---|---|---|---|
| Cyso Cloud | sleutel (application credential) | los adres | het inlogadres hangt van het account af; alleen adressen van `fuga.cloud` en `cyso.cloud` mogen |
| Leafcloud | sleutel | rechtstreeks aan `external` | sleutels voor opslag gaan via hun helpdesk |
| SysEleven | sleutel van een service account | los adres | prijzen met 50 GB schijf erbij |
| Infomaniak | gebruiker en wachtwoord | rechtstreeks aan `ext-net1` | je cloud maakt de sleutels voor de opslag zelf |
| Safespring | sleutel | rechtstreeks aan `public` | |
| Elastx | sleutel | los adres | alleen servers |
| Binero | gebruiker en wachtwoord (domein `default`) | los adres | je cloud maakt de sleutels voor de opslag zelf |

**Sleutels vanzelf** (`storage.maakSleutel`): kan een aanbieder zelf S3-sleutels uitgeven aan wie al is ingelogd, dan hoeft de eigenaar bij *Opslag koppelen*
niets in te vullen. Bij OpenStack is dat `/v3/users/<gebruiker>/credentials/OS-EC2`. Heeft de gebruiker voor dit project al een sleutel, dan gebruikt je cloud die.

### IONOS, cloudscale.ch, DigitalOcean, Vultr en Akamai

- **IONOS** (`ionos.ts`): een server staat in een eigen virtueel datacenter met een eigen netwerk en een vast adres (IP-blok). De beschrijving van het
  datacenter zegt van welke cloud en server het is. Weghalen haalt alle drie weg. Je kiest zelf processors, geheugen en schijf; de prijs is uitgerekend met
  hun prijslijst van 1 december 2026.
- **De andere vier** (`restaanbieders.ts`, gedeeld deel in `rest.ts`): een token, en de labels `cluster:…`, `node:…` en `kind:…` om een server terug te vinden.
  Hun prijzen zijn in dollars of frank. Die rekenen we niet om; de eigenaar kan zelf een prijs invullen. Zonder prijs slaat het automatische advies ze over.
- **Uitgaande mail** staat vaak dicht: bij DigitalOcean de poorten 25, 465 en 587, bij Vultr poort 25 (openen kan op aanvraag), bij Akamai alle drie voor
  sommige nieuwe accounts. Voor mail heb je dan een relay nodig, bij DigitalOcean een op een andere poort (documentatie van alle drie, 27-12-2026).

### Aanbieders met alleen opslag

`opslagaanbieders.ts`: allemaal S3, dus alleen adressen, uitleg en prijs. Bij Cubbit krijg je een eigen adres. Contabo verkoopt opslag alleen nog aan bestaande
klanten. Backblaze zet de regio vast bij het maken van het account.

**Niet tegen een echt account getest**: geen van deze 23. Alles komt uit hun documentatie en is getest tegen nagebootste API's
(`test/aanbieders-meer.test.ts`). Bewust weggelaten op 27-12-2026: Cleura, plusserver en Leviia.

### Amazon Web Services (Verenigde Staten)

- **Servers**: EC2 Query API (versie 2016-11-15, Signature V4) in `eu-central-1` (Frankfurt), `eu-west-1` (Dublin),
  `eu-west-3` (Parijs) en `eu-north-1` (Stockholm): de regio's in de EU die in elk account aanstaan. Formaten `t3` en
  `m7i`, het nieuwste Ubuntu 24.04 van Canonical, een versleutelde schijf van 25 GB; tags `cluster`, `node`, `kind`. Bij `t3`
  staat "unlimited" uit, zodat drukte geen extra rekening geeft. Een opstartscript boven 16 KB gaat ingepakt mee (cloud-init pakt het uit).
- **Netwerk**: het standaardnetwerk (default VPC) van de regio, met één security group **eigen-cloud**.
- **Opslag**: S3 in dezelfde regio's.
- **Sleutel**: IAM → gebruiker met `AmazonEC2FullAccess` (en `AmazonS3FullAccess` voor opslag) → toegangssleutel. Krapper kan
  voor servers ook, met precies deze rechten: `ec2:DescribeInstances`, `DescribeInstanceTypes`, `DescribeImages`, `DescribeVpcs`,
  `DescribeSecurityGroups`, `CreateSecurityGroup`, `AuthorizeSecurityGroupIngress`, `RunInstances`, `TerminateInstances` en `CreateTags`.
- **Beperkingen**: prijzen alleen in dollars, dus "prijs onbekend"; geen DNS en geen reverse DNS via de adapter; uitgaande poort 25
  is dicht tot je AWS vraagt hem open te zetten (gebruik een relay).
- **Niet tegen een echt account getest.** Wel tegen moto (een nagebouwde EC2), en de ondertekening is gelijk aan die van botocore.

### Microsoft Azure (Verenigde Staten)

- **Servers**: Azure Resource Manager in elf regio's in de EU. Elke server krijgt een eigen resourcegroep
  `eigen-cloud-<cluster>-<node>` met netwerk, firewall, vast IPv4-adres, schijf (32 GB) en server, in één keer gemaakt met een
  sjabloon. Weghalen is de groep weghalen, dus er blijft niets achter dat geld kost. De adapter raakt nooit andere groepen aan.
- **Formaten**: `Basv2` (gedeelde processor) en `Dasv5`, voor zover je abonnement ze in die regio mag gebruiken.
- **Prijzen**: de openbare prijslijst in euro (`prices.azure.com`, zonder sleutel): uurprijs × 730, plus het IP-adres en de
  schijf (samen ongeveer € 5,55 per maand, vast bedrag in de code, 23-12-2026). Verkeer telt niet mee.
- **Opslag**: geen. Azure Blob Storage praat geen S3; kies voor opslag een andere aanbieder.
- **Sleutel**: Microsoft Entra ID → App-registraties → nieuwe registratie met een clientgeheim; geef de app op het abonnement de
  rol *Inzender* (Contributor). Een clientgeheim verloopt na hooguit twee jaar: daarna kan de cloud geen servers meer maken of
  vervangen tot je een nieuw geheim invult.
- **Beperkingen**: uitgaande poort 25 is bij de meeste abonnementen altijd dicht (gebruik een relay); geen DNS en geen reverse DNS.
- **Niet tegen een echt account getest**: het hele sjabloon, de prijsfilter op `productName`, en hoe lang een uitrol duurt
  (de adapter wacht tot 10 minuten).

### Google Cloud (Verenigde Staten)

- **Servers**: Compute Engine v1 in Nederland (drie zones in de Eemshaven), België, Frankfurt, Parijs, Finland, Warschau, Milaan en
  Madrid. Formaten `e2`, Ubuntu 24.04, 25 GB schijf; labels `cluster`, `node`, `kind`. De server zelf krijgt geen rechten in het project.
- **Netwerk**: het standaardnetwerk `default`, met één firewallregel **eigen-cloud** die alleen voor onze servers geldt.
- **Opslag**: Cloud Storage via het S3-adres `https://storage.googleapis.com`, met HMAC-sleutels (Cloud Storage → Instellingen →
  Interoperabiliteit). Dat is een andere sleutel dan die voor de servers.
- **Sleutel**: zet de Compute Engine API aan, maak een serviceaccount met de rol *Compute-beheerder* en plak het hele
  sleutelbestand (JSON). Sommige organisaties verbieden zulke sleutels; dan moet de beheerder ze toestaan.
- **Beperkingen**: prijzen alleen per onderdeel, dus "prijs onbekend"; uitgaande poort 25 is altijd dicht (gebruik een relay); geen
  DNS en geen reverse DNS via de adapter.
- **Niet tegen een echt account getest**: servers, en de opslag met versiebeheer en object-lock via het S3-adres.

### deSEC (Duitsland, alleen DNS)

- Gratis, open source, non-profit. De console kan zelf een account aanmaken (gratis adres `naam.dedyn.io`), of je
  plakt een token van <https://desec.io> (Token Management). De console zet de zone klaar.
- Minimale TTL van een uur; dat is geen probleem, want failover hangt niet van DNS af.

### Openprovider (Nederland, alleen DNS)

- Voor domeinen die bij Openprovider (registrar) staan: de DNS hoeft dan niet te verhuizen. Velden: gebruikersnaam en
  wachtwoord van een contactpersoon met API-toegang (controlepaneel → Account → Contactpersonen → API). Staat er bij
  die gebruiker een lijst met IP-adressen, dan moet ook het adres van het apparaat (en van je servers) erop.
- API (`src/cluster/adapters/openprovider.ts`, Java `Openprovider.java`): `POST /auth/login` → token (Bearer), daarna
  `GET/POST /dns/zones`, `GET /dns/zones/{zone}/records` en `PUT /dns/zones/{zone}` met `records: {remove, add}`.
  Een `code` ≠ 0 in het antwoord is een fout (ook bij HTTP 200). Basisadres `https://api.openprovider.eu/v1`
  (`EIGEN_OPENPROVIDER_URL`; developer.openprovider.com, get-started), met de paden uit de swagger van `/v1beta` (branch `v1beta`,
  swagger.json in github.com/openprovider/api-documentation).
- `connect` maakt de zone aan als die er nog niet is; de nameservers zijn `ns1.openprovider.nl`, `ns2.openprovider.be`
  en `ns3.openprovider.eu`. Minimale TTL 900 seconden. Geen Caddy-module: certificaten via HTTP-01.
- **Niet tegen een echt account getest** (staat niet in de documentatie): of recordnamen relatief (`www`, leeg voor
  het domein zelf) geschreven moeten worden (zo doet de adapter het; bij lezen telt relatief én volledig), of TXT-waarden
  zonder aanhalingstekens goed zijn, en de minimale TTL.
- Dezelfde client gebruikt "Aanbieder worden" voor domeinen kopen, nameservers en DNSSEC zetten en de IP-lijst van
  de API-gebruiker (zie BROKER.md, *Wat je nodig hebt*).

### Eigen opslag

- Elke S3-compatibele opslag met een eigen endpoint (NAS thuis, MinIO, Garage). Ideaal als extra back-up.

## Waar staat de DNS van een domein? (DNS-over-HTTPS)

Om te zien of een domein al naar de juiste nameservers wijst (en of DNSSEC aan staat), zoeken de console en de app
NS-, A- en DS-records op via **DNS-over-HTTPS** (RFC 8484, het gewone binaire DNS-bericht, `GET …?dns=`), bij
Europese resolvers die geen IP-adressen van gebruikers bewaren en niets wegfilteren: eerst Quad9 zonder blokkeerlijst
(`https://dns10.quad9.net/dns-query`, stichting in Zwitserland; docs.quad9.net/services, quad9.net/support/faq), anders
DNS4EU zonder filter (`https://unfiltered.joindns4.eu/dns-query`, EU; IP-adres geanonimiseerd vóór het loggen,
joindns4.eu/for-public). Zonder filter, zodat een domein op een blokkeerlijst niet als "bestaat niet" telt. JSON
(`application/dns-json`) gebruiken we niet: Quad9 documenteert dat niet. Code: `src/console/doh.ts`, ook
de herkenning van bekende DNS-aanbieders aan hun nameservers; andere resolvers in tests met `EIGEN_DOH_URLS`.

## Certificaten en DNS (Caddy)

Elke server haalt zijn eigen certificaat voor `cloud.<domein>`. Omdat dat adres naar meerdere servers wijst, werkt
dat het best via DNS-01: Caddy zet dan zelf een record bij je DNS-aanbieder. Dat kan alleen als de Caddy-module in
`Dockerfile.caddy` zit (adapter-functie `dns.caddy`):

| DNS-aanbieder | Certificaten | Caddy-module (vaste versie in `Dockerfile.caddy`) | Wat Caddy nodig heeft |
|---|---|---|---|
| deSEC | DNS-01 | `github.com/caddy-dns/desec@v1.1.0` | token |
| Hetzner | DNS-01 | `github.com/caddy-dns/hetzner/v2@v2.0.1` (Cloud DNS API) | API-token |
| Scaleway | DNS-01 | `github.com/caddy-dns/scaleway@v0.2.2` | geheime sleutel + organisatie-ID (zoekt de console zelf op) |
| OVHcloud | DNS-01 | `github.com/caddy-dns/ovh@v1.1.0` | application key, application secret, consumer key |
| Exoscale | HTTP-01 | geen: `caddy-dns/exoscale` is sinds 2024 niet bijgewerkt (libdns 0.2, bouwt niet met Caddy 2.10+) | — |
| Eigen Cloud Dienst | DNS-01 | `github.com/caddy-dns/acmedns@v0.7.0` | acme-dns-account van de dienst |

De sleutels staan, net als het Hetzner-token, direct in de `Caddyfile` die de app zelf schrijft (`/data/Caddyfile`,
bestandsrechten 600). Caddy gebruikt de eerste DNS-koppeling waarvoor de regel compleet is; ontbreekt er een
veld (bijv. geen organisatie-ID bij Scaleway), dan telt de volgende koppeling, en anders HTTP-01.

Met HTTP-01 kan de controle bij meerdere servers op een andere server uitkomen en duurt het soms even voor elke
server een certificaat heeft. Komt er een onderhouden module voor Exoscale, voeg die dan toe aan
`Dockerfile.caddy` en een `caddy`-functie aan de adapter, in één pull request.
