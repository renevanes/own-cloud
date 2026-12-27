import type { ProviderAdapter, RegionInfo } from "./types.js";
import { openstackServers, type Vorm, type Wolk } from "./openstack.js";

/**
 * TransIP (Nederland, onderdeel van het Belgische team.blue). Public Cloud op OpenStack, per uur betaald, in drie datacenters in Amsterdam.
 * Regio AMS2; de oude regio AMS gaat weg en doet daarom niet mee. Een server hangt rechtstreeks aan net-public, dus zonder router ervoor.
 * Naslag: https://www.transip.eu/knowledgebase/7372-where-are-openstack-api-credentials en
 * https://www.transip.eu/knowledgebase/ams-vs-ams2 (nagekeken 27-12-2026)
 */
const plek = (zone: string): RegionInfo => ({ id: `AMS2@AMS2-${zone}`, label: `Amsterdam ${zone}`, country: "NL", city: "Amsterdam" });

/**
 * Prijs per maand (28 dagen) in euro zonder btw: geheugen in GB → schijf in GB → prijs. Van https://www.transip.nl/public-cloud/prijzen/
 * op 27-12-2026: Standard, Small HD (40 GB) en Medium HD (160 GB). OpenStack geeft zelf geen prijzen door. Het vaste adres komt er los bij.
 */
const PRIJZEN: Record<number, Record<number, number>> = {
  1: { 25: 11.38 }, 2: { 50: 18.97, 40: 22.75 }, 4: { 100: 38.04, 40: 34.12, 160: 45.83 }, 6: { 120: 57.2, 40: 45.83, 160: 57.2 },
  8: { 160: 72.37, 40: 57.2 }, 12: { 240: 98.83, 40: 76.15, 160: 95.1 }, 16: { 320: 125.42, 40: 98.89, 160: 117.84 },
  24: { 480: 235.67, 40: 125.42, 160: 152.3 }, 32: { 640: 330.75, 40: 151.6, 160: 193.64 }, 48: { 960: 499.59, 40: 212.24, 160: 258.42 }, 64: { 1280: 664.97, 40: 275.63, 160: 323.87 },
};
/** 28 dagen op de prijslijst, 730 uur in een gewone maand. */
const maand = (p: number) => Math.round(p * (730 / 672) * 100) / 100;
export const transipPrijs = (v: Pick<Vorm, "ram" | "disk">) => { const p = PRIJZEN[Math.round(v.ram / 1024)]?.[v.disk]; return p === undefined ? null : maand(p); };

const wolk: Wolk = {
  id: "transip", naam: "TransIP",
  adres: () => "https://auth.teamblue.cloud/v3",
  inlog: (f) => ({ username: f.username ?? "", password: f.password ?? "", domein: "transip", project: f.projectId ?? "" }),
  plekken: [plek("EQ3"), plek("EU4"), plek("GS5")],
  netwerken: ["net-public", "net-public-ipv6"],
  prijs: transipPrijs,
  bij: maand(3.47), // het vaste IPv4-adres
};

export const transip: ProviderAdapter = {
  id: "transip",
  name: "TransIP",
  owner: "TransIP B.V., deel van team.blue (Nederland en België)",
  home: "NL",
  signupUrl: "https://www.transip.nl/public-cloud/",
  keyHelp: "TransIP-controlepaneel → OpenStack: maak een project en bij Users een gebruiker, alleen voor je cloud, en geef die bij Grant access toegang tot het project. Log daarmee in bij Horizon: bij API Access → View Credentials staan het project-ID en de gebruikersnaam.",
  fields: [
    { key: "projectId", label: "Project-ID" },
    { key: "username", label: "Gebruikersnaam van OpenStack", help: "Niet je gewone inlognaam van TransIP." },
    { key: "password", label: "Wachtwoord van die gebruiker", secret: true },
  ],
  servers: openstackServers(wolk),
  storage: {
    name: "TransIP Object Store",
    // Het adres begint met het project-ID; de sleutels en het adres staan bij elkaar in het controlepaneel.
    regions: [{ id: "EU", label: "Nederland", country: "NL", endpoint: "" }],
    customEndpoint: true,
    keyHelp: "TransIP-controlepaneel → OpenStack → je project → Manage S3-tokens → Create token. Kies daarna View: daar staan het adres (https://…objectstore.eu), de toegangssleutel en de geheime sleutel.",
    pricePerGbMonth: 0.01,
    priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://www.transip.nl/public-cloud/prijzen/", note: "Verkeer naar buiten kost ook € 0,01 per GB" },
  },
};
