/**
 * Aanbieders waar je cloud alleen opslag kan nemen, voor een extra back-up. Ze spreken allemaal S3, dus er hoort geen eigen code bij: alleen waar de
 * opslag staat, wat hij kost en waar je de sleutel vindt. Een prijs in dollars rekenen we niet om.
 */
import type { ProviderAdapter, StorageCapability } from "./types.js";

const NAGEKEKEN = "2026-12-27";
const plek = (id: string, label: string, country: string, endpoint: string) => ({ id, label, country, endpoint });
const maak = (a: Pick<ProviderAdapter, "id" | "name" | "owner" | "home" | "signupUrl">, storage: StorageCapability): ProviderAdapter => ({ ...a, keyHelp: storage.keyHelp, fields: [], storage });
/** Per 30 dagen of per terabyte naar per GB per maand. */
const perTb = (euro: number) => Math.round((euro / 1000) * 1e5) / 1e5;

export const stackit = maak({ id: "stackit", name: "STACKIT", owner: "Schwarz Digits, van de Schwarz Gruppe (Duitsland)", home: "DE", signupUrl: "https://portal.stackit.cloud" }, {
  name: "STACKIT Object Storage", regions: [plek("eu01", "Duitsland", "DE", "https://object.storage.eu01.onstackit.cloud"), plek("eu02", "Oostenrijk", "AT", "https://object.storage.eu02.onstackit.cloud")],
  keyHelp: "STACKIT Portal → je project → Object Storage → Credentials: maak een groep en een sleutel. Je krijgt een toegangssleutel en een geheime sleutel.",
  pricePerGbMonth: 0.027, priceInfo: { vat: "excl", checked: "2026-12-26", source: "https://stackit.com/en/products/storage/stackit-object-storage", note: "Duitsland; Oostenrijk is iets duurder" },
});
export const tcloud = maak({ id: "tcloud", name: "T Cloud Public (Telekom)", owner: "T-Systems International GmbH, van Deutsche Telekom (Duitsland)", home: "DE", signupUrl: "https://www.t-cloud-public.com/en" }, {
  name: "T Cloud Object Storage", regions: [plek("eu-de", "Duitsland", "DE", "https://obs.eu-de.otc.t-systems.com"), plek("eu-nl", "Nederland", "NL", "https://obs.eu-nl.otc.t-systems.com")],
  keyHelp: "Console van T Cloud Public → je naam → My Credentials → Access Keys → Create Access Key. Je krijgt een bestand met de toegangssleutel (AK) en de geheime sleutel (SK).",
  pricePerGbMonth: null, priceInfo: { vat: "excl", checked: "2026-12-26", source: "https://www.t-cloud-public.com/en/prices/pricing-models/storage", note: "De eerste 5 GB zijn gratis; prijs per GB niet nagekeken" },
});
export const impossible = maak({ id: "impossible", name: "Impossible Cloud", owner: "Impossible Cloud GmbH (Duitsland)", home: "DE", signupUrl: "https://www.impossiblecloud.com/en-us" }, {
  name: "Impossible Cloud Storage",
  regions: [["eu-central-2", "Frankfurt", "DE"], ["eu-west-1", "Amsterdam", "NL"], ["eu-west-3", "Parijs", "FR"], ["eu-north-1", "Kopenhagen", "DK"], ["eu-west-2", "Londen", "GB"]].map(([id, stad, land]) => plek(id, stad, land, `https://${id}.storage.impossibleapi.net`)),
  keyHelp: "Impossible Cloud Console → Access Keys → Create. Je krijgt een toegangssleutel en een geheime sleutel.",
  pricePerGbMonth: perTb(7.99), priceInfo: { vat: "excl", checked: NAGEKEKEN, source: "https://europeanpurpose.com/tool/impossible-cloud", note: "€ 7,99 per terabyte. Verkeer kost bij gewoon gebruik niets extra" },
});
export const intercolo = maak({ id: "intercolo", name: "Intercolo", owner: "intercolo GmbH (Duitsland)", home: "DE", signupUrl: "https://intercolo.de/object-storage" }, {
  name: "Intercolo Object Storage", regions: [plek("de-fra", "Frankfurt", "DE", "https://de-fra.i3storage.com")],
  keyHelp: "Klantenpaneel van Intercolo → Object Storage → Access Keys. Je krijgt een toegangssleutel en een geheime sleutel.",
  pricePerGbMonth: perTb(5.95), priceInfo: { vat: "excl", checked: NAGEKEKEN, source: "https://intercolo.de/object-storage", note: "Op hun site staan verschillende prijzen; dit is de hoogste, € 5,95 per terabyte" },
});
export const storadera = maak({ id: "storadera", name: "Storadera", owner: "Storadera OÜ (Estland)", home: "EE", signupUrl: "https://storadera.com" }, {
  name: "Storadera", regions: [plek("eu-east-1", "Tallinn", "EE", "https://eu-east-1.s3.storadera.com")],
  keyHelp: "Storadera → Access keys → maak een sleutel. Je krijgt een toegangssleutel en een geheime sleutel.",
  pricePerGbMonth: perTb(7.95), priceInfo: { vat: "excl", checked: NAGEKEKEN, source: "https://www.storagenewsletter.com/2025/09/15/storadera-updates-s3-pricing/", note: "€ 7,95 per terabyte sinds augustus 2026" },
});
export const cubbit = maak({ id: "cubbit", name: "Cubbit", owner: "Cubbit S.r.l. (Italië)", home: "IT", signupUrl: "https://www.cubbit.io" }, {
  name: "Cubbit DS3", regions: [plek("eu-west-1", "Italië", "IT", "https://s3.cubbit.eu")], customEndpoint: true,
  keyHelp: "Cubbit Console → Service accounts → maak een account met een sleutel. Het adres van je opslag (gateway) staat in de Quickstart van de console.",
  pricePerGbMonth: null, priceInfo: { vat: "excl", checked: NAGEKEKEN, source: "https://europeanpurpose.com/tool/cubbit", note: "Prijs op aanvraag, via een partner" },
});
export const outscale = maak({ id: "outscale", name: "OUTSCALE", owner: "Outscale SAS, van Dassault Systèmes (Frankrijk)", home: "FR", signupUrl: "https://en.outscale.com" }, {
  name: "OUTSCALE Object Storage", regions: [plek("eu-west-2", "Parijs", "FR", "https://oos.eu-west-2.outscale.com"), plek("cloudgouv-eu-west-1", "Parijs (overheid)", "FR", "https://oos.cloudgouv-eu-west-1.outscale.com")],
  keyHelp: "OUTSCALE Cockpit → Access Keys → Create. Je krijgt een toegangssleutel en een geheime sleutel.",
  pricePerGbMonth: null, priceInfo: { vat: "excl", checked: NAGEKEKEN, source: "https://en.outscale.com/storage/", note: "Prijs per GB niet nagekeken" },
});
export const clevercloud = maak({ id: "clevercloud", name: "Clever Cloud", owner: "Clever Cloud SAS (Frankrijk)", home: "FR", signupUrl: "https://console.clever-cloud.com" }, {
  name: "Clever Cloud Cellar", regions: [plek("default", "Frankrijk", "FR", "https://cellar-c2.services.clever-cloud.com")],
  keyHelp: "Clever Cloud Console → Create → an add-on → Cellar S3 storage. Op het dashboard van de add-on staan de sleutels.",
  pricePerGbMonth: null, priceInfo: { vat: "excl", checked: NAGEKEKEN, source: "https://clever.cloud/product/cellar-object-storage/", note: "Prijs per GB niet nagekeken" },
});
export const contabo = maak({ id: "contabo", name: "Contabo", owner: "Contabo GmbH, van investeerder KKR (Duitsland en Verenigde Staten)", home: "DE", signupUrl: "https://contabo.com/en/object-storage" }, {
  name: "Contabo Object Storage", regions: [plek("eu2", "Duitsland", "DE", "https://eu2.contabostorage.com")],
  keyHelp: "Contabo Customer Control Panel → Account → Security & Access → S3 Object Storage Credentials. Alleen voor wie al klant is.",
  pricePerGbMonth: null, priceStep: { gb: 250, price: 2.49 }, priceInfo: { vat: "excl", checked: NAGEKEKEN, source: "https://contabo.com/en/object-storage", note: "Vanaf € 2,49 voor 250 GB" },
});
export const backblaze = maak({ id: "backblaze", name: "Backblaze B2", owner: "Backblaze, Inc. (Verenigde Staten)", home: "US", signupUrl: "https://www.backblaze.com/cloud-storage/pricing" }, {
  name: "Backblaze B2", regions: [plek("eu-central-003", "Amsterdam", "NL", "https://s3.eu-central-003.backblazeb2.com")],
  keyHelp: "Backblaze → Application Keys → Add a New Application Key, met Read and Write. Kies bij het maken van je account de regio EU Central.",
  pricePerGbMonth: null, priceInfo: { vat: "excl", checked: "2026-12-26", source: "https://www.backblaze.com/cloud-storage/pricing", note: "Vanaf 6,95 dollar per terabyte; niet omgerekend" },
});
export const wasabi = maak({ id: "wasabi", name: "Wasabi", owner: "Wasabi Technologies LLC (Verenigde Staten)", home: "US", signupUrl: "https://wasabi.com" }, {
  name: "Wasabi", regions: [["eu-central-1", "Amsterdam", "NL"], ["eu-central-2", "Frankfurt", "DE"], ["eu-west-2", "Parijs", "FR"], ["eu-south-1", "Milaan", "IT"]].map(([id, stad, land]) => plek(id, stad, land, `https://s3.${id}.wasabisys.com`)),
  keyHelp: "Wasabi Console → Access Keys → Create Access Key. Je krijgt een toegangssleutel en een geheime sleutel.",
  pricePerGbMonth: null, priceInfo: { vat: "excl", checked: NAGEKEKEN, source: "https://docs.wasabi.com/docs/may-2026-wasabi-pricing.md", note: "7,99 dollar per terabyte; niet omgerekend" },
});
