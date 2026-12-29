/**
 * Wat over zijn bewaartermijn heen is: tellen, laten zien en in de prullenbak zetten. Lezen gaat naast de cloud (src/leesdraad.ts), want in een postvak
 * kunnen tienduizenden berichten staan.
 *
 * Een bestand hoort bij de termijn van de dichtstbijzijnde map erboven. Een bericht hoort bij de langste termijn van zijn labels, en anders bij die van zijn map.
 * Wat vastligt, wat bij de administratie hoort (bestanden/bewaard.ts) en wat iemand wil houden, komt nooit op de lijst.
 */
import crypto from "node:crypto";
import { getFile } from "../bestanden/basis.js";
import { pathOf, trash } from "../bestanden/store.js";
import { db } from "../db.js";
import { adem } from "../druk.js";
import { ernaast } from "../leesdraad.js";
import { forgetSnooze } from "../mail/snooze.js";
import { grens } from "./kern.js";
import { FEATURE, fout, MOMENT, ONDER, regelsVan, regelsVoor, type Regel } from "./vast.js";
import { runtime } from "../cluster/runtime.js";

const DAG = 864e5, JAAR = 365 * DAG;
export type Soort = "bestand" | "mail";
export const soortVan = (r: Pick<Regel, "soort">): Soort => (r.soort === "map" ? "bestand" : "mail");

/** Een rij van de lijst: `n` het nummer, `m` het moment waar de termijn vanaf telt. */
interface Vraag { sql: string; params: unknown[]; velden: string }
function vraag(r: Regel, vandaag: string, nu: number): Vraag | null {
  const voor = grens(r, vandaag);
  if (r.soort === "map") {
    const map = Number(r.ding), los = db.prepare("SELECT file_id FROM vastgezet WHERE user_id = ? AND tot >= ?").pluck().all(r.user_id, vandaag) as number[];
    if (los.length && pathOf(db, map).some((m) => los.includes(m.id))) return null; // de hele map ligt vast
    const niet = [...regelsVan(r.user_id, "map").filter((x) => x.id !== r.id).map((x) => Number(x.ding)), ...los].join(",");
    return { velden: `f.id AS n, ${MOMENT[r.vanaf]} AS m, f.size AS size`, params: [map, r.user_id, voor, nu, vandaag], sql: `${ONDER(niet)} SELECT {velden} FROM t JOIN files f ON f.id = t.id WHERE f.user_id = ? AND f.is_folder = 0 AND f.deleted_at IS NULL AND ${MOMENT[r.vanaf]} < ?
      AND NOT EXISTS (SELECT 1 FROM bewaar_houd h WHERE h.soort = 'bestand' AND h.ding = f.id AND h.tot > ?) AND NOT EXISTS (SELECT 1 FROM bewaard b WHERE b.file_id = f.id AND b.tot >= ?)` };
  }
  // Bij meer labels telt de langste termijn: wat nog een langere heeft, staat bij die andere. Evenveel: dan bij de eerste.
  const labels = regelsVan(r.user_id, "label"), eerder = (x: Regel) => { const g = grens(x, vandaag); return g < voor || (g === voor && x.id < r.id); };
  const andere = (r.soort === "label" ? labels.filter((x) => x.id !== r.id && eerder(x)) : labels).map((x) => x.ding), gat = (l: string[]) => l.map(() => "?").join(",");
  const met = (l: string[]) => `SELECT id FROM messages INDEXED BY messages_labels WHERE user_id = ? AND labels <> '[]' AND EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE value IN (${gat(l)}))`;
  const params: unknown[] = [r.user_id, voor, nu], waar = ["f.user_id = ?", "f.date < ?", "NOT EXISTS (SELECT 1 FROM bewaar_houd h WHERE h.soort = 'mail' AND h.ding = f.id AND h.tot > ?)"];
  if (r.soort === "label") { waar.push(`f.id IN (${met([r.ding])})`, "f.folder IN ('inbox','archive','sent')"); params.push(r.user_id, r.ding); } else { waar.push("f.folder = ?"); params.push(r.ding); }
  if (andere.length) { waar.push(`f.id NOT IN (${met(andere)})`); params.push(r.user_id, ...andere); }
  return { velden: "f.id AS n, f.date AS m, COALESCE(f.size, 0) AS size", params, sql: `SELECT {velden} FROM messages f WHERE ${waar.join(" AND ")}` };
}

export interface Telling { aantal: number; bytes: number; oudste: number | null; nieuwste: number | null; /** Verandert zodra er iets bij komt of af gaat: wat je goedkeurt is precies wat je zag. */ kenmerk: string }
const LEEG: Telling = { aantal: 0, bytes: 0, oudste: null, nieuwste: null, kenmerk: "0-0" };
export async function telling(r: Regel, vandaag: string, nu: number, baan: "mensen" | "achtergrond" = "mensen"): Promise<Telling> {
  const v = vraag(r, vandaag, nu); if (!v) return LEEG;
  const t = (await ernaast<Omit<Telling, "kenmerk"> & { som: number }>(`SELECT COUNT(*) AS aantal, COALESCE(SUM(size), 0) AS bytes, MIN(m) AS oudste, MAX(m) AS nieuwste, COALESCE(SUM(n % 1000003 * (n % 997 + 1)), 0) AS som FROM (${v.sql.replace("{velden}", v.velden)})`, baan).get(...v.params))!;
  return { aantal: t.aantal, bytes: t.bytes, oudste: t.oudste, nieuwste: t.nieuwste, kenmerk: `${t.aantal}-${t.som}` };
}
export interface Ding { id: number; naam: string; sub: string; datum: number; bytes: number }
/** Eén blad van de lijst, het oudste eerst. */
export async function blad(r: Regel, vandaag: string, nu: number, vanaf: number, aantal: number): Promise<Ding[]> {
  const v = vraag(r, vandaag, nu); if (!v) return [];
  const extra = r.soort === "map" ? "f.name AS naam, f.parent_id AS ouder" : "f.subject AS naam, COALESCE(NULLIF(f.from_name, ''), f.from_addr, '') AS sub";
  const rijen = await ernaast<{ n: number; m: number; size: number; naam: string | null; sub?: string; ouder?: number | null }>(`${v.sql.replace("{velden}", `${v.velden}, ${extra}`)} ORDER BY m, n LIMIT ? OFFSET ?`).all(...v.params, aantal, vanaf);
  const map = Number(r.ding), paden = new Map<number, string>();
  const waar = (id: number) => { let p = paden.get(id); if (p === undefined) { const alle = pathOf(db, id); paden.set(id, (p = alle.slice(alle.findIndex((x) => x.id === map) + 1).map((x) => x.name).join(" / "))); } return p; };
  return rijen.map((x) => ({ id: x.n, naam: x.naam ?? "", sub: x.sub ?? (x.ouder ? waar(x.ouder) : ""), datum: x.m, bytes: x.size }));
}
const nummers = async (r: Regel, vandaag: string, nu: number, baan: "mensen" | "achtergrond") => { const v = vraag(r, vandaag, nu); return v ? ernaast(`${v.sql.replace("{velden}", "f.id")} ORDER BY 1`, baan).pluck<number>().all(...v.params) : []; };

// ───────── Houden en weggooien ─────────

const HOUD = "INSERT INTO bewaar_houd (soort, ding, user_id, tot) VALUES (?,?,?,?) ON CONFLICT(soort, ding) DO UPDATE SET tot = excluded.tot, user_id = excluded.user_id";
/** Een jaar niet meer op de lijst. Daarna vraagt je cloud het nog eens. */
export function houd(r: Regel, ids: number[], nu: number) { const zet = db.prepare(HOUD); db.transaction(() => { for (const id of ids) zet.run(soortVan(r), id, r.user_id, nu + JAAR); })(); }
export async function houdAlles(r: Regel, vandaag: string, nu: number, kenmerk: string) { const ids = await precies(r, vandaag, nu, kenmerk); for (let i = 0; i < ids.length; i += 200) { houd(r, ids.slice(i, i + 200), nu); await adem(); } return ids.length; }
async function precies(r: Regel, vandaag: string, nu: number, kenmerk: string) {
  const ids = await nummers(r, vandaag, nu, "mensen"), som = ids.reduce((n, x) => n + (x % 1000003) * ((x % 997) + 1), 0);
  if (`${ids.length}-${som}` !== kenmerk) throw fout(409, "De lijst is intussen veranderd. Kijk hem nog eens na.");
  return ids;
}

/**
 * Zijn alle bestanden van een map onder `top` aan de beurt, dan gaat die map in één keer weg, met zijn naam erbij: "Sollicitatie Jan" zegt ook iets over Jan. En je
 * zet hem in één keer terug. Een map met een eigen termijn, of met iets erin wat blijft, blijft staan.
 */
function perMap(ids: number[], top: number, blijft: Set<number>): number[] {
  const weg = new Set(ids), vol = new Map<number, boolean>(), kinderen = db.prepare("SELECT id, is_folder FROM files WHERE parent_id = ? AND deleted_at IS NULL"), ouder = db.prepare("SELECT parent_id FROM files WHERE id = ?").pluck();
  const isVol = (map: number, diep = 0): boolean => {
    if (map === top || blijft.has(map) || diep > 90) return false;
    let v = vol.get(map); if (v === undefined) vol.set(map, (v = (kinderen.all(map) as { id: number; is_folder: number }[]).every((k) => (k.is_folder ? isVol(k.id, diep + 1) : weg.has(k.id))))); return v;
  };
  const uit = new Set<number>();
  for (const id of ids) { let hoog = id; for (let m = ouder.get(id) as number | null; m !== null && m !== undefined && isVol(m); m = ouder.get(m) as number | null) hoog = m; uit.add(hoog); }
  return [...uit];
}

/**
 * Zet alles wat aan de beurt is in de prullenbak. `kenmerk`: wat iemand zag en goedkeurde; zonder doet je cloud het zelf. Elk stuk wordt vlak voor het weggaat nog
 * eens nagekeken, want intussen kan er iets gewijzigd of vastgezet zijn.
 */
export async function gooiWeg(r: Regel, vandaag: string, nu: number, o: { door: number | null; naam: string; kenmerk?: string }): Promise<number> {
  const ids = o.kenmerk === undefined ? await nummers(r, vandaag, nu, "achtergrond") : await precies(r, vandaag, nu, o.kenmerk), voor = grens(r, vandaag);
  if (!ids.length) return 0;
  const som = { aantal: 0, bytes: 0, oudste: Infinity, nieuwste: -Infinity }, erbij = (m: number, size: number) => { som.aantal++; som.bytes += size; som.oudste = Math.min(som.oudste, m); som.nieuwste = Math.max(som.nieuwste, m); };
  const zet = db.prepare(HOUD);
  if (r.soort === "map") {
    const veld = r.vanaf === "komst" ? "created" : "updated", blijft = new Set([...regelsVan(r.user_id, "map").map((x) => Number(x.ding)), ...(db.prepare("SELECT file_id FROM vastgezet WHERE user_id = ? AND tot >= ?").pluck().all(r.user_id, vandaag) as number[])]);
    const goed = (id: number) => { const f = getFile(id); return f && !f.deleted_at && f.user_id === r.user_id && f[veld] < voor ? f : undefined; };
    const stukken = perMap(ids, Number(r.ding), blijft), aan = new Set(ids);
    const binnen = db.prepare("WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT f.id FROM files f JOIN t ON f.parent_id = t.id WHERE f.deleted_at IS NULL) SELECT f.id FROM t JOIN files f ON f.id = t.id WHERE f.is_folder = 0").pluck();
    for (let i = 0; i < stukken.length; i += 50) {
      db.transaction(() => { for (const id of stukken.slice(i, i + 50)) {
        const f = getFile(id); if (!f || f.deleted_at) continue;
        const erin = f.is_folder ? binnen.all(id) as number[] : [id];
        if (!erin.every((x) => aan.has(x) && goed(x))) continue; // er kwam net iets bij: dan een volgende keer
        try { trash(f); } catch (e) { if ((e as { statusCode?: number }).statusCode === 423) continue; throw e; }
        for (const x of erin) { const y = getFile(x)!; erbij(y[veld], y.size); zet.run("bestand", x, r.user_id, nu + JAAR); } // zet iemand het terug, dan blijft het
      } })();
      await adem();
    }
  } else {
    const pak = db.prepare("SELECT id, folder, date, labels, COALESCE(size, 0) AS size FROM messages WHERE id = ? AND user_id = ? AND folder IN ('inbox','archive','sent')"), weg = db.prepare("UPDATE messages SET folder = 'trash' WHERE id = ?");
    const onthoud = db.prepare("INSERT INTO mail_weg (message_id, user_id, sinds, regel) VALUES (?,?,?,1) ON CONFLICT(message_id) DO UPDATE SET sinds = excluded.sinds, regel = 1");
    for (let i = 0; i < ids.length; i += 200) {
      const labels = new Map(regelsVan(r.user_id, "label").map((x) => [x.ding, x])), mappen = new Map(regelsVan(r.user_id, "mailmap").map((x) => [x.ding, x]));
      db.transaction(() => { for (const id of ids.slice(i, i + 200)) {
        const m = pak.get(id, r.user_id) as { id: number; folder: string; date: number; labels: string; size: number } | undefined; if (!m) continue;
        const geldt = regelsVoor(m, labels, mappen); if (!geldt.some((x) => x.id === r.id) || geldt.some((x) => m.date >= grens(x, vandaag))) continue;
        weg.run(id); forgetSnooze(id); onthoud.run(id, r.user_id, nu); erbij(m.date, m.size); zet.run("mail", id, r.user_id, nu + JAAR);
      } })();
      await adem();
    }
  }
  if (som.aantal && !runtime.featureMissing(FEATURE)) db.prepare("INSERT INTO bewaar_verslag (id, user_id, naam, soort, termijn, aantal, bytes, oudste, nieuwste, door, op) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .run(crypto.randomUUID(), r.user_id, o.naam, r.soort, r.termijn, som.aantal, som.bytes, som.oudste, som.nieuwste, o.door, nu);
  return som.aantal;
}
