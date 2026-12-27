/** De papieren van iemand: zoeken, tellen en wat er nu je aandacht vraagt. */
import { db } from "../db.js";
import { dagHier } from "../dag.js";
import { getFile } from "../bestanden/basis.js";
import { vastTot } from "../bestanden/bewaard.js";
import { inOmgevingSql } from "../omgevingen/index.js";
import { plat } from "../plat.js";
import { perWoord } from "../zoeken.js";
import { keuzesVan, type Keuzes } from "./keuzes.js";
import type { Papier } from "./herkennen.js";
import type { Soort } from "./soorten.js";
import { aandacht, stand, type Stand } from "./termijn.js";

/** leest = wacht op de tekst van een scan, nieuw = na te kijken, goed = nagekeken. */
export interface Rij {
  id: string; user_id: number; status: "leest" | "nieuw" | "goed"; bron: "mail" | "bestand"; ding: number; message_id: number | null; file_id: number | null; naam: string;
  afzender: string; soort: Soort; titel: string; datum: string | null; begin: string | null; eind: string | null; opzeg: string; verlengt: string;
  bedrag: number | null; per: Papier["per"]; valuta: string; kenmerk: string; notitie: string; vooraf: number | null; gehad: string | null; opgezegd: string | null; vervangen: string | null;
  taak_id: number | null; taak_voor: string | null; gemeld: string | null; gelezen: string; gemaakt: number; gewijzigd: number;
}
/** Wat we lazen, zoals het was. `sleutels` herkennen de afzender en zijn hetzelfde als bij leveranciers (src/inkoop): zo zijn contracten daar later aan te koppelen. */
export interface Gelezen { sleutels: string[]; waar: Papier["waar"]; velden: Partial<Pick<Papier, "soort" | "datum" | "eind" | "kenmerk">> & { afzender?: string } }

const TOP = "(WITH RECURSIVE op(id, ouder) AS (SELECT p.file_id, (SELECT parent_id FROM files WHERE id = p.file_id) UNION ALL SELECT f.id, f.parent_id FROM files f JOIN op ON f.id = op.ouder) SELECT id FROM op WHERE ouder IS NULL)", VAK = "(SELECT user_id FROM messages WHERE id = p.message_id)";
/** Ligt het bestand in de prullenbak, dan doet het papier nergens meer mee; is het echt weg, dan gaat het papier ook (index.ts). */
const LEEFT = "CASE WHEN p.file_id IS NULL THEN EXISTS (SELECT 1 FROM attachments a WHERE a.id = p.ding) ELSE EXISTS (SELECT 1 FROM files f WHERE f.id = p.file_id AND f.user_id = p.user_id AND f.deleted_at IS NULL) END";
const hier = (me: number, omgeving?: number) => { const b = inOmgevingSql(me, omgeving, "bestand", TOP, "p.user_id"); return b === "1" ? "1" : `CASE WHEN p.file_id IS NULL THEN ${inOmgevingSql(me, omgeving, "postvak", VAK, VAK)} ELSE ${b} END`; };
export const rijen = (me: number, waar: string, params: unknown[] = [], omgeving?: number, staart = "") =>
  db.prepare(`SELECT p.* FROM papieren p WHERE p.user_id = ? AND ${waar} AND ${LEEFT} AND ${hier(me, omgeving)} ${staart}`).all(me, ...params) as Rij[];
export const rijVan = (me: number, id: string) => rijen(me, "p.id = ?", [id])[0] as Rij | undefined;
export const telNieuw = (me: number, omgeving?: number) => db.prepare(`SELECT COUNT(*) FROM papieren p WHERE p.user_id = ? AND p.status = 'nieuw' AND ${LEEFT} AND ${hier(me, omgeving)}`).pluck().get(me) as number;
export const volgende = (me: number, id: string, omgeving?: number) => rijen(me, "p.status = 'nieuw' AND p.id <> ?", [id], omgeving, "ORDER BY p.gemaakt DESC, p.id LIMIT 1")[0]?.id ?? null;
export const lees = (r: Rij): Gelezen => { try { return { sleutels: [], waar: {}, velden: {}, ...JSON.parse(r.gelezen) }; } catch { return { sleutels: [], waar: {}, velden: {} }; } };

/** Een rekening betaal je kort van tevoren; een contract vraagt meer tijd. */
export const voorafVan = (r: Pick<Rij, "vooraf" | "soort">, k: Keuzes) => r.vooraf ?? (r.soort === "rekening" ? Math.min(5, k.vooraf) : k.vooraf);
export const nuAan = (r: Rij, k: Keuzes, vandaag = dagHier()) => (r.status !== "goed" || r.vervangen ? null : aandacht(r, vandaag, voorafVan(r, k)));
export const standVan = (r: Rij, vandaag = dagHier()): Stand => stand(r, vandaag);
export const kort = (r: Rij, k: Keuzes, vandaag = dagHier()) => ({ id: r.id, status: r.status, soort: r.soort, afzender: r.afzender, titel: r.titel, naam: r.naam, datum: r.datum, eind: r.eind, opgezegd: r.opgezegd, vervangen: !!r.vervangen, stand: standVan(r, vandaag), aandacht: nuAan(r, k, vandaag) });
export type Kort = ReturnType<typeof kort>;

const LICHT = "p.status = 'goed'";
/** Wat nu je aandacht vraagt, het eerste bovenaan. */
export function aandachtVan(me: number, omgeving?: number): Kort[] {
  const k = keuzesVan(me), dag = dagHier();
  return rijen(me, `${LICHT} AND p.eind IS NOT NULL AND p.vervangen IS NULL AND p.opgezegd IS NULL`, [], omgeving).map((r) => kort(r, k, dag)).filter((r) => r.aandacht).sort((a, b) => a.aandacht!.localeCompare(b.aandacht!) || a.id.localeCompare(b.id));
}

export const SORTEER = ["soort", "afzender", "eind", "nieuw"] as const;
export interface Vraag { q?: string; soort?: Soort; sorteer?: (typeof SORTEER)[number]; vanaf?: number; aantal?: number; omgeving?: number }
/** De dag die telt: tot wanneer je kunt opzeggen, of wanneer het afloopt. Wat geen dag heeft, komt achteraan. */
const dagVoor = (r: Kort) => { const s = r.stand; return s.wat === "opzeggen" || s.wat === "eind" ? `1${s.uiterlijk}` : s.wat === "opgezegd" ? `2${s.eind}` : s.wat === "doorlopend" ? "3" : s.wat === "geen" ? "4" : `5${s.eind}`; };
export function lijst(me: number, v: Vraag, soortNaam: (s: Soort) => string) {
  const w = perWoord("instr(plat(concat_ws(' ', p.afzender, p.titel, p.naam, p.kenmerk, p.notitie)), ?)", (v.q ?? "").split(/\s+/).filter(Boolean)), k = keuzesVan(me), dag = dagHier();
  const alle = rijen(me, `${LICHT} AND ${w.sql || "1"}`, w.params, v.omgeving).map((r) => kort(r, k, dag)), soorten: Partial<Record<Soort, number>> = {};
  for (const r of alle) soorten[r.soort] = (soorten[r.soort] ?? 0) + 1;
  const uit = v.soort ? alle.filter((r) => r.soort === v.soort) : alle, nieuwst = (a: Kort, b: Kort) => (b.datum ?? "").localeCompare(a.datum ?? "") || a.id.localeCompare(b.id), sorteer = v.sorteer ?? "soort";
  const op: Record<(typeof SORTEER)[number], (a: Kort, b: Kort) => number> = {
    nieuw: nieuwst, eind: (a, b) => dagVoor(a).localeCompare(dagVoor(b)) || nieuwst(a, b),
    soort: (a, b) => soortNaam(a.soort).localeCompare(soortNaam(b.soort)) || plat(a.afzender).localeCompare(plat(b.afzender)) || nieuwst(a, b),
    afzender: (a, b) => Number(!a.afzender) - Number(!b.afzender) || plat(a.afzender).localeCompare(plat(b.afzender)) || nieuwst(a, b),
  };
  const vanaf = v.vanaf ?? 0; uit.sort(op[sorteer]);
  return { totaal: uit.length, soorten, items: uit.slice(vanaf, vanaf + (v.aantal ?? 20)) };
}

/** Hetzelfde papier nog een keer: hetzelfde bestand, of dezelfde afzender met hetzelfde nummer en dezelfde einddatum. */
export function dubbelVan(me: number, r: Pick<Rij, "id" | "file_id" | "afzender" | "kenmerk" | "eind" | "datum" | "soort">): Rij | undefined {
  const f = r.file_id ? getFile(r.file_id) : undefined, zelfde = f?.sha256 ? rijen(me, "p.id <> ? AND p.file_id IN (SELECT id FROM files WHERE user_id = ? AND sha256 = ?)", [r.id, me, f.sha256])[0] : undefined;
  return zelfde ?? (r.afzender ? rijen(me, "p.id <> ? AND p.status IN ('nieuw','goed') AND p.soort = ? AND p.kenmerk = ? AND p.eind IS ? AND p.datum IS ?", [r.id, r.soort, r.kenmerk, r.eind, r.datum]).find((x) => plat(x.afzender) === plat(r.afzender) && (r.kenmerk || r.eind || r.datum)) : undefined);
}
/** Een ouder papier van dezelfde afzender en soort dat nog loopt: misschien komt dit ervoor in de plaats. */
export const voorganger = (me: number, r: Pick<Rij, "id" | "afzender" | "soort" | "datum">) => (r.afzender ? rijen(me, "p.id <> ? AND p.status = 'goed' AND p.vervangen IS NULL AND p.opgezegd IS NULL AND p.eind IS NOT NULL AND p.soort = ?", [r.id, r.soort], undefined, "ORDER BY p.datum DESC").find((x) => plat(x.afzender) === plat(r.afzender) && (x.datum ?? "") < (r.datum ?? "9")) : undefined);
export const ligtVast = (r: Rij) => (r.file_id ? vastTot(r.file_id) : null);
