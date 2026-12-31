/**
 * Zeven Europese aanbieders die op OpenStack draaien. Alles wat ze delen staat in openstack.ts; hier staat alleen waar ze verschillen.
 * OpenStack geeft geen prijzen door. Staat de prijslijst in euro, dan staat hij hieronder; de lijsten in kronen en frank rekenen we niet om, want
 * de koers beweegt. De eigenaar kan zelf een prijs invullen.
 */
import type { Field, ProviderAdapter, RegionInfo } from "./types.js";
import { openstackServers, OpenStackError, s3Sleutel, type Inlog, type Vorm, type Wolk } from "./openstack.js";

const plek = (id: string, city: string, country: string): RegionInfo => ({ id, label: city, city, country });
const SLEUTEL: Field[] = [{ key: "appId", label: "ID van de sleutel" }, { key: "appSecret", label: "Geheim van de sleutel", secret: true }];
const metSleutel = (f: Record<string, string>): Inlog => ({ appId: f.appId ?? "", appSecret: f.appSecret ?? "" });
const metWachtwoord = (domein: string) => (f: Record<string, string>): Inlog => ({ username: f.username ?? "", password: f.password ?? "", domein, project: f.project ?? "" });
const uitLijst = (l: Record<string, number>) => (v: Pick<Vorm, "name">) => l[v.name.toLowerCase()] ?? null;

/** https://cyso.com/pricing op 27-12-2026, per maand zonder btw. */
const CYSO: Record<string, number> = {
  "s5.small": 17.5, "s5.medium": 37.5, "s5.large": 75, "s5.xlarge": 150, "s5.2xlarge": 300, "s5.4xlarge": 600, "c5.small": 22, "c5.medium": 43.75, "c5.large": 87.5, "c5.xlarge": 175, "c5.2xlarge": 350, "c5.4xlarge": 700,
  "m5.small": 26.75, "m5.medium": 53.5, "m5.large": 126.25, "m5.xlarge": 212.5, "m5.2xlarge": 425, "m5.4xlarge": 850,
};
/** Het adres hoort bij je account (OpenRC-bestand). Alleen adressen van Cyso zelf: je sleutel gaat er heen. */
function cysoAdres(f: Record<string, string>) {
  const adres = f.authUrl?.trim() || "https://core.fuga.cloud:5000/v3";
  let host = ""; try { host = new URL(adres).hostname; } catch { /* geen adres */ }
  if (!/(^|\.)(fuga\.cloud|cyso\.cloud)$/.test(host)) throw new OpenStackError("Cyso Cloud: dit adres is niet van Cyso. Neem het over uit het OpenRC-bestand.", 400);
  return adres;
}
export const cyso: ProviderAdapter = {
  id: "cyso", name: "Cyso Cloud", owner: "Cyso Group B.V. (Nederland)", home: "NL", signupUrl: "https://my.cyso.cloud",
  keyHelp: "my.cyso.cloud → Access → Credentials → maak een nieuwe sleutel in Amsterdam en kopieer het ID en het geheim. Het adres om in te loggen staat in het OpenRC-bestand ernaast, achter OS_AUTH_URL.",
  fields: [...SLEUTEL, { key: "authUrl", label: "Adres om in te loggen", optional: true, placeholder: "Bijvoorbeeld https://core.fuga.cloud:5000/v3", help: "Laat leeg. Vul alleen iets in als er in je OpenRC-bestand een ander adres staat." }],
  servers: openstackServers({ id: "cyso", naam: "Cyso Cloud", adres: cysoAdres, inlog: metSleutel, plekken: [plek("ams2", "Amsterdam", "NL")], prijs: uitLijst(CYSO), bij: 1.99 }),
  storage: {
    name: "Cyso Object Storage", regions: [{ id: "ams2", label: "Amsterdam", country: "NL", endpoint: "https://core.fuga.cloud:8080" }], customEndpoint: true,
    keyHelp: "my.cyso.cloud → Access → Credentials → EC2/S3 credentials. Het adres staat bij Access → API Endpoints, achter object-store.",
    pricePerGbMonth: 0.055, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://cyso.com/pricing", note: "Verkeer naar buiten kost ook € 0,055 per GB" },
  },
};

export const leafcloud: ProviderAdapter = {
  id: "leafcloud", name: "Leafcloud", owner: "Leafcloud B.V. (Nederland)", home: "NL", signupUrl: "https://create.leaf.cloud",
  keyHelp: "create.leaf.cloud → Identity → Application Credentials → Create Application Credential. Kopieer het ID en het geheim.",
  fields: SLEUTEL,
  servers: openstackServers({ id: "leafcloud", naam: "Leafcloud", adres: () => "https://create.leaf.cloud:5000/v3", inlog: metSleutel, plekken: [plek("europe-nl", "Amsterdam", "NL")], netwerken: ["external"] }),
  storage: {
    name: "Leafcloud Object Storage", regions: [{ id: "europe-nl-ams1", label: "Amsterdam", country: "NL", endpoint: "https://leafcloud.store" }],
    keyHelp: "Vraag de helpdesk van Leafcloud om sleutels voor de opslag van je project (EC2 credentials). Je krijgt een toegangssleutel en een geheime sleutel.",
    pricePerGbMonth: 0.02, priceInfo: { vat: "excl", checked: "2026-12-26", source: "https://leaf.cloud/faq" },
  },
};

/** Prijslijst van secunet van 1 juli 2026: per maand, met 50 GB schijf erbij. */
const SYSELEVEN: Record<string, number> = {
  "scs-1v-2-50n": 33.58, "scs-2v-4-50n": 67.16, "scs-1v-4-50n": 36.21, "scs-2v-8-50n": 72.42, "scs-4v-8-50n": 134.32, "scs-4v-16-50n": 144.83, "scs-1v-8-50n": 43.8, "scs-2v-16-50n": 87.6, "scs-8v-16-50n": 268.64, "scs-8v-32-50n": 289.66,
};
export const syseleven: ProviderAdapter = {
  id: "syseleven", name: "SysEleven (secunet)", owner: "SysEleven GmbH, deel van secunet (Duitsland)", home: "DE", signupUrl: "https://www.syseleven.de",
  keyHelp: "Dashboard van SysEleven → je organisatie → Service accounts: maak een account met toegang tot je project en een sleutel. In het bestand clouds.yaml staan het ID (s11auth:…) en het geheim.",
  fields: SLEUTEL,
  servers: openstackServers({ id: "syseleven", naam: "SysEleven", adres: () => "https://keystone.cloud.syseleven.net:5000/v3", inlog: metSleutel, plekken: [plek("ham1", "Hamburg", "DE"), plek("dus2", "Düsseldorf", "DE")], prijs: uitLijst(SYSELEVEN), bij: 2.92 }),
  storage: {
    name: "SysEleven Object Storage", regions: [{ id: "dus2", label: "Düsseldorf", country: "DE", endpoint: "https://objectstorage.dus2.cloud.syseleven.net" }],
    keyHelp: "Dashboard van SysEleven → je project → S3-sleutels. Je krijgt een toegangssleutel en een geheime sleutel.",
    pricePerGbMonth: 0.0248, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://documentation.syseleven.de/en/discover/apis-and-regions/openstack/", note: "Uit de prijslijst van secunet van 1 juli 2026" },
  },
};

const INFOMANIAK: Wolk = { id: "infomaniak", naam: "Infomaniak", adres: () => "https://api.pub1.infomaniak.cloud/identity/v3", inlog: metWachtwoord("Default"), plekken: [plek("dc3-a", "Genève", "CH"), plek("dc4-a", "Genève 2", "CH")], netwerken: ["ext-net1"] };
export const infomaniak: ProviderAdapter = {
  id: "infomaniak", name: "Infomaniak", owner: "Infomaniak Network SA (Zwitserland)", home: "CH", signupUrl: "https://www.infomaniak.com/en/hosting/public-cloud",
  keyHelp: "Infomaniak Manager → Public Cloud → je project → OpenStack access → Add a new user access. De naam van het project begint met PCP-, die van de gebruiker met PCU-.",
  fields: [{ key: "project", label: "Naam van het project", placeholder: "Bijvoorbeeld PCP-ABC1234" }, { key: "username", label: "Gebruikersnaam", placeholder: "Bijvoorbeeld PCU-ABC1234" }, { key: "password", label: "Wachtwoord van die gebruiker", secret: true }],
  servers: { ...openstackServers(INFOMANIAK), accountUitleg: "Infomaniak kan bedragen laten lezen met de rol reader. Je cloud rekent het nu zelf uit." },
  storage: {
    name: "Infomaniak Object Storage", regions: [{ id: "dc3-a", label: "Genève", country: "CH", endpoint: "https://s3.pub1.infomaniak.cloud" }, { id: "dc4-a", label: "Genève 2", country: "CH", endpoint: "https://s3.pub2.infomaniak.cloud" }],
    maakSleutel: s3Sleutel(INFOMANIAK),
    keyHelp: "Vul bij Aanbieders eerst de sleutel voor servers van Infomaniak in. Daarna maakt je cloud de sleutels voor de opslag zelf.",
    pricePerGbMonth: null, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://www.infomaniak.com/en/hosting/public-cloud/prices", note: "De prijslijst is in Zwitserse frank; niet omgerekend" },
  },
};

const BINERO: Wolk = { id: "binero", naam: "Binero", adres: () => "https://auth.binero.cloud:5000/v3", inlog: metWachtwoord("default"), plekken: [plek("europe-se-1", "Stockholm", "SE")] };
export const binero: ProviderAdapter = {
  id: "binero", name: "Binero", owner: "Binero Group AB (Zweden)", home: "SE", signupUrl: "https://binero.com/en/it-services/cloud-services/public-cloud/price",
  keyHelp: "Cloud management portal van Binero → Access and security → API users → de plusknop. Kies een naam en een wachtwoord en geef de gebruiker toegang tot je project.",
  fields: [{ key: "project", label: "Naam of ID van het project" }, { key: "username", label: "Gebruikersnaam van de API-gebruiker" }, { key: "password", label: "Wachtwoord van die gebruiker", secret: true }],
  servers: openstackServers(BINERO),
  storage: {
    name: "Binero Object Storage", regions: [{ id: "europe-se-1", label: "Stockholm", country: "SE", endpoint: "https://object-eu-se-1a.binero.cloud" }],
    maakSleutel: s3Sleutel(BINERO),
    keyHelp: "Vul bij Aanbieders eerst de sleutel voor servers van Binero in. Daarna maakt je cloud de sleutels voor de opslag zelf.",
    pricePerGbMonth: null, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://binero.com/en/it-services/cloud-services/public-cloud/price", note: "De prijslijst is in Zweedse kronen; niet omgerekend" },
  },
};

export const elastx: ProviderAdapter = {
  id: "elastx", name: "Elastx", owner: "Elastx AB (Zweden)", home: "SE", signupUrl: "https://elastx.se/en/openstack/pricing",
  keyHelp: "ops.elastx.cloud → Identity → Application Credentials → Create Application Credential. Kopieer het ID en het geheim.",
  fields: SLEUTEL,
  servers: { ...openstackServers({ id: "elastx", naam: "Elastx", adres: () => "https://ops.elastx.cloud:5000/v3", inlog: metSleutel, plekken: [plek("se-sto", "Stockholm", "SE")], zwevend: true }), accountUitleg: "Elastx geeft bedragen door, ongeveer vier uur later. Je cloud rekent het nu zelf uit." },
};

/** Prijslijst in euro van 18 september 2026, per maand zonder btw. Bij b2 zit geen schijf; daar is 25 GB snelle schijf bij opgeteld. */
const SAFESPRING: Record<string, number> = {
  "l2.c2r4.100": 42.58, "l2.c2r4.500": 78.06, "l2.c2r4.1000": 122.41, "l2.c4r8.100": 76.28, "l2.c4r8.500": 111.76, "l2.c4r8.1000": 156.11, "l2.c8r16.100": 143.69, "l2.c8r16.500": 179.17, "l2.c8r16.1000": 223.52, "l2.c16r32.100": 278.52, "l2.c16r32.500": 314, "l2.c16r32.1000": 358.35, "l2.c16r64.500": 470.11, "l2.c32r64.1000": 628,
  ...Object.fromEntries(Object.entries({ "b2.c1r2": 16.85, "b2.c1r4": 26.61, "b2.c2r4": 33.71, "b2.c2r8": 53.22, "b2.c4r8": 67.41, "b2.c4r16": 106.44, "b2.c8r16": 134.82, "b2.c8r32": 212.88, "b2.c16r32": 269.65, "b2.c16r64": 425.76 }).map(([n, p]) => [n, Math.round((p + 25 * 0.3193) * 100) / 100])),
};
export const safespring: ProviderAdapter = {
  id: "safespring", name: "Safespring", owner: "Safespring AB (Zweden)", home: "SE", signupUrl: "https://www.safespring.com/en/price",
  keyHelp: "Dashboard van Safespring → Identity → Application Credentials → Create Application Credential. Kopieer het ID en het geheim.",
  fields: SLEUTEL,
  servers: openstackServers({ id: "safespring", naam: "Safespring", adres: () => "https://v2.dashboard.sto1.safedc.net:5000/v3", inlog: metSleutel, plekken: [plek("sto1", "Stockholm", "SE")], netwerken: ["public"], prijs: uitLijst(SAFESPRING), bij: 2.22 }),
  storage: {
    name: "Safespring S3", regions: [{ id: "sto1", label: "Stockholm", country: "SE", endpoint: "https://s3.sto1.safedc.net" }, { id: "osl2", label: "Oslo", country: "NO", endpoint: "https://s3.osl2.safedc.net" }],
    keyHelp: "Vraag bij Safespring opslag aan. Je krijgt een toegangssleutel en een geheime sleutel.",
    pricePerGbMonth: 0.04435, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://www.safespring.com/pricelist/EUR/safespring-price-list-eur.pdf", note: "Verkeer kost niets extra" },
  },
};
