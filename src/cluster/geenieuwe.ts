/**
 * Waar je cloud geen nieuwe server meer neerzet. Wat er al staat blijft werken: dit bestand houdt alleen iets nieuws tegen.
 * Vultr: geen nieuwe server met gegevens, want de schijf heeft daar geen slot. Akamai in Frankfurt (eu-central): geen nieuwe server,
 * zolang de schijf daar geen slot heeft. Dit bestand laadt niets, zodat jobs, catalogus en console het zonder kringetje kunnen gebruiken.
 */
export const VULTR_GEEN_DATA = "Je cloud zet bij Vultr geen nieuwe server met je gegevens. De schijf heeft daar geen slot. Wat er al staat blijft werken. Opslag bij Vultr kan nog wel.";
export const AKAMAI_GEEN_FRANKFURT = "In Frankfurt zet je cloud bij Akamai geen nieuwe server. De schijf heeft daar geen slot. Wat er al staat blijft werken.";

/** Waarom hier geen nieuwe server van deze soort mag, of null als het wel mag. */
export function geenNieuweServer(provider: string, region: string, kind: "data" | "witness" = "data"): string | null {
  if (provider === "akamai" && region === "eu-central") return AKAMAI_GEEN_FRANKFURT;
  if (kind === "data" && provider === "vultr") return VULTR_GEEN_DATA;
  return null;
}
export const magNieuweServer = (provider: string, region: string, kind: "data" | "witness" = "data") => !geenNieuweServer(provider, region, kind);

/** Alleen de plekken waar een nieuwe server van deze soort mag. Geen terugval: liever geen nieuwe server dan hier. */
export const nieuweServers = <P extends { provider: string; region: string }>(l: P[], kind: "data" | "witness") => l.filter((p) => magNieuweServer(p.provider, p.region, kind));

/** Uitleg bij een aanbieder als daar geen nieuwe server met gegevens komt. */
export const geenNieuweData = (provider: string) => (provider === "vultr" ? VULTR_GEEN_DATA : null);
/** Uitleg bij een locatie als daar geen nieuwe server komt. */
export const geenNieuwePlek = (provider: string, region: string) => (provider === "akamai" && region === "eu-central" ? AKAMAI_GEEN_FRANKFURT : null);
