/**
 * Vereniging: wat elk deel nodig heeft. Een vereniging hangt aan een groep, het bestuur. Daardoor is alles van de vereniging en nooit van één persoon: wisselt het
 * bestuur, dan verandert alleen wie erbij kan.
 *
 * Wie wat mag volgt uit zijn functie (bestuur.ts), niet uit wie hij in de cloud is. De eigenaar van de cloud regelt wie welke functie heeft, maar ziet geen leden en geen
 * geld zolang hij zelf geen functie heeft.
 */
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { VERENIGING_FEATURE } from "../gebruik/soorten.js";
import { isGroepslid } from "../groepen/index.js";
import { fout, mensen, naam } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";

export const DEEL = "vereniging";
export { VERENIGING_FEATURE, fout, naam };
export const verenigingDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(VERENIGING_FEATURE) ? "Je servers worden nog bijgewerkt. Vereniging kan zodra alle dataservers de nieuwste versie draaien." : null);
export const verenigingAan = (ik?: number) => onderdeelAan(DEEL, ik) && !verenigingDicht();

// ───────── De vereniging ─────────
/** Hoe iemand opzegt. Zegt een vereniging er niets over, dan geldt de wet: tegen het einde van het boekjaar, vier weken vooraf (artikel 2:36 BW). */
export interface Opzeg { weken: number; einde: "boekjaar" | "maand" | "direct" }
export interface Gegevens {
  kvk: string; mail: string; telefoon: string; site: string; straat: string; postcode: string; plaats: string;
  /** Waar de contributie op komt, op wiens naam, en het nummer waarmee de bank automatisch laat afschrijven. */
  iban: string; tenaam: string; incassant: string;
  /** De maand waarin het boekjaar begint (1 tot en met 12). */
  boekjaar: number; opzeg: Opzeg;
  /** Extra vakken bij een lid, zoals Diploma of Sleutel. */
  velden: { id: string; naam: string }[];
}
export const LEEG: Gegevens = { kvk: "", mail: "", telefoon: "", site: "", straat: "", postcode: "", plaats: "", iban: "", tenaam: "", incassant: "", boekjaar: 1, opzeg: { weken: 4, einde: "boekjaar" }, velden: [] };
export interface Vereniging { id: number; naam: string; gegevens: Gegevens; gemaakt: number }
interface Rij { groep_id: number; naam: string; gegevens: string; gemaakt: number }
const lees = (r: Rij): Vereniging => { const g = JSON.parse(r.gegevens) as Partial<Gegevens>; return { id: r.groep_id, naam: r.naam, gemaakt: r.gemaakt, gegevens: { ...LEEG, ...g, opzeg: { ...LEEG.opzeg, ...g.opzeg } } }; };
export const verenigingen = () => (db.prepare("SELECT * FROM verenigingen ORDER BY naam COLLATE NOCASE, groep_id").all() as Rij[]).map(lees);
export const vereniging = (id: number) => { const r = db.prepare("SELECT * FROM verenigingen WHERE groep_id = ?").get(id) as Rij | undefined; return r && lees(r); };
export function zetVereniging(id: number, naam_: string, g: Gegevens) { db.prepare("UPDATE verenigingen SET naam = ?, gegevens = ?, gewijzigd = ? WHERE groep_id = ?").run(naam_, JSON.stringify(g), Date.now(), id); }

// ───────── Wie wat mag ─────────
/**
 * `leden-zien`: namen en contactgegevens. `leden`: ook wijzigen, erbij en eraf, en de rekening van een lid. `geld-zien`: contributie en de rekening van een lid. `geld`: ook innen en
 * afvinken. `mail`: leden schrijven. `bestuur`: gegevens van de vereniging en wie welke functie heeft.
 */
export const MAG = ["leden-zien", "leden", "geld-zien", "geld", "mail", "bestuur"] as const;
export type Mag = (typeof MAG)[number];
const DAARMEE: Partial<Record<Mag, Mag[]>> = { leden: ["leden-zien"], geld: ["geld-zien", "leden-zien"], mail: ["leden-zien"], bestuur: [] };
export const uitgebreid = (mag: Mag[]) => new Set(mag.flatMap((m) => [m, ...(DAARMEE[m] ?? [])]));
/** Alleen wie nu een functie heeft én in de groep zit. */
export function magVan(ik: number, v: number): Set<Mag> {
  if (!isGroepslid(v, ik)) return new Set();
  const l = db.prepare("SELECT f.mag FROM vereniging_termijnen t JOIN vereniging_functies f ON f.id = t.functie_id WHERE t.groep_id = ? AND t.user_id = ? AND t.einde IS NULL AND t.van <= ?").pluck().all(v, ik, dagHier()) as string[];
  return uitgebreid(l.flatMap((m) => JSON.parse(m) as Mag[]));
}
/** Kiezen wie welke functie heeft. De eigenaar van de cloud mag het altijd: anders staat een vereniging stil als niemand van het bestuur meer meedoet. */
export const regelt = (ik: number, v: number) => ik === OWNER_ID || magVan(ik, v).has("bestuur");
export const ziet = (ik: number, v: number) => ik === OWNER_ID || isGroepslid(v, ik);
export const mijnVerenigingen = (ik: number) => verenigingen().filter((v) => ziet(ik, v.id));
const TEKST: Record<Mag, string> = {
  "leden-zien": "Met jouw functie in het bestuur zie je de leden niet", leden: "Met jouw functie in het bestuur wijzig je geen leden", "geld-zien": "Met jouw functie in het bestuur zie je de contributie niet",
  geld: "Met jouw functie in het bestuur int je geen contributie", mail: "Met jouw functie in het bestuur schrijf je de leden niet", bestuur: "Met jouw functie in het bestuur wijzig je dit niet",
};
/** De vereniging, als deze persoon er dit mag. Anders bestaat hij voor hem niet, of zegt de fout wat er ontbreekt. */
export function eis(ik: number, v: number, mag?: Mag): Vereniging {
  const er = Number.isSafeInteger(v) && ziet(ik, v) ? vereniging(v) : undefined; if (!er) throw fout(404, "Deze vereniging is er niet, of je zit niet in het bestuur");
  if (mag && !magVan(ik, v).has(mag)) throw fout(403, TEKST[mag]); return er;
}
/** Iedereen in het bestuur die dit mag, voor een bericht. */
export function metMag(v: number, mag: Mag): number[] { const kan = new Set(mensen().map((m) => m.id)); return (db.prepare("SELECT DISTINCT user_id FROM vereniging_termijnen WHERE groep_id = ? AND einde IS NULL AND user_id IS NOT NULL").pluck().all(v) as number[]).filter((id) => kan.has(id) && magVan(id, v).has(mag)); }

// ───────── Wat er gebeurde ─────────
export function noteer(v: number, ik: number | null, wat: string, gegevens: Record<string, unknown> = {}, lid: number | null = null) {
  db.prepare("INSERT INTO vereniging_logboek (groep_id, lid_id, wie, wat, gegevens, tijd) VALUES (?,?,?,?,?,?)").run(v, lid, ik === null ? "" : naam(ik), wat, JSON.stringify(gegevens), Date.now());
}
/** Wat over iemands geld gaat, ziet alleen wie de contributie mag zien. */
export const GELD_WAT: ReadonlySet<string> = new Set(["kwijt", "storno", "betaling-weg"]);
export interface Regel { id: number; wie: string; wat: string; gegevens: Record<string, unknown>; tijd: number }
export const logboek = (v: number, lid?: number, n = 30) => (db.prepare(`SELECT id, wie, wat, gegevens, tijd FROM vereniging_logboek WHERE groep_id = ? ${lid ? "AND lid_id = ?" : ""} ORDER BY tijd DESC, id DESC LIMIT ?`).all(...(lid ? [v, lid, n] : [v, n])) as (Omit<Regel, "gegevens"> & { gegevens: string })[]).map((r): Regel => ({ ...r, gegevens: JSON.parse(r.gegevens) }));

// ───────── Dagen ─────────
export const DAG = 864e5;
export const plusDagen = (dag: string, n: number) => new Date(Date.parse(`${dag}T12:00:00Z`) + n * DAG).toISOString().slice(0, 10);
export const isDag = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().startsWith(d);
/** De laatste dag van een maand; maand 13 is januari van het jaar erna. */
const maandEinde = (jaar: number, maand: number) => new Date(Date.UTC(jaar, maand, 0, 12)).toISOString().slice(0, 10);
/** Het boekjaar waar een dag in valt: eerste en laatste dag. */
export function boekjaar(dag: string, begin: number): { van: string; tot: string; naam: string } {
  const j = Number(dag.slice(0, 4)), m = Number(dag.slice(5, 7)), start = m >= begin ? j : j - 1;
  return { van: `${start}-${String(begin).padStart(2, "0")}-01`, tot: maandEinde(start, begin + 11), naam: begin === 1 ? String(start) : `${start}-${start + 1}` };
}
/** De eerste dag waarop een lidmaatschap kan stoppen als iemand vandaag opzegt. */
export function eindeNa(opgezegd: string, g: Pick<Gegevens, "boekjaar" | "opzeg">): string {
  if (g.opzeg.einde === "direct") return plusDagen(opgezegd, g.opzeg.weken * 7);
  const vanaf = plusDagen(opgezegd, g.opzeg.weken * 7); if (g.opzeg.einde === "maand") return maandEinde(Number(vanaf.slice(0, 4)), Number(vanaf.slice(5, 7)));
  return boekjaar(vanaf, g.boekjaar).tot;
}
/** Hoe oud iemand op een dag is. */
export const leeftijd = (geboren: string | null, op = dagHier()) => (geboren ? Number(op.slice(0, 4)) - Number(geboren.slice(0, 4)) - (op.slice(5) < geboren.slice(5) ? 1 : 0) : null);
