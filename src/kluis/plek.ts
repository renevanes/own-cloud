/**
 * Bestanden en Kluis: wat waar hoort. Een map in Bestanden kan een Kluismap zijn: hij staat gewoon in Bestanden, met een slotje, en alles wat erin komt
 * gaat naar de Kluis zodra je die opent. Daarnaast kies je per soort document waar het hoort (soorten.ts, gedrag.ts).
 *
 * De server kan niets op slot zetten, want hij heeft de sleutel niet. Hij houdt alleen bij wat er wacht; je toestel doet de rest (web/kluis/plek.js).
 * Welke mappen het zijn en hoe ze heten staat hier dus leesbaar. Wat erin zat niet meer.
 */
import { fail, getFile, type FileRow } from "../bestanden/basis.js";
import { vastTot } from "../bestanden/bewaard.js";
import { slotOp } from "../bewaartermijn/vast.js";
import { pathOf } from "../bestanden/store.js";
import { db, getSetting, setSetting } from "../db.js";
import { eenmaal, vergeet } from "../momentopname.js";
import { standVan } from "../stand.js";
import { kluisgedrag } from "./gedrag.js";
import { VAN_PAPIER, eigenWoorden, soortZoeker, type Soort } from "./soorten.js";

/** Groter past niet in de kluis (web/kluis/kluis.js, MAX_BESTAND). */
const MAX_BESTAND = 250e6, MAX_BLIJFT = 5000;
export type Waar = "bestanden" | "kluis" | "apparaat";
interface Plekken { mappen: number[]; blijft: number[]; woorden: string; laatst: Record<string, { waar: Waar; map: number }> }

const sleutel = (user: number) => `kluisplek:${user}`;
export const plekken = (user: number): Plekken => eenmaal(sleutel(user), () => {
  let p: Partial<Plekken> = {}; try { p = JSON.parse(getSetting(sleutel(user)) || "{}"); } catch { /* dan de standaard */ }
  return { mappen: p.mappen ?? [], blijft: p.blijft ?? [], woorden: p.woorden ?? "", laatst: p.laatst ?? {} };
});
export function bewaarPlekken(user: number, wat: Partial<Plekken>) { setSetting(sleutel(user), JSON.stringify({ ...plekken(user), ...wat })); vergeet(sleutel(user)); }
export const heeftKluis = (user: number) => !!db.prepare("SELECT 1 FROM kluizen WHERE user_id = ?").get(user);

/** De Kluismappen die er nog zijn. Ligt er een in de prullenbak, dan telt hij niet mee; zet je hem terug, dan weer wel. */
export const kluismappen = (user: number): FileRow[] => plekken(user).mappen.map((id) => getFile(id)).filter((f): f is FileRow => !!f && f.user_id === user && !!f.is_folder && !f.deleted_at);
export const isKluismap = (user: number, id: number) => plekken(user).mappen.includes(id);
/** In welke Kluismap dit staat, het item zelf meegeteld; null = gewoon in Bestanden. */
export function kluismapVan(user: number, id: number | null): number | null {
  const { mappen } = plekken(user); return mappen.length && id ? pathOf(db, id).find((m) => mappen.includes(m.id))?.id ?? null : null;
}
const ERIN = "WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT f.id FROM files f JOIN t ON f.parent_id = t.id WHERE f.deleted_at IS NULL)";
/** Staat dit in een Kluismap, of zit er een in? */
function raaktKluismap(user: number, id: number) {
  const { mappen } = plekken(user); if (!mappen.length) return false;
  return kluismapVan(user, id) !== null || (db.prepare(`${ERIN} SELECT id FROM t`).pluck().all(id) as number[]).some((x) => mappen.includes(x));
}
/** Delen kan niet met iets dat op slot hoort. */
export function magGedeeld(user: number, id: number) { if (raaktKluismap(user, id)) throw fail(409, "Dit hoort in je Kluis. Delen kan daarom niet."); }
/** Ook niet door een Kluismap in een gedeelde map te zetten. */
export function magDaarheen(user: number, id: number, naar: number | null | undefined, gedeeld: (id: number) => boolean) {
  if (naar && pathOf(db, naar).some((m) => gedeeld(m.id)) && raaktKluismap(user, id)) throw fail(409, "Een Kluismap kan niet in een map die je deelt.");
}

/** Wat iemand bij Papieren als soort koos (src/papieren) weegt zwaarder dan woorden in de naam. */
const papieren = (user: number) => new Map((db.prepare("SELECT file_id, soort FROM papieren WHERE user_id = ? AND status = 'goed' AND file_id IS NOT NULL").raw().all(user) as [number, string][]).map(([id, soort]) => [id, VAN_PAPIER[soort]]));
/** Waar hoort dit document volgens de keuzes van deze gebruiker? Geeft de soort als het in de Kluis hoort, anders null. `altijd` = ook als hij koos dat het blijft staan. */
export function hoortInKluis(user: number, altijd = false): (f: { id?: number; naam: string }) => Soort | null {
  const p = plekken(user), keuzes = kluisgedrag.van(user), zoek = soortZoeker(eigenWoorden(p.woorden)), houd = new Set(altijd ? [] : p.blijft), papier = papieren(user);
  return (f) => { if (f.id && houd.has(f.id)) return null; const soort = (f.id && papier.get(f.id)) || zoek(f.naam); return soort && keuzes[soort] === "kluis" ? soort : null; };
}
/** Netjes teruggeschreven wat iemand als eigen woorden intypt. */
export const eigenLijst = (tekst: string) => eigenWoorden(tekst).join(", ");
/** Deze bestanden blijven in Bestanden, ook als hun naam bij een soort past die in de Kluis hoort. Of juist niet meer. */
export function laatStaan(user: number, ids: number[], blijft = true) {
  const p = plekken(user), rest = p.blijft.filter((id) => !ids.includes(id));
  if (blijft || rest.length !== p.blijft.length) bewaarPlekken(user, { blijft: (blijft ? [...rest, ...ids] : rest).slice(-MAX_BLIJFT) });
}

export interface Wacht { f: FileRow; /** de Kluismap waar het in staat */ map: number | null; /** of de soort waar het bij past */ soort: Soort | null }
/**
 * Alles in Bestanden wat volgens je keuzes in de Kluis hoort. `gedeeld` zegt of anderen bij een bestand kunnen: past alleen de naam bij een soort, dan
 * halen we het niet bij ze weg. `kanNiet` = wat in een Kluismap staat maar er niet in past, of nog bewaard moet blijven.
 */
export function wachtrij(user: number, gedeeld: (id: number) => boolean): { items: Wacht[]; kanNiet: string[] } {
  const items = new Map<number, Wacht>(), kanNiet: string[] = [], kan = (f: FileRow) => f.size <= MAX_BESTAND && !!f.sha256 && !vastTot(f.id) && !slotOp(f);
  for (const map of kluismappen(user))
    for (const f of db.prepare(`${ERIN} SELECT f.* FROM files f JOIN t ON t.id = f.id WHERE f.is_folder = 0 AND f.deleted_at IS NULL ORDER BY f.id`).all(map.id) as FileRow[]) {
      if (items.has(f.id)) continue; // een Kluismap in een Kluismap
      if (kan(f)) items.set(f.id, { f, map: map.id, soort: null }); else kanNiet.push(f.name);
    }
  const hoort = hoortInKluis(user), soorten = Object.entries(kluisgedrag.van(user)).some(([, v]) => v === "kluis");
  if (soorten) for (const r of db.prepare("SELECT id, name FROM files WHERE user_id = ? AND is_folder = 0 AND deleted_at IS NULL ORDER BY id").iterate(user) as Iterable<{ id: number; name: string }>) {
    if (items.has(r.id)) continue;
    const soort = hoort({ id: r.id, naam: r.name }); if (soort) items.set(r.id, { f: { id: r.id } as FileRow, map: null, soort });
  }
  for (const [id, w] of items) if (w.soort) {
    const f = getFile(id)!; w.f = f;
    if (!kan(f) || pathOf(db, id).some((m) => gedeeld(m.id))) items.delete(id);
  }
  return { items: [...items.values()], kanNiet };
}
const geteld = new Map<number, { stand: string; aantal: number }>();
/** Hoeveel er wacht, voor de regel in Bestanden. Alleen opnieuw tellen als er iets is veranderd. */
export function wachtend(user: number, gedeeld: (id: number) => boolean): number {
  const nu = standVan(user), stand = `${nu.bestanden} ${nu.papieren} ${getSetting(sleutel(user))} ${getSetting(`kluisgedrag:${user}`)}`, al = geteld.get(user);
  if (al?.stand === stand) return al.aantal;
  const aantal = wachtrij(user, gedeeld).items.length; geteld.set(user, { stand, aantal }); return aantal;
}
