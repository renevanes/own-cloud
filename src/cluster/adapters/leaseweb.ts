import type { ProviderAdapter } from "./types.js";
import { openstackServers, type Vorm, type Wolk } from "./openstack.js";

/**
 * Leaseweb (Nederland). De nieuwe Public Cloud op OpenStack, per uur betaald, met twee zones in Amsterdam; elke zone is een eigen regio.
 * De oude Public Cloud (api.leaseweb.com, ook in andere landen) werkt anders en doet niet mee.
 * Een server krijgt hier alleen een eigen netwerk met een los adres ervoor, en start van een losse schijf.
 * Naslag: https://kb.leaseweb.com/kb/public-cloud-new/how-to-connect-to-openstack-using-cli-new/ (nagekeken 27-12-2026)
 */

/**
 * Prijs per maand (730 uur) in euro zonder btw, zonder schijf en adres. Leaseweb geeft ze niet door via OpenStack; deze drie staan in
 * https://c9group.dev/en/articles/leaseweb-european-cloud-review (oktober 2026). Van de andere weten we het niet; de eigenaar kan ze zelf invullen.
 */
const PRIJZEN: Record<string, number> = { "lsw.c6a.large": 33.73, "lsw.m6a.xlarge": 80.08, "lsw.m7a.xlarge": 108.99 };
export const leasewebPrijs = (v: Pick<Vorm, "name">) => PRIJZEN[v.name.toLowerCase()] ?? null;

const wolk: Wolk = {
  id: "leaseweb", naam: "Leaseweb",
  adres: () => "https://identity.leasewebcloud.com/v3",
  inlog: (f) => ({ username: f.username ?? "", password: f.password ?? "", domein: f.customerId ?? "", project: f.projectName ?? "" }),
  plekken: [
    { id: "eu-west-3-az1", label: "Amsterdam 1", country: "NL", city: "Amsterdam" },
    { id: "eu-west-3-az2", label: "Amsterdam 2", country: "NL", city: "Amsterdam" },
  ],
  zwevend: true,
  prijs: leasewebPrijs,
  bij: 3 + 25 * 0.078, // het losse adres en de eerste 25 GB schijf
};

export const leaseweb: ProviderAdapter = {
  id: "leaseweb",
  name: "Leaseweb",
  owner: "Leaseweb Netherlands B.V. (Nederland)",
  home: "NL",
  signupUrl: "https://www.leaseweb.com/en/products-services/cloud/public-cloud",
  keyHelp: "Leaseweb Customer Portal → Public Cloud → Settings: maak bij Projects een project en bij Users een gebruiker, alleen voor je cloud, en voeg die gebruiker toe aan het project. Je klantnummer staat onder je bedrijfsnaam als je rechtsboven op je naam klikt.",
  fields: [
    { key: "customerId", label: "Klantnummer" },
    { key: "projectName", label: "Naam van het project" },
    { key: "username", label: "Gebruikersnaam", help: "Van de gebruiker die je bij Public Cloud maakte." },
    { key: "password", label: "Wachtwoord van die gebruiker", secret: true },
  ],
  servers: openstackServers(wolk, { kies: true, prijsGb: 0.078 }),
  storage: {
    name: "Leaseweb Object Storage",
    regions: [
      { id: "nl-01", label: "Nederland", country: "NL", endpoint: "https://nl.object-storage.io" },
      { id: "de-01", label: "Duitsland", country: "DE", endpoint: "https://de.object-storage.io" },
    ],
    keyHelp: "Leaseweb Customer Portal → Object Storage → Manage → Access Keys → nieuwe sleutel. Je krijgt een toegangssleutel en een geheime sleutel.",
    pricePerGbMonth: 0.01733,
    priceInfo: { vat: "excl", checked: "2026-10-16", source: "https://c9group.dev/en/articles/leaseweb-european-cloud-review", note: "Uit een overzicht van een ander, niet van de prijslijst van Leaseweb zelf" },
  },
};
