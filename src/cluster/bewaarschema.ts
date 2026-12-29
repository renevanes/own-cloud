/**
 * Bewaarschema's: welke volledige back-ups blijven, en in welke soort opslag ze staan. Alleen rekenwerk, zonder netwerk of database: je cloud (uitdunnen.ts), de
 * console en het scherm Back-ups gebruiken hetzelfde.
 *
 *   alles      zoveel dagen blijft elke back-up, met alle wijzigingen ertussen. Zo lang kun je naar elk moment terug. 0 = altijd.
 *   dag … jaar van daarvoor (en ook van nu) blijft van zoveel dagen, weken, maanden, kwartalen en jaren één volledige back-up. 0 = niet, -1 = altijd.
 *   kort, lang de soort opslag voor de back-ups van de eerste `alles` dagen, en voor wat ouder is. Kort moet meteen te lezen zijn.
 *
 *  - Per dag, week, maand, kwartaal of jaar telt de eerste back-up van die tijd. Welke dat is verandert daarna niet meer, dus elke dag opnieuw rekenen geeft hetzelfde.
 *    De eerste van het jaar is ook die van het kwartaal en van de maand: grootvader, vader en zoon delen hem.
 *  - Er wordt geteld vanaf de nieuwste back-up. Staat je cloud een jaar uit, dan gaat er dus niets weg.
 *  - De laatste back-up van vóór de eerste `alles` dagen blijft ook: zonder die kun je niet terug naar de eerste dagen erna.
 */
import type { SnapshotRef } from "./backup.js";
import { klasse, laagVan, type Laag } from "./lagen.js";
import type { StoreConfig } from "./stores.js";

export const DAG = 864e5, UUR = 3600e3;
export const TREDEN = ["dag", "week", "maand", "kwartaal", "jaar"] as const;
export type Trede = (typeof TREDEN)[number];
export type Schema = Record<Trede, number> & { alles: number; kort: Laag; lang: Laag };

/** Waaruit je kiest als je zelf een schema samenstelt. */
export const KEUZES: Record<"alles" | Trede, readonly number[]> = {
  alles: [7, 14, 30, 92, 183, 365, 730, 1826, 0], dag: [0, 7, 14, 30, 60, 90], week: [0, 4, 8, 13, 26, 52], maand: [0, 3, 6, 12, 24, 36, 60, 84, -1], kwartaal: [0, 4, 8, 12, 20, 28, 40, -1], jaar: [0, 1, 2, 3, 5, 8, 11, 16, -1],
};
export const KORT = ["gewoon", "zuinig"] as const, LANG = ["gewoon", "zuinig", "archief"] as const;

const schema = (alles: number, o: Partial<Schema> = {}): Schema => ({ alles, dag: 0, week: 0, maand: 0, kwartaal: 0, jaar: 0, kort: "gewoon", lang: "gewoon", ...o });
/** De standaardprofielen. Hun naam en uitleg staan in web/features/backupschema.js. Van zeven jaar administratie telt het lopende jaar ook mee, vandaar acht. */
export const PROFIELEN = [
  { id: "alles", schema: schema(0) },
  { id: "generaties", schema: schema(7, { dag: 7, week: 4, maand: 12 }) },
  { id: "jaar", schema: schema(30, { maand: 12, kwartaal: 4, jaar: 1 }) },
  { id: "maanden", schema: schema(92, { maand: -1 }) },
  { id: "administratie", schema: schema(30, { maand: 12, jaar: 8, lang: "archief" }) },
  { id: "zuinig", schema: schema(14, { week: 4, maand: 3, kort: "zuinig", lang: "zuinig" }) },
] as const satisfies readonly { id: string; schema: Schema }[];
export const ALLES = PROFIELEN[0].schema;

const aantallen = (a: Schema, b: Schema) => a.alles === b.alles && (!a.alles || TREDEN.every((t) => a[t] === b[t]));
export const zelfde = (a: Schema, b: Schema) => aantallen(a, b) && a.kort === b.kort && a.lang === b.lang;
/** Welk profiel dit is; de soort opslag mag anders zijn, dat is een eigen keuze ernaast. */
export const profielVan = (s: Schema): string => PROFIELEN.find((p) => aantallen(p.schema, s))?.id ?? "eigen";

/** Alleen wat te kiezen is. Iets onbekends (een nieuwere versie, een kapotte instelling) wordt niets, en dan blijft alles staan. */
export function leesSchema(x: unknown): Schema | null {
  const s = x as Schema | null;
  if (!s || typeof s !== "object" || !KEUZES.alles.includes(s.alles) || TREDEN.some((t) => !KEUZES[t].includes(s[t])) || !KORT.includes(s.kort as never) || !LANG.includes(s.lang)) return null;
  return { alles: s.alles, dag: s.dag, week: s.week, maand: s.maand, kwartaal: s.kwartaal, jaar: s.jaar, kort: s.kort, lang: s.lang };
}

// ───────── Wat er staat ─────────

export type Waar = "nieuw" | "lang" | "los";
export const MAP: Record<Waar, string> = { nieuw: "db/snapshots/", lang: "db/lang/", los: "db/los/" };
/** Zo heet een volledige back-up in elke map: waar hij tot ging, en van wanneer hij is. */
export const naamVan = (key: string) => key.slice(key.lastIndexOf("/") + 1, -5);
const waarVan = (key: string): Waar => (key.startsWith(MAP.lang) ? "lang" : key.startsWith(MAP.los) ? "los" : "nieuw");
export interface Stuk extends SnapshotRef { naam: string; waar: Waar; laag: Laag }
export const stuk = (s: SnapshotRef): Stuk => ({ ...s, naam: naamVan(s.key), waar: waarVan(s.key), laag: laagVan(s.klasse) });

/** Wat er aan losse wijzigingen staat, met per volledige back-up hoeveel ervan ervóór ligt. */
export interface Wijzigingen { at: number; gat: boolean; aantal: number; bytes: number; tot: Map<number, { aantal: number; bytes: number; term: number }> }
export function telWijzigingen(segments: { end: number; termMax: number; size: number }[], seqs: number[], gat: boolean, at = Date.now()): Wijzigingen {
  const opEind = [...segments].sort((a, b) => a.end - b.end), tot: Wijzigingen["tot"] = new Map(); let i = 0, bytes = 0, term = 0;
  for (const seq of [...new Set(seqs)].sort((a, b) => a - b)) {
    while (i < opEind.length && opEind[i].end <= seq) { bytes += opEind[i].size; term = Math.max(term, opEind[i++].termMax); }
    tot.set(seq, { aantal: i, bytes, term });
  }
  return { at, gat, aantal: segments.length, bytes: opEind.reduce((n, s) => n + s.size, 0), tot };
}

// ───────── Wat er blijft ─────────

/** De maandag van deze week, in dagen: een week begint op maandag. */
const maandag = (ts: number) => { const d = Math.floor(ts / DAG); return d - ((d + 3) % 7); };
const PERIODE: Record<Trede, (ts: number) => string | number> = {
  dag: (ts) => Math.floor(ts / DAG), week: maandag, maand: (ts) => new Date(ts).toISOString().slice(0, 7),
  kwartaal: (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${Math.floor(d.getUTCMonth() / 3)}`; }, jaar: (ts) => new Date(ts).getUTCFullYear(),
};
/** recent = uit de eerste `alles` dagen; begin = de laatste van daarvoor. */
export type Reden = "recent" | "begin" | Trede;
export interface Keuze {
  /** Naam van de back-up en waarom hij blijft. */ houd: Map<string, Reden[]>;
  weg: Stuk[]; /** Deze horen in een andere soort opslag, en hebben daar nog geen kopie. */ naarLang: Stuk[];
  /** Losse wijzigingen tot hier mogen weg; 0 = geen enkele. */ tot: number; grens: number;
}

/** Volledige back-ups waar je op terug kunt, de oudste eerst. Wat een afgezette leider maakte valt af, net als bij het terughalen (backup.ts). */
function bruikbaar(stukken: Stuk[], w: Wijzigingen | null): Stuk[] {
  let term = 0;
  // Staat dezelfde er twee keer, dan telt die in de gewone map: als laatste in de lijst wint hij.
  return [...new Map([...stukken].sort((a, b) => Number(a.waar === "nieuw") - Number(b.waar === "nieuw")).map((s) => [s.naam, s])).values()]
    .sort((a, b) => a.seq - b.seq || a.ts - b.ts).filter((s) => { term = Math.max(term, w?.tot.get(s.seq)?.term ?? 0); if (s.term < term) return false; term = s.term; return true; });
}

/** Wat er volgens dit schema blijft en weg kan. Losse back-ups doen niet mee: die hebben hun eigen einddatum. `ruil`: deze opslag heeft de gekozen soort voor oudere back-ups. */
export function kies(alle: Stuk[], w: Wijzigingen | null, s: Schema, { nu = Date.now(), ruil = false } = {}): Keuze {
  const stukken = alle.filter((x) => x.waar !== "los"), goed = bruikbaar(stukken, w), nieuwste = goed.filter((x) => x.waar === "nieuw").at(-1), houd: Keuze["houd"] = new Map();
  const niets = (): Keuze => { for (const x of stukken) houd.set(x.naam, houd.get(x.naam) ?? ["recent"]); return { houd, weg: [], naarLang: [], tot: 0, grens: -Infinity }; };
  if (!nieuwste || !s.alles || w?.gat) return niets();
  const zet = (x: Stuk, r: Reden) => houd.set(x.naam, [...(houd.get(x.naam) ?? []), r]);
  const grens = Math.min(nu, nieuwste.ts) - s.alles * DAG, begin = goed.filter((x) => x.ts < grens && x.waar === "nieuw" && x.laag !== "archief").at(-1);
  for (const x of stukken) if (x.ts >= grens && !houd.has(x.naam)) zet(x, "recent");
  if (begin) zet(begin, "begin"); else if (goed.some((x) => x.ts < grens && x.waar === "nieuw")) return niets(); // die staat in het archief, en dan is er geen begin
  for (const t of TREDEN) if (s[t]) {
    const eerste = new Map<string | number, Stuk>(); for (const x of goed) { const p = PERIODE[t](x.ts); if (!eerste.has(p)) eerste.set(p, x); }
    for (const x of s[t] < 0 ? eerste.values() : [...eerste.values()].slice(-s[t])) zet(x, t);
  }
  const alleenTrede = (x: Stuk) => !houd.get(x.naam)!.some((r) => r === "recent" || r === "begin"), lang = new Map(stukken.filter((x) => x.waar === "lang").map((x) => [x.naam, x]));
  const heeftKopie = (x: Stuk) => lang.get(x.naam)?.size === x.size;
  return {
    houd, grens, tot: begin?.seq ?? 0,
    weg: stukken.filter((x) => !houd.has(x.naam) || (x.waar === "nieuw" && alleenTrede(x) && heeftKopie(x))),
    naarLang: ruil ? stukken.filter((x) => x.waar === "nieuw" && houd.has(x.naam) && alleenTrede(x) && !heeftKopie(x) && x.laag !== s.lang) : [],
  };
}
/** Doet deze opslagplaats mee? Een werkopslag en een eigen machine ruimen zelf op (`prune`, opslag/main.ts). */
export const doetMee = (s: { purpose: string; config: StoreConfig }) => s.purpose === "backup" && !s.config.eigen;
/** De naam die de aanbieder aan deze soort opslag geeft, of niets als hij hem niet heeft: dan staat alles er in de gewone. */
export const soortNaam = (s: StoreConfig, laag: Laag) => klasse(s, laag)?.naam;
/** Wijkt de soort voor oudere back-ups hier af van de gewone, en kent deze opslag hem? Eén verzoek kopieert hooguit 5 GB; groter blijft staan waar het staat. */
export const kanRuilen = (s: StoreConfig, x: Schema) => x.lang !== "gewoon" && x.lang !== x.kort && !!soortNaam(s, x.lang);

// ───────── Vooruitkijken ─────────

export interface Straks { recent: number; ouder: number }
const eerder = new Map<string, Straks>();
/** Hoeveel volledige back-ups er na zoveel dagen staan, als er elke `uren` één bij komt. Met een vaste dag: het gaat om het aantal, en zo is het maar één keer rekenen. */
export function naVerloop(s: Schema, dagen: number, uren = 24): Straks {
  const nu = Date.UTC(2026, 11, 15, 12), sleutel = JSON.stringify([s, dagen, uren]), al = eerder.get(sleutel); if (al) return al;
  const stukken: Stuk[] = [];
  for (let t = nu - dagen * DAG, i = 1; t <= nu; t += uren * UUR, i++) stukken.push({ key: `${MAP.nieuw}${i}-1-${t}.snap`, naam: `${i}-1-${t}`, waar: "nieuw", laag: "gewoon", seq: i, term: 1, ts: t, size: 1 });
  const k = kies(stukken, null, s, { nu });
  let recent = 0; for (const r of k.houd.values()) if (r.some((x) => x === "recent" || x === "begin")) recent++;
  const uit = { recent, ouder: k.houd.size - recent };
  if (eerder.size > 500) eerder.clear();
  eerder.set(sleutel, uit); return uit;
}
/** Na zoveel dagen komt er niets meer bij; null = er komt altijd iets bij. */
export function volNa(s: Schema): number | null {
  if (!s.alles || TREDEN.some((t) => s[t] < 0)) return null;
  return Math.max(s.alles, s.dag, s.week * 7, s.maand * 31, s.kwartaal * 92, s.jaar * 366) + 2;
}
