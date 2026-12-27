/**
 * Wat er in een map in de cloud staat, voor het programma op je computer.
 *
 * Een cloud met zestigduizend bestanden hoeft niet bij elke wijziging alles opnieuw te sturen. Beide kanten verdelen de bestanden over
 * VAKKEN (nummer modulo 256) en maken per vak een vingerafdruk. Het programma stuurt de zijne mee en krijgt alleen de vakken die
 * verschillen, helemaal. Er is dus niets te onthouden op de server, en een verschil herstelt zichzelf bij de volgende vraag.
 *
 * Het programma verwijdert op de computer wat hier niet meer staat. Een halve lijst mag dus nooit: verandert er iets tijdens het lezen,
 * dan lezen we opnieuw.
 */
import crypto from "node:crypto";
import { db } from "../db.js";
import { rommel } from "../bestanden/basis.js";
import { access } from "../bestanden/delen.js";
import { standVan } from "../stand.js";

export const VAKKEN = 256;
const STUK = 4000, BEWAAR = 30_000;
/** nummer, map erboven (0 = bovenaan), naam, map (1) of bestand (0), grootte, sha256, gewijzigd, gemaakt */
export type Rij = [id: number, ouder: number, naam: string, map: 0 | 1, grootte: number, sha: string, gewijzigd: number, gemaakt: number];
interface Ruw { id: number; parent_id: number | null; name: string; is_folder: number; size: number; sha256: string | null; updated: number; created: number }

export const rij = (f: Ruw): Rij => [f.id, f.parent_id ?? 0, f.name, f.is_folder ? 1 : 0, f.is_folder ? 0 : f.size, f.sha256 ?? "", f.is_folder ? 0 : Math.trunc(f.updated), Math.trunc(f.created)];
/** Zo'n regel maakt het programma ook (computer/cloud/boom.go); wijzig ze samen. */
const regel = (r: Rij) => `${r.join("\t")}\n`;

const LEES = "SELECT id, parent_id, name, is_folder, size, sha256, updated, created FROM files NOT INDEXED WHERE user_id = ? AND id > ? AND deleted_at IS NULL ORDER BY id LIMIT ?";
/** Alles onder `wortel` (0 = alles van deze persoon), op nummer. */
async function lees(eigenaar: number, wortel: number, heel: boolean): Promise<Rij[]> {
  const alles = new Map<number, Ruw>(), vraag = db.prepare(LEES);
  for (let na = 0; ;) {
    const deel = vraag.all(eigenaar, na, heel ? -1 : STUK) as Ruw[];
    for (const f of deel) alles.set(f.id, f);
    if (heel || deel.length < STUK) break;
    na = deel.at(-1)!.id;
    await new Promise((r) => setImmediate(r)); // andere verzoeken gaan voor
  }
  const binnen = new Map<number, boolean>([[wortel, true]]);
  const zit = (id: number): boolean => {
    const pad: number[] = []; let nu = id, uit: boolean | undefined;
    while ((uit = binnen.get(nu)) === undefined) { const f = alles.get(nu); if (!f || pad.length > 200 || rommel(f.name)) { uit = false; pad.push(nu); break; } pad.push(nu); nu = f.parent_id ?? 0; }
    for (const p of pad) binnen.set(p, uit);
    return uit;
  };
  if (wortel !== 0) binnen.set(0, false);
  return [...alles.values()].filter((f) => f.id !== wortel && (f.is_folder || f.sha256) && zit(f.id)).map(rij);
}

export interface Boom { rijen: Rij[][]; vingers: string[]; aantal: number; stand: string }
const bewaard = new Map<string, { tot: number; boom: Boom }>();
/** `kijker` bepaalt welke stand telt: ook wat een ander met hem deelt. */
export async function boomVan(kijker: number, eigenaar: number, wortel: number): Promise<Boom> {
  for (let keer = 0; ; keer++) {
    const stand = standVan(kijker).bestanden, sleutel = `${eigenaar}:${wortel}:${stand}`, al = bewaard.get(sleutel);
    if (al && al.tot > Date.now()) return al.boom;
    const alles = await lees(eigenaar, wortel, keer >= 3);
    if (standVan(kijker).bestanden !== stand) continue;
    const rijen: Rij[][] = Array.from({ length: VAKKEN }, () => []); for (const r of alles) rijen[r[0] % VAKKEN].push(r);
    const boom = { rijen, vingers: rijen.map((v) => { const h = crypto.createHash("sha256"); for (const r of v) h.update(regel(r)); return h.digest("base64url").slice(0, 16); }), aantal: alles.length, stand };
    for (const [k, b] of bewaard) if (b.tot < Date.now() || bewaard.size >= 4) bewaard.delete(k);
    bewaard.set(sleutel, { tot: Date.now() + BEWAAR, boom });
    return boom;
  }
}
/** Het hoogste nummer dat ooit is uitgedeeld. Wordt het lager, dan is de cloud teruggezet naar een eerder moment. */
export const laatsteNummer = () => (db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'files'").pluck().get() as number | undefined) ?? 0;

const KINDEREN = "SELECT id, name, is_folder, sha256 FROM files WHERE parent_id = ? AND deleted_at IS NULL";
/** Wat er nu in een map zit, als één kenmerk. Klopt dat niet met wat het programma dacht, dan mag de map niet zomaar weg. */
export function vingerVan(map: number): string {
  const vraag = db.prepare(KINDEREN), erin = new Map<number, string>();
  const loop = (id: number) => { for (const f of vraag.all(id) as { id: number; name: string; is_folder: number; sha256: string | null }[]) if (!rommel(f.name) && !erin.has(f.id)) { erin.set(f.id, f.sha256 ?? ""); if (f.is_folder) loop(f.id); } };
  loop(map);
  const h = crypto.createHash("sha256"); for (const [id, sha] of [...erin].sort((x, y) => x[0] - y[0])) h.update(`${id}\t${sha}\n`);
  return h.digest("base64url").slice(0, 16);
}

/** Mag deze persoon hier iets, en van wie is het? 0 = alles van jezelf. */
export function wortelVan(wie: number, id: number): { eigenaar: number; schrijven: boolean; naam: string } | null {
  if (id === 0) return { eigenaar: wie, schrijven: true, naam: "" };
  const a = access(id, wie);
  return a && a.file.is_folder && !a.file.deleted_at ? { eigenaar: a.file.user_id, schrijven: a.write, naam: a.file.name } : null;
}
