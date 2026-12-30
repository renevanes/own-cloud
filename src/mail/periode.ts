/** Hoe ver terug mail wordt opgehaald: de keuze uit het scherm nakijken en bewaren (rekenregels: web/shared/periode.js). */
type Gelezen = { periode: string; since: number | null; days: number; fout?: undefined } | { fout: "getal" | "datum" | "toekomst" | "ver" };
const { lees, vanDagen } = (await import(new URL("../../web/shared/periode.js", import.meta.url).href)) as { lees(tekst: string, vandaag: string): Gelezen; vanDagen(days: number): string };

const FOUT = {
  getal: "Vul een heel getal in, vanaf 1.",
  datum: "Kies een geldige datum.",
  toekomst: "Deze datum ligt in de toekomst. Kies vandaag of een eerdere dag.",
  ver: "Dat is te ver terug. Kies 'Alles' als je al je mail wilt.",
};

/**
 * `days` en `since` kent elke versie, dus een server die nog niet is bijgewerkt haalt gewoon hetzelfde op. `gekozen` is hoe iemand
 * het zelf koos ("6m"), en telt alleen zolang `since` klopt: een oudere server past `since` aan en laat `gekozen` staan.
 */
export interface Periode { days: number; since: number | null; gekozen?: { periode: string; since: number | null } }
export interface PeriodeVraag { days?: number; periode?: string }

export const periodeVan = (p: Periode): string => (p.gekozen && p.gekozen.since === p.since ? p.gekozen.periode : vanDagen(p.days));

export const vandaagNl = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

export function leesPeriode(tekst: string, vandaag = vandaagNl()) {
  const k = lees(tekst, vandaag);
  if (k.fout) throw Object.assign(new Error(FOUT[k.fout]), { statusCode: 400 });
  return k;
}

/** De nieuwe keuze. Zolang je dezelfde periode houdt, schuift de begindag niet mee. Een oudere app stuurt alleen `days`. */
export function kiesPeriode({ days, periode }: PeriodeVraag, nu: Periode): Periode {
  const zelfde = { days: nu.days, since: nu.since, ...(nu.gekozen ? { gekozen: nu.gekozen } : {}) };
  if (periode === undefined && (days === undefined || days === nu.days)) return zelfde;
  const k = leesPeriode(periode ?? vanDagen(days!));
  return k.periode === periodeVan(nu) ? zelfde : { days: k.days, since: k.since, gekozen: { periode: k.periode, since: k.since } };
}
