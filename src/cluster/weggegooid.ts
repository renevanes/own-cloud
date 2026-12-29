/**
 * Weggegooide bestanden in je back-ups. Gooi je een foto, mail of bestand weg en is de prullenbak leeg, dan staat de inhoud nog in elke opslagplaats: zo haal
 * je hem met de tijdmachine terug. Hier houdt je cloud bij wat daar nog staat en sinds wanneer er niets meer naar verwijst. Kiest de eigenaar bij Regels
 * hoe lang dat mag blijven, dan gaat het daarna echt weg (weggegooidronde.ts). Zonder keuze telt hij alleen, zodat je vooraf ziet wat het zou zijn.
 *
 *  - De tijd telt vanaf de dag dat je cloud zag dat het nergens meer bij hoort, dus nooit te vroeg. Hoort het weer ergens bij, dan begint hij opnieuw.
 *  - De teller loopt alleen als je cloud ook echt kijkt. Staat hij een half jaar uit of springt de klok, dan is er daarna niets ineens oud genoeg.
 *  - Waar de database naar bestanden verwijst staat op één plek: verwijzingen.ts.
 *
 * Alleen het rekenwerk, want de beheerconsole gebruikt dit ook (console/backupsuitdunnen.ts).
 */
import type Database from "better-sqlite3";
import { soortVan, type Soort } from "./lagen.js";
import type { Verwijzing } from "./verwijzingen.js";

export const DAG = 864e5;
/** Waaruit je bij Regels kiest, naast altijd. */
export const WEGDAGEN = [183, 365, 730] as const;
/** Zoveel tijd telt er hooguit bij tussen twee keer kijken. Bij de rustigste keuze kijkt je cloud elke twee weken (backupdoelen.ts). */
const HOOGUIT = 15 * DAG, STUK = 500, TELLER = "weggegooid_teller";

/** Waar je cloud zelf niets mag wissen zet hij hier neer wat weg mag. Voor de eigenaar elke maand een versleutelde lijst (console/weggegooidwissen.ts), voor een eigen machine elke dag een (opslag/main.ts). */
export const LIJSTEN = "weg/", MACHINELIJST = "weg/lijst.json";
/** Zo lang moet een lijst er staan voordat de eigenaar ermee wist. */
export const WACHT = 14 * DAG;
/** Wat de eigenaar koos: dagen (0 = altijd). Een lijst van vóór `vanaf` telt niet: daarna werd nog een oudere back-up vastgehouden. */
export interface Weggooikeuze { dagen: number; vanaf: number }
export interface Weglijst { at: number; dagen: number; weg: string[] }

export interface Los { size: number; /** Wanneer het in deze opslag kwam. */ at?: number; klasse?: string }
/** Per opslagplaats wat er staat zonder dat er iets naar verwijst. */
export type LosPer = Map<string, Map<string, Los>>;
type Deel = [aantal: number, bytes: number];
/** Wat een opslagplaats nog heeft van wat weg is; `klaar` is wat er bij elke keuze nu weg zou gaan, `eerst` sinds wanneer het oudste er zonder reden staat. */
export interface Over { aantal: number; bytes: number; eerst: number; soorten: Partial<Record<Soort | "anders", Deel>>; klaar: Record<number, Deel>; /** Blijft voor een back-up die iemand met opzet bewaart. */ vast?: Deel }

interface Teller { stand: number; at: number }
/** Telt de tijd bij sinds de vorige keer. Weg of stuk: verder vanaf de hoogste stand, dus nooit eerder dan het was. */
export function tel(db: Database.Database, lees: (k: string) => string | undefined | null, zet: (k: string, v: string) => void, nu: number): number {
  const t = teller(lees), stand = t ? t.stand + Math.min(HOOGUIT, Math.max(0, nu - t.at)) : Math.max(nu, (db.prepare("SELECT MAX(sinds) FROM blob_los").pluck().get() as number | null) ?? 0);
  zet(TELLER, JSON.stringify({ stand, at: nu }));
  return stand;
}
export function teller(lees: (k: string) => string | undefined | null): Teller | null {
  try { const t = JSON.parse(lees(TELLER) || "null") as Teller | null; return t && Number.isFinite(t.stand) && Number.isFinite(t.at) ? t : null; } catch { return null; }
}

/** Wanneer het bestand er kwam. In een andere opslagklasse zegt de datum dat niet: dan is het bij de overstap opnieuw gedateerd. */
function kwam(rel: string, los: LosPer): number {
  let van = Infinity; for (const l of los.values()) { const o = l.get(rel); if (o?.at && (!o.klasse || o.klasse === "STANDARD")) van = Math.min(van, o.at); }
  return Number.isFinite(van) ? van : 0;
}

/**
 * Legt vast sinds wanneer er niets meer naar deze bestanden verwijst, en vergeet wat weer ergens bij hoort of overal weg is. `heel`: elke opslagplaats gaf
 * zijn lijst. `gebruikt` kijkt in de database van nu: wat tijdens het vergelijken binnenkwam staat nog niet in `refs`.
 */
export async function onthoud(db: Database.Database, los: LosPer, refs: Map<string, Verwijzing>, { heel, stand, nu, gebruikt, tussendoor }: { heel: boolean; stand: number; nu: number; gebruikt: (rel: string) => boolean; tussendoor: () => Promise<void> }) {
  const alle = new Map<string, number>(); for (const l of los.values()) for (const [rel, o] of l) if (!refs.has(rel)) alle.set(rel, Math.max(alle.get(rel) ?? 0, o.size));
  const had = new Set(db.prepare("SELECT rel FROM blob_los").pluck().all() as string[]);
  const erbij = [...alle.keys()].filter((rel) => !had.has(rel)), eraf = [...had].filter((rel) => refs.has(rel) || (heel && !alle.has(rel)));
  const zet = db.prepare("INSERT OR IGNORE INTO blob_los (rel, size, sinds, weg, van) VALUES (?, ?, ?, ?, ?)"), haal = db.prepare("DELETE FROM blob_los WHERE rel = ?"), klein = db.prepare("DELETE FROM opslag_klein WHERE rel = ?");
  const inStukken = async (l: string[], doe: (rel: string) => void) => { for (let i = 0; i < l.length; i += STUK) { await tussendoor(); db.transaction(() => l.slice(i, i + STUK).forEach(doe))(); } };
  await inStukken(eraf, (rel) => { haal.run(rel); if (!refs.has(rel)) klein.run(rel); });
  await inStukken(erbij, (rel) => gebruikt(rel) || zet.run(rel, alle.get(rel)!, stand, nu, kwam(rel, los)));
}

export type Vast = (van: number, weg: number) => boolean;
/** De telling van één opslagplaats, voor het scherm. */
export async function telOver(db: Database.Database, hier: Map<string, Los>, stand: number, nu: number, vast: Vast, tussendoor: () => Promise<void>): Promise<Over> {
  const over: Over = { aantal: 0, bytes: 0, eerst: nu, soorten: {}, klaar: Object.fromEntries(WEGDAGEN.map((d) => [d, [0, 0] as Deel])) }; let n = 0;
  const q = db.prepare("SELECT sinds, weg, van FROM blob_los WHERE rel = ?"), bij = (d: Deel, size: number) => { d[0]++; d[1] += size; };
  for (const [rel, { size }] of hier) {
    if (++n % 2000 === 0) await tussendoor();
    const r = q.get(rel) as { sinds: number; weg: number; van: number } | undefined; if (!r) continue;
    over.aantal++; over.bytes += size; bij(over.soorten[soortVan(rel) ?? "anders"] ??= [0, 0], size);
    if (vast(r.van, r.weg)) { bij(over.vast ??= [0, 0], size); continue; }
    over.eerst = Math.min(over.eerst, nu - (stand - r.sinds));
    for (const d of WEGDAGEN) if (stand - r.sinds >= d * DAG) bij(over.klaar[d], size);
  }
  return over;
}

/** Wat er bij deze keuze weg mag, het oudste eerst. Of er intussen toch weer iets naar verwijst kijkt de ronde zelf nog na. */
export const oudGenoeg = (db: Database.Database, dagen: number, stand: number) => (WEGDAGEN.some((d) => d === dagen)
  ? db.prepare("SELECT rel, size, weg, van FROM blob_los WHERE sinds <= ? ORDER BY sinds, rel").all(stand - dagen * DAG) as { rel: string; size: number; weg: number; van: number }[] : []);
/** Mappen in de opslag met wat daar weg mag: `wisVersies` werkt per map. */
export function perMap(rels: Iterable<string>): Map<string, Set<string>> {
  const uit = new Map<string, Set<string>>();
  for (const rel of rels) { const key = `blobs/${rel}`, map = rel.includes("/") ? `blobs/${rel.slice(0, rel.indexOf("/") + 1)}` : key; (uit.get(map) ?? uit.set(map, new Set()).get(map)!).add(key); }
  return uit;
}
