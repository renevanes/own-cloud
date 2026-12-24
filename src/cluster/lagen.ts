/**
 * De regels voor waar een bestand staat: hoe langer het niet is gebruikt, hoe goedkoper de plek. Zuivere functies, zonder netwerk of
 * schijf; src/cluster/verdelen.ts voert ze uit.
 *
 *   server    op de schijf van je servers: meteen open. Een groot bestand dat lang niet is geopend gaat eraf, en komt vanzelf terug
 *             zodra iemand het opent (blobs.ts, ensureLocal).
 *   gewoon    de gewone klasse van de object-opslag.
 *   zuinig    een goedkopere klasse die ook meteen leest.
 *   archief   de goedkoopste klasse. Lezen kan pas na uren wachten, dus alleen voor een back-up, en nooit als enige kopie.
 *
 * Hoe snel dat gaat is een trede van het profiel (afweging.ts, `opslag`). De database, miniaturen en kleine bestanden doen niet mee.
 */
import type { StoreConfig } from "./stores.js";

export type Laag = "gewoon" | "zuinig" | "archief";
export interface Tempo {
  /** Zoveel dagen niet gebruikt: van de schijf van de server, en in de werkopslag naar zuinig. */
  dagen: number;
  /** Waar een nieuw bestand in een back-up meteen terechtkomt. Achteraf verplaatsen kan daar niet: de oude versie blijft staan. */
  backup: Laag;
}

/** Per trede van `opslag` in het profiel; null = alles direct bij de hand. */
export const TEMPO: (Tempo | null)[] = [null, { dagen: 365, backup: "gewoon" }, { dagen: 90, backup: "zuinig" }, { dagen: 30, backup: "archief" }];

/** Kleinere bestanden blijven op de server: ze nemen weinig ruimte in, en ophalen zou elke mail traag maken. */
export const SERVER_MIN = 1024 ** 2;
/** Kleinere bestanden blijven in de gewone klasse: aanbieders rekenen in de zuinige vaak minstens 128 KB. */
export const KLASSE_MIN = 128 * 1024;
/** Eén verzoek mag hooguit zo'n groot bestand overzetten (S3 CopyObject). */
const KLASSE_MAX = 5 * 1024 ** 3;

interface Klasse { naam: string; /** Euro per GB per maand, of null als we hem niet zeker weten. */ prijs: number | null; regios?: string[] }
/**
 * De klassen per aanbieder. Wie hier niet staat heeft er één (Hetzner, UpCloud) of geeft de andere nog niet vrij (Exoscale, 24-12-2026).
 * Scaleway nagekeken op 24-12-2026: https://www.scaleway.com/en/pricing/storage/ (excl. btw; uit het archief halen € 0,009 per GB) en
 * https://www.scaleway.com/en/docs/object-storage/concepts/ (Glacier alleen in Parijs en Amsterdam). OVHcloud en AWS rekenen ook voor
 * lezen uit de zuinige klasse.
 */
const KLASSEN: Record<string, Partial<Record<Exclude<Laag, "gewoon">, Klasse>>> = {
  scaleway: { zuinig: { naam: "ONEZONE_IA", prijs: 0.00752 }, archief: { naam: "GLACIER", prijs: 0.00254, regios: ["nl-ams", "fr-par"] } },
  ovh: { zuinig: { naam: "STANDARD_IA", prijs: null } },
  aws: { zuinig: { naam: "STANDARD_IA", prijs: null }, archief: { naam: "GLACIER", prijs: null } },
};

type Plek = Pick<StoreConfig, "name" | "purpose" | "region" | "endpoint">;
/** Bij welke aanbieder een opslag hoort. Het adres telt mee: 'tweede-opslag' zegt zelf niet waar hij staat. */
export function aanbieder(s: Plek): string | null {
  const host = (() => { try { return new URL(s.endpoint ?? "").host; } catch { return ""; } })();
  if (host.endsWith(".scw.cloud") || s.name.startsWith("scaleway-")) return "scaleway";
  if (host.endsWith(".ovh.net") || s.name.startsWith("ovh-")) return "ovh";
  if (host.endsWith(".amazonaws.com") || s.name.startsWith("aws-")) return "aws";
  return null;
}
export function klasse(s: Plek, laag: Laag): Klasse | null {
  if (laag === "gewoon") return null;
  const k = KLASSEN[aanbieder(s) ?? ""]?.[laag];
  return k && (!k.regios || k.regios.includes(s.region ?? "")) ? k : null;
}
/** Wat de lijst van de opslag als klasse noemt, in onze lagen. Een klasse die we niet kennen telt als archief: reken er niet op. */
export function laagVan(naam: string | undefined): Laag {
  if (!naam || naam === "STANDARD") return "gewoon";
  return /^(ONEZONE_IA|STANDARD_IA|INTELLIGENT_TIERING|GLACIER_IR|EXPRESS_ONEZONE|HIGH_PERF|REDUCED_REDUNDANCY)$/.test(naam) ? "zuinig" : "archief";
}

/** Doet dit bestand mee? Alleen wat mensen zelf bewaren; miniaturen, de uitgaande post en uploads die nog lopen niet. */
export const doetMee = (rel: string) => /^(mail\/(raw|attachments)|photos\/originals|files)\//.test(rel);

/**
 * In welke laag een nieuw bestand in een back-up komt. Archief alleen als een andere opslag hetzelfde bestand altijd meteen kan
 * geven: hooguit één back-up staat in het archief, en er is altijd nog een opslag naast.
 */
export function laagBijSchrijven(t: Tempo | null, s: Plek, alle: Plek[], rel: string, grootte: number): Laag {
  if (!t || s.purpose !== "backup" || t.backup === "gewoon" || alle.length < 2 || grootte < KLASSE_MIN || !doetMee(rel)) return "gewoon";
  const eerste = alle.find((x) => x.purpose === "backup" && klasse(x, "archief"));
  if (t.backup === "archief" && eerste?.name === s.name) return "archief";
  return klasse(s, "zuinig") ? "zuinig" : "gewoon";
}

export interface Object_ { key: string; size: number; klasse?: string; at?: number }
/** Wat elke opslag heeft: per opslag, per bestand. */
export type Lijsten = Map<string, Map<string, Object_>>;

/** Hoeveel opslagplaatsen dit bestand hebben, met deze grootte, en hoeveel daarvan het meteen kunnen geven. */
export function kopieen(lijsten: Lijsten, rel: string, grootte: number) {
  let aantal = 0, direct = 0;
  for (const l of lijsten.values()) {
    const o = l.get(rel);
    if (o?.size !== grootte) continue;
    aantal++;
    if (laagVan(o.klasse) !== "archief") direct++;
  }
  return { aantal, direct };
}

/** Mag dit bestand van de schijf van de server? Er moeten twee andere kopieën zijn, en minstens één die meteen leest. */
export function magVanServer(lijsten: Lijsten, rel: string, grootte: number) {
  const k = kopieen(lijsten, rel, grootte);
  return k.aantal >= 2 && k.direct >= 1;
}

/**
 * Welke bestanden in de werkopslag naar een andere klasse moeten. `gebruikt`: wanneer het bestand op de server voor het laatst open was,
 * of null als het daar niet staat. Tempo null: alles wat zuinig stond gaat terug naar gewoon.
 */
export function teVerplaatsen(t: Tempo | null, s: Plek, lijsten: Lijsten, gebruikt: (rel: string) => number | null, nu: number): { rel: string; naar: Laag; grootte: number }[] {
  if (s.purpose !== "replica" || !klasse(s, "zuinig")) return [];
  const uit: { rel: string; naar: Laag; grootte: number }[] = [];
  for (const [rel, o] of lijsten.get(s.name) ?? []) {
    if (!doetMee(rel) || o.size < KLASSE_MIN || o.size > KLASSE_MAX) continue;
    const laag = laagVan(o.klasse);
    if (!t) { if (laag === "zuinig") uit.push({ rel, naar: "gewoon", grootte: o.size }); continue; }
    if (laag !== "gewoon" || !o.at || nu - Math.max(o.at, gebruikt(rel) ?? 0) < t.dagen * 864e5) continue;
    // De zuinige klasse staat bij Scaleway in één gebouw. Daarom alleen als het ook nog ergens anders staat.
    if (kopieen(lijsten, rel, o.size).aantal >= 2) uit.push({ rel, naar: "zuinig", grootte: o.size });
  }
  return uit;
}

/** Wat er per laag staat, en wat de opslag per maand kost en zonder verdeling zou kosten (null: prijs onbekend). */
export function telOp(s: Plek, objecten: Iterable<Object_>, gewonePrijs: number | null) {
  const bytes: Record<Laag, number> = { gewoon: 0, zuinig: 0, archief: 0 };
  for (const o of objecten) bytes[laagVan(o.klasse)] += o.size;
  const prijs = (l: Laag) => (l === "gewoon" ? gewonePrijs : klasse(s, l)?.prijs ?? null);
  const lagen = (Object.keys(bytes) as Laag[]).filter((l) => bytes[l]);
  const bekend = gewonePrijs !== null && lagen.every((l) => prijs(l) !== null), som = lagen.reduce((a, l) => a + bytes[l], 0);
  return { bytes, kosten: bekend ? lagen.reduce((a, l) => a + (bytes[l] / 1e9) * prijs(l)!, 0) : null, zonder: gewonePrijs === null ? null : (som / 1e9) * gewonePrijs };
}
