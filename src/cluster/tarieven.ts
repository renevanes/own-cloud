/**
 * Wat een aanbieder rekent naast de server en de opslag zelf: verkeer naar buiten, een losse schijf, een kopie van een schijf en een los adres.
 * Alles in euro zonder btw. Binnenkomend verkeer rekent geen van deze aanbieders.
 *
 * Wat hier niet staat weten we niet, en dan zegt het scherm Kosten dat ook. Een prijs in dollars rekenen we niet om. Waar de aanbieder zelf een
 * prijslijst doorgeeft (Hetzner verkeer, Scaleway opslag) gaat die voor (prijzen.ts).
 */
import { inEuro } from "./klassen.js";

export interface Verkeer {
  /** Euro per GB boven wat gratis is. 0 = verkeer kost niets extra. null = er is een prijs, maar niet in euro. */
  gb: number | null;
  /** Zoveel GB per maand is gratis. */
  vrij?: number;
  /** Waarvoor `vrij` geldt: voor elke server apart, voor alle opslag samen, of voor servers en opslag samen. */
  per?: "server" | "opslag" | "account";
  /** Tussen een server en opslag op dezelfde plek kost het niets. */
  zelfdePlek?: true;
  /** Verkeer boven een ruim deel kost niets, maar kan je server langzamer maken. */
  langzamer?: true;
  bron: string;
  op: string;
}
const OP = "2026-12-29", GIB = 1.073741824;
const IONOS: Verkeer = { gb: 0.03, vrij: 2000, per: "account", bron: "https://docs.ionos.com/support/general-information/price-list/ionos-cloud-gmbh-de.md", op: OP };
const AZURE: Verkeer = { gb: null, vrij: 100, per: "account", bron: "https://azure.microsoft.com/en-gb/pricing/details/bandwidth/", op: OP };
const OVH_SERVER = "https://blog.ovhcloud.com/en/posts/public-cloud-pricing-model-update-2026/";

const SERVERS: Record<string, Verkeer> = {
  scaleway: { gb: 0, bron: "https://www.scaleway.com/en/pricing/virtual-instances", op: OP },
  upcloud: { gb: 0, langzamer: true, bron: "https://upcloud.com/fair-transfer-policy", op: OP },
  hetzner: { gb: 0.001, vrij: 20_000, per: "server", bron: "https://www.hetzner.com/cloud/cost-optimized", op: OP },
  ovh: { gb: 0, bron: OVH_SERVER, op: OP },
  // 1,42 GiB per uur per server is gratis.
  exoscale: { gb: 0.02 / GIB, vrij: Math.floor(1.42 * GIB * 730), per: "server", bron: "https://exoscale.com/pricing", op: OP },
  ionos: IONOS,
  azure: AZURE,
};
const OPSLAG: Record<string, Verkeer> = {
  scaleway: { gb: 0.01, vrij: 75, per: "opslag", zelfdePlek: true, bron: "https://scaleway.com/en/pricing/storage", op: OP },
  upcloud: { gb: 0, bron: "https://upcloud.com/docs/products/managed-object-storage/billing/", op: OP },
  hetzner: { gb: 0.001, vrij: 1000, per: "opslag", zelfdePlek: true, bron: "https://hetzner.com/storage/object-storage", op: OP },
  ovh: { gb: 0, bron: "https://egresscost.com/ovhcloud", op: OP },
  exoscale: { gb: 0.02 / GIB, bron: "https://exoscale.com/pricing", op: OP },
  ionos: IONOS,
  azure: AZURE,
  transip: { gb: 0.01, bron: "https://www.transip.nl/public-cloud/prijzen/", op: "2026-12-27" },
  cyso: { gb: 0.055, bron: "https://cyso.com/pricing", op: "2026-12-27" },
  safespring: { gb: 0, bron: "https://www.safespring.com/pricelist/EUR/safespring-price-list-eur.pdf", op: "2026-12-27" },
  impossible: { gb: 0, bron: "https://europeanpurpose.com/tool/impossible-cloud", op: "2026-12-27" },
  contabo: { gb: 0, bron: "https://contabo.com/en/object-storage", op: OP },
};
export const vastVerkeer = (soort: "servers" | "opslag", id: string): Verkeer | undefined => (soort === "servers" ? SERVERS : OPSLAG)[id];

/**
 * Block Storage bij Scaleway (5K), per GB per uur: € 0,00013, en vanaf 1 januari 2027 € 0,000143.
 * https://www.scaleway.com/en/blog/navigating-the-hardware-supercycle-and-impact-on-scaleway-pricing/ (gelezen op 29-12-2026)
 */
export const scalewaySchijf = (nu = Date.now()) => (nu < Date.UTC(2026, 11, 31, 23) ? 0.00013 : 0.000143) * 730;
/** Een vast IPv4-adres bij Scaleway: € 0,005 per uur sinds 1 juni 2026 (scaleway.com/en/blog/a-transparent-update-on-scaleway-pricing). */
export const SCALEWAY_ADRES = 0.005 * 730;

/** Uit het archief halen, per GB: dat rekent alleen wie een archief heeft. */
export const vastOphalen = (id: string): number | null => inEuro(id, "archief")?.ophalen ?? null;

/** Losse onderdelen per maand: een schijf en een kopie per GB, een adres per stuk. `type` is hoe de aanbieder de schijf noemt. */
const LOS: Record<string, { schijf?: (type: string) => number | undefined; kopie?: number; adres?: number }> = {
  scaleway: { schijf: () => scalewaySchijf(), kopie: 0.000049 * 730, adres: SCALEWAY_ADRES },
  hetzner: { kopie: 0.0143, adres: 0.5 },
  upcloud: { schijf: (t) => (/archive|hdd/i.test(t) ? 0.1 : /standard/i.test(t) ? 0.115 : /maxiops/i.test(t) ? 0.22 : undefined), kopie: 0.056, adres: 3.47 },
  exoscale: { kopie: (0.00014 * 730) / GIB },
  ionos: { schijf: (t) => (/premium|performance/i.test(t) ? 0.15 : undefined), kopie: 0.04 * (730 / 720), adres: 5 * (730 / 720) },
  ovh: { adres: 0.0027 * 730 },
};
export function losPrijs(aanbieder: string, soort: string, gb: number | null, type = ""): number | null {
  const l = LOS[aanbieder];
  if (soort === "adres") return l?.adres ?? null;
  const per = soort === "schijf" ? l?.schijf?.(type) : soort === "kopie" ? l?.kopie : undefined;
  return per === undefined || gb === null ? null : per * gb;
}
