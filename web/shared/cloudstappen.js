/**
 * Hoe je een aanbieder instelt, in stappen met een link, voor het scherm "Mijn clouds" (web/features/clouds.js). De sleutel is de id
 * van de adapter (src/cluster/adapters.ts); test/clouds.test.ts faalt als er een aanbieder bij komt zonder stappen.
 * Knoppen en menu's staan er zoals de aanbieder ze noemt. Nagekeken bij Hetzner, UpCloud, Exoscale, OVHcloud en Azure op 24-12-2026, bij
 * TransIP, Leaseweb en alles van Cyso tot en met Wasabi op 27-12-2026.
 * De laatste stap (de sleutel invullen) zet het scherm er zelf bij.
 */
export const STAPPEN = {
  hetzner: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Hetzner Console", url: "https://console.hetzner.com" },
    { tekst: "Maak een nieuw project, alleen voor je cloud. Je cloud mag daar servers maken en weghalen." },
    { tekst: "Open het project en kies Security, dan API tokens, dan Generate API token." },
    { tekst: "Kies Read & Write en kopieer het token. Je ziet het maar één keer." },
  ],
  scaleway: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Scaleway Console", url: "https://console.scaleway.com" },
    { tekst: "Maak een project, alleen voor je cloud. Het project-ID staat bij Project, Settings." },
    { tekst: "Maak bij IAM een API-sleutel en kies dat project. Hoort de sleutel bij een applicatie, geef die dan ook BillingReadOnly. Dan ziet je cloud wat je verbruikt.", naam: "API-sleutels bij Scaleway", url: "https://console.scaleway.com/iam/api-keys" },
    { tekst: "Kopieer de geheime sleutel (Secret key). Je ziet hem maar één keer." },
  ],
  upcloud: [
    { tekst: "Maak een account en stort een bedrag. Een proefaccount stopt vanzelf en dan is alles daar weg.", naam: "UpCloud Hub", url: "https://hub.upcloud.com" },
    { tekst: "Kies Account, API tokens, en dan Add new API token." },
    { tekst: "Laat toegang vanaf alle IP-adressen toe. Een token werkt hooguit een jaar, dus zet de einddatum in je agenda." },
    { tekst: "Kopieer het token. Je ziet het maar één keer." },
  ],
  exoscale: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Exoscale Portal", url: "https://portal.exoscale.com/register" },
    { tekst: "Kies IAM, Roles, en maak een rol die Compute mag gebruiken." },
    { tekst: "Kies IAM, Keys, en maak een sleutel met die rol." },
    { tekst: "Kopieer de sleutel en het geheim. Het geheim zie je maar één keer." },
  ],
  ovh: [
    { tekst: "Maak een account en een Public Cloud-project, alleen voor je cloud. Het project-ID staat bovenaan in het project.", naam: "OVHcloud Public Cloud", url: "https://www.ovhcloud.com/nl/public-cloud/" },
    { tekst: "Maak de sleutels. De juiste rechten staan al ingevuld. Kies een geldigheid zonder einddatum.", naam: "Sleutels maken bij OVHcloud", url: "https://eu.api.ovh.com/createToken/?GET=/cloud/project/*&POST=/cloud/project/*/instance&DELETE=/cloud/project/*/instance/*&GET=/domain/zone/*&POST=/domain/zone/*&DELETE=/domain/zone/*/record/*" },
    { tekst: "Je krijgt drie sleutels: application key, application secret en consumer key. Kopieer ze alle drie." },
  ],
  transip: [
    { tekst: "Maak een account en bestel een OpenStack-project, alleen voor je cloud. Je betaalt per uur wat je gebruikt.", naam: "Public Cloud bij TransIP", url: "https://www.transip.nl/public-cloud/" },
    { tekst: "Kies in het controlepaneel OpenStack, dan Users, en maak een gebruiker voor je cloud." },
    { tekst: "Open het project en kies Grant access. Geef de nieuwe gebruiker daar toegang." },
    { tekst: "Log met die gebruiker in bij Horizon. Kies API Access en dan View Credentials. Daar staan het project-ID en de gebruikersnaam." },
  ],
  leaseweb: [
    { tekst: "Maak een account en bestel Public Cloud. Je betaalt per uur wat je gebruikt.", naam: "Public Cloud bij Leaseweb", url: "https://www.leaseweb.com/en/products-services/cloud/public-cloud" },
    { tekst: "Kies in het klantenportaal Public Cloud en dan Settings. Maak bij Projects een project, alleen voor je cloud.", naam: "Klantenportaal van Leaseweb", url: "https://secure.leaseweb.com" },
    { tekst: "Maak bij Users een gebruiker en voeg hem toe aan dat project." },
    { tekst: "Klik rechtsboven op je naam. Onder je bedrijfsnaam staat je klantnummer." },
  ],
  cyso: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Cyso Cloud", url: "https://my.cyso.cloud" },
    { tekst: "Kies Access, dan Credentials, en maak een nieuwe sleutel in Amsterdam." },
    { tekst: "Kopieer het ID en het geheim. Het geheim zie je maar één keer." },
  ],
  leafcloud: [
    { tekst: "Maak een account en een project, alleen voor je cloud.", naam: "Leafcloud", url: "https://create.leaf.cloud" },
    { tekst: "Kies Identity, Application Credentials, en dan Create Application Credential." },
    { tekst: "Kopieer het ID en het geheim. Het geheim zie je maar één keer." },
  ],
  ionos: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "IONOS Cloud", url: "https://cloud.ionos.com" },
    { tekst: "Maak bij Management, Users & Groups een gebruiker, alleen voor je cloud. Zijn groep mag datacenters maken en IP-blokken reserveren." },
    { tekst: "Log in als die gebruiker. Kies Management, Token Manager, en dan Generate Token. Zet de einddatum in je agenda." },
    { tekst: "Kopieer het token. Je ziet het maar één keer." },
  ],
  syseleven: [
    { tekst: "Vraag een account aan. Dat gaat via hun verkoop.", naam: "SysEleven", url: "https://www.syseleven.de" },
    { tekst: "Maak in het dashboard een project, alleen voor je cloud." },
    { tekst: "Maak bij je organisatie een service account met toegang tot dat project, en daarbij een sleutel." },
    { tekst: "Haal het bestand clouds.yaml op. Daar staan het ID (begint met s11auth) en het geheim in." },
  ],
  infomaniak: [
    { tekst: "Maak een account en bestel Public Cloud. Maak een project, alleen voor je cloud.", naam: "Public Cloud bij Infomaniak", url: "https://www.infomaniak.com/en/hosting/public-cloud" },
    { tekst: "Open in de Manager het project en kies OpenStack access, dan Add a new user access." },
    { tekst: "Kopieer de naam van het project (begint met PCP-), de gebruikersnaam (begint met PCU-) en het wachtwoord." },
  ],
  cloudscale: [
    { tekst: "Maak een account en stort een bedrag.", naam: "cloudscale.ch", url: "https://control.cloudscale.ch" },
    { tekst: "Maak een project, alleen voor je cloud." },
    { tekst: "Kies in dat project API Tokens en maak een token met schrijfrechten. Kopieer het meteen." },
  ],
  safespring: [
    { tekst: "Vraag een account en een project aan, alleen voor je cloud.", naam: "Safespring", url: "https://www.safespring.com/en/price" },
    { tekst: "Maak in het dashboard een sleutel met Create Application Credential.", naam: "Sleutels bij Safespring", url: "https://v2.dashboard.sto1.safedc.net/dashboard/identity/application_credentials/" },
    { tekst: "Kopieer het ID en het geheim. Het geheim zie je maar één keer." },
  ],
  elastx: [
    { tekst: "Vraag een account en een project aan, alleen voor je cloud.", naam: "Elastx", url: "https://elastx.se/en/openstack/pricing" },
    { tekst: "Kies in hun controlepaneel Identity, Application Credentials, en dan Create Application Credential." },
    { tekst: "Kopieer het ID en het geheim. Het geheim zie je maar één keer." },
  ],
  binero: [
    { tekst: "Maak een account en een project, alleen voor je cloud.", naam: "Binero", url: "https://binero.com/en/it-services/cloud-services/public-cloud/price" },
    { tekst: "Kies in het portaal Access and security, dan API users, en tik op de plusknop." },
    { tekst: "Kies een naam en een wachtwoord en geef deze gebruiker toegang tot je project." },
  ],
  stackit: [
    { tekst: "Maak een account en een project, alleen voor je cloud.", naam: "STACKIT Portal", url: "https://portal.stackit.cloud" },
    { tekst: "Zet Object Storage aan en maak bij Credentials een groep met een sleutel." },
    { tekst: "Kopieer de toegangssleutel en de geheime sleutel. De geheime zie je maar één keer." },
  ],
  tcloud: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "T Cloud Public", url: "https://www.t-cloud-public.com/en" },
    { tekst: "Klik in de console op je naam en kies My Credentials, Access Keys, Create Access Key." },
    { tekst: "Bewaar het bestand dat je krijgt. Daar staan de twee sleutels in." },
  ],
  impossible: [
    { tekst: "Maak een account.", naam: "Impossible Cloud", url: "https://www.impossiblecloud.com/en-us" },
    { tekst: "Kies in de console Access Keys en maak een sleutel." },
    { tekst: "Kopieer de toegangssleutel en de geheime sleutel. De geheime zie je maar één keer." },
  ],
  intercolo: [
    { tekst: "Maak een account en bestel Object Storage.", naam: "Object Storage bij Intercolo", url: "https://intercolo.de/object-storage" },
    { tekst: "Maak in het klantenpaneel bij Object Storage een sleutel." },
    { tekst: "Kopieer de toegangssleutel en de geheime sleutel." },
  ],
  storadera: [
    { tekst: "Maak een account.", naam: "Storadera", url: "https://storadera.com" },
    { tekst: "Kies Access keys en maak een sleutel." },
    { tekst: "Kopieer de toegangssleutel en de geheime sleutel." },
  ],
  cubbit: [
    { tekst: "Vraag een account aan. Dat gaat via hun verkoop of een partner.", naam: "Cubbit", url: "https://www.cubbit.io" },
    { tekst: "Maak in de console bij Service accounts een account met een sleutel." },
    { tekst: "Zoek in de Quickstart het adres van je opslag op. Dat heb je bij het koppelen nodig." },
  ],
  outscale: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "OUTSCALE", url: "https://en.outscale.com" },
    { tekst: "Kies in Cockpit Access Keys en maak een sleutel." },
    { tekst: "Kopieer de toegangssleutel en de geheime sleutel." },
  ],
  clevercloud: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Clever Cloud Console", url: "https://console.clever-cloud.com" },
    { tekst: "Kies Create, an add-on, en dan Cellar S3 storage." },
    { tekst: "Op het dashboard van deze add-on staan de twee sleutels." },
  ],
  contabo: [
    { tekst: "Bestel Object Storage in Duitsland (European Union).", naam: "Object Storage bij Contabo", url: "https://contabo.com/en/object-storage" },
    { tekst: "Kies in het Customer Control Panel Account, dan Security & Access." },
    { tekst: "Onder S3 Object Storage Credentials staan de twee sleutels." },
  ],
  digitalocean: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "DigitalOcean", url: "https://cloud.digitalocean.com" },
    { tekst: "Kies API, Tokens, en dan Generate New Token." },
    { tekst: "Kies Full Access. Heeft het token een einddatum, zet die dan in je agenda." },
    { tekst: "Kopieer het token. Je ziet het maar één keer." },
  ],
  vultr: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Vultr", url: "https://my.vultr.com" },
    { tekst: "Kies Account, API, en dan Enable API." },
    { tekst: "Laat bij Access Control alle adressen toe, van IPv4 en IPv6." },
    { tekst: "Kopieer de sleutel." },
  ],
  akamai: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Akamai Cloud Manager", url: "https://cloud.linode.com" },
    { tekst: "Kies bij je profiel API Tokens, en dan Create A Personal Access Token." },
    { tekst: "Kies Read/Write bij Linodes en No Access bij de rest. Zet de einddatum in je agenda." },
    { tekst: "Kopieer het token. Je ziet het maar één keer." },
  ],
  backblaze: [
    { tekst: "Maak een account en kies daarbij de regio EU Central. Die kun je later niet meer wijzigen.", naam: "Backblaze B2", url: "https://www.backblaze.com/cloud-storage/pricing" },
    { tekst: "Kies Application Keys, en dan Add a New Application Key, met Read and Write." },
    { tekst: "Kopieer keyID en applicationKey. De tweede zie je maar één keer." },
  ],
  wasabi: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Wasabi", url: "https://wasabi.com" },
    { tekst: "Kies Access Keys, en dan Create Access Key." },
    { tekst: "Kopieer de toegangssleutel en de geheime sleutel. De geheime zie je maar één keer." },
  ],
  aws: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Amazon Web Services", url: "https://aws.amazon.com/" },
    { tekst: "Maak bij IAM een gebruiker met het beleid AmazonEC2FullAccess. Gebruik nooit de sleutel van je hoofdaccount.", naam: "IAM bij AWS", url: "https://console.aws.amazon.com/iam/" },
    { tekst: "Open die gebruiker, kies Security credentials en dan Create access key." },
    { tekst: "Kopieer de toegangssleutel en de geheime sleutel. De geheime zie je maar één keer." },
  ],
  azure: [
    { tekst: "Maak een account met een abonnement (Subscription).", naam: "Microsoft Azure", url: "https://portal.azure.com" },
    { tekst: "Zoek App registrations en kies New registration. Kopieer de client-ID en de tenant-ID." },
    { tekst: "Kies Certificates & secrets, New client secret, en kopieer de waarde (Value)." },
    { tekst: "Open Subscriptions, je abonnement, Access control (IAM). Geef de app daar de rol Contributor. Kopieer ook het abonnements-ID." },
  ],
  google: [
    { tekst: "Maak een account en een project, alleen voor je cloud, met een betaalmethode.", naam: "Google Cloud", url: "https://console.cloud.google.com" },
    { tekst: "Zet bij APIs & Services de Compute Engine API aan." },
    { tekst: "Maak bij IAM & Admin, Service Accounts een account met de rol Compute Admin." },
    { tekst: "Kies bij dat account Keys, Add key, en dan JSON. Open het bestand en kopieer de hele inhoud." },
  ],
  desec: [
    { tekst: "Maak een gratis account.", naam: "deSEC", url: "https://desec.io" },
    { tekst: "Voeg je domein toe en maak bij Token Management een token." },
  ],
  openprovider: [
    { tekst: "Je domein moet bij Openprovider staan.", naam: "Openprovider", url: "https://www.openprovider.com" },
    { tekst: "Zet bij Account, Contactpersonen, je naam, API de API-toegang aan." },
  ],
};

/** Voor een aanbieder die de eigenaar zelf toevoegde. */
export const STAPPEN_ZELF = {
  wachtwoord: [
    { tekst: "Maak bij de aanbieder een project, alleen voor je cloud. Je cloud mag daar servers maken en weghalen." },
    { tekst: "Maak een gebruiker die alleen in dat project mag. Kopieer de gebruikersnaam en het wachtwoord." },
    { tekst: "Zoek het adres om in te loggen op. Het staat in het RC-bestand (openrc) dat je bij API Access kunt ophalen, achter OS_AUTH_URL." },
  ],
  sleutel: [
    { tekst: "Maak bij de aanbieder een project, alleen voor je cloud. Je cloud mag daar servers maken en weghalen." },
    { tekst: "Kies Identity, Application Credentials, en maak een sleutel. Kopieer het ID en het geheim. Het geheim zie je maar één keer." },
    { tekst: "Zoek het adres om in te loggen op. Het staat in het bestand dat je bij de sleutel kunt ophalen, achter auth_url." },
  ],
};

/**
 * De sterke sleutel waarmee je cloud zelf een opslagplaats maakt (`storage.maken` in de adapter). Eén keer nodig, daarna bewaart je cloud alleen een beperkte
 * sleutel. `bewaren`: zoals het moet als je hem in je kluis in Beheer bewaart. Nagekeken op 29-12-2026: scaleway.com/en/docs/iam/how-to/create-api-keys en upcloud.com/docs/guides/managing-api-tokens.
 */
export const STERKE_SLEUTEL = {
  scaleway: [
    { tekst: "Open IAM bij Scaleway, kies API keys en dan Generate API key.", naam: "API-sleutels bij Scaleway", url: "https://console.scaleway.com/iam/api-keys" },
    { tekst: "Maak de sleutel voor jezelf, niet voor een toepassing. Kies bij Expiration 1 hour: dan stopt hij daarna vanzelf.",
      bewaren: "Maak de sleutel voor jezelf, niet voor een toepassing. Kies bij Expiration hoe lang hij mag werken. Is hij verlopen, dan vul je een nieuwe in." },
    { tekst: "Kopieer allebei de sleutels. De geheime zie je maar één keer." },
  ],
  upcloud: [
    { bewaren: "Kies Account, API tokens, en dan Add new API token. Hij werkt hooguit een jaar. Is hij verlopen, dan vul je een nieuwe in.",
      tekst: "Kies Account, API tokens, en dan Add new API token. Kies een korte geldigheid.", naam: "UpCloud Hub", url: "https://hub.upcloud.com" },
    { tekst: "Laat toegang vanaf alle IP-adressen toe en kopieer het token. Je ziet het maar één keer." },
  ],
};
