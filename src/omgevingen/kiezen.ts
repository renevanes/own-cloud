/**
 * Losse dingen in een omgeving opzoeken, om er een paar of heel veel tegelijk van te verplaatsen (breng.ts): op woord, op mailadres of
 * bedrijf (@bedrijf.nl) en op tijd. Zoeken gaat met dezelfde woorden als de zoekbalk (src/zoeken.ts).
 */
import { db } from "../db.js";
import { calendarAccessSql, gedeeld, notitieAccessSql, resourceAccess, takenAccessSql } from "../delen/toegang.js";
import { contactAccessSql } from "../contacten/boeken.js";
import { pathOf } from "../bestanden/store.js";
import { NAAM_OF_TEKST } from "../bestanden/scannen.js";
import { IN_BIJLAGE } from "../documenttekst.js";
import { ernaast } from "../leesdraad.js";
import { ftsQuery } from "../mail/routes.js";
import { zoekfilter } from "../mail/zoekfilter.js";
import { fotosBij } from "../photos/plaatsen.js";
import { plat } from "../plat.js";
import { mijnPostvakken, postvak } from "../postvakken/toegang.js";
import { fotoWoorden, IN_BOEK, leesKaarten, perWoord } from "../zoeken.js";
import { mailSql } from "../werk/klanten.js";
import { mailHierSql } from "./gesprek.js";
import { inOmgevingSql } from "./index.js";

export const LOS = ["bericht", "afspraak", "taak", "contact", "notitie", "bestand", "foto", "album"] as const;
/** "bericht" staat voor het hele gesprek waar het bericht in zit. */
export type Los = (typeof LOS)[number];
/** `van` en `tot` zijn momenten; `tot` telt zelf niet mee. */
export interface Filter { q?: string; van?: number; tot?: number }
export interface Keuze { id: number | string; titel: string; sub?: string; op?: number | null; /** Alleen kijken: dit kan hooguit een kopie worden. */ vast?: boolean; [extra: string]: unknown }

/** `sql` geeft `id` en `op` (het moment waarop het telt) voor alles wat past. */
interface Vraag { sql: string; params: unknown[]; volg: string }
interface Zoek { me: number; omgeving: number; q: string; woorden: string[]; /** Zoekt iemand op jan@bedrijf.nl of @bedrijf.nl, dan staat dat hier. */ adres: string | null }
const ADRES = /^[^\s@,;<>"]*@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/;

const WAT: Record<Los, (z: Zoek) => Vraag> = {
  bericht({ me, omgeving, q, adres }) {
    const vakken = mijnPostvakken(me), van = vakken.join(","), params: unknown[] = []; let past = "";
    if (q) {
      const f = adres ? null : zoekfilter(q), mail = adres ? mailSql(me, [adres])! : { sql: f!.where.join(" AND ") || "1", params: f!.params }, fts = f ? ftsQuery(f.woorden) : "";
      params.push(...mail.params, ...(fts ? [fts, fts] : []));
      past = `AND (user_id, thread_key) IN (SELECT user_id, thread_key FROM messages WHERE user_id IN (${van}) AND folder NOT IN ('trash','spam','drafts') AND ${mail.sql}${fts ? ` AND (id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?) OR id IN (${IN_BIJLAGE}))` : ""})`;
    }
    // Alles uit de index: de berichten zelf lezen we pas voor wat op het scherm komt. Van elk gesprek telt het laatste bericht.
    return { sql: `SELECT id, MAX(date) AS op FROM messages INDEXED BY messages_gesprek WHERE user_id IN (${van}) AND id NOT IN (SELECT id FROM messages INDEXED BY messages_tellen WHERE user_id IN (${van}) AND folder IN ('trash','spam','drafts'))
      AND ${mailHierSql(me, omgeving, vakken)} ${past} GROUP BY user_id, thread_key`, params, volg: "op DESC, id DESC" };
  },
  // Een reeks is één afspraak; een keer die apart gewijzigd is hoort daarbij (daar staat "#" en het moment achter, zie calendar/ics.ts).
  afspraak({ me, omgeving, woorden, adres }) {
    const w = adres ? { sql: "(EXISTS (SELECT 1 FROM event_guests g WHERE g.event_id = e.id AND instr(lower(g.address), ?)) OR instr(plat(concat_ws(' ', e.title, e.location, e.description)), ?))", params: [adres, adres] }
      : perWoord("instr(plat(concat_ws(' ', e.title, e.location, e.description)), ?)", woorden);
    return { sql: `SELECT e.id, e.start AS op FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE ${calendarAccessSql("e")} AND ${inOmgevingSql(me, omgeving, "agenda", "c.id", "c.user_id")}
      AND (instr(e.uid, '#') = 0 OR NOT EXISTS (SELECT 1 FROM events h WHERE h.user_id = e.user_id AND h.uid = substr(e.uid, 1, instr(e.uid, '#') - 1))) AND ${w.sql}`, params: [me, me, ...w.params], volg: "op DESC, id DESC" };
  },
  taak({ me, omgeving, woorden, adres }) {
    const w = perWoord("instr(plat(concat_ws(' ', t.title, t.note)), ?)", adres ? [adres.replace(/^@/, "")] : woorden);
    return { sql: `SELECT t.id, COALESCE(unixepoch(t.due) * 1000, t.created) AS op, t.done_at IS NOT NULL AS klaar FROM tasks t WHERE ${takenAccessSql("t")} AND t.deleted_at IS NULL AND ${inOmgevingSql(me, omgeving, "takenlijst", "COALESCE(t.list_id, 0)", "t.user_id")} AND ${w.sql}`,
      params: [me, me, ...w.params], volg: "klaar, op DESC, id DESC" };
  },
  contact({ me, omgeving, woorden, adres }) {
    const w = perWoord("instr(kaarttekst(c.id), ?) OR instr(kaarttekst(c.id), kaalnummer(?))", adres ? [adres] : woorden);
    return { sql: `SELECT c.id, NULL AS op, c.name FROM contacts c WHERE ${contactAccessSql("c")} AND ${inOmgevingSql(me, omgeving, "adresboek", IN_BOEK, "c.user_id")} AND ${w.sql}`, params: [me, me, ...w.params], volg: "name COLLATE NOCASE, id" };
  },
  notitie({ me, omgeving, woorden, adres }) {
    const w = perWoord("instr(plat(concat_ws(' ', n.title, n.body)), ?)", adres ? [adres.replace(/^@/, "")] : woorden);
    return { sql: `SELECT n.id, n.updated AS op FROM user_notes n WHERE ${notitieAccessSql("n")} AND n.deleted_at IS NULL AND ${inOmgevingSql(me, omgeving, "notitie", "n.id", "n.user_id")} AND ${w.sql}`, params: [me, me, ...w.params], volg: "op DESC, id DESC" };
  },
  // Zonder zoekwoord wat bovenaan staat; met een woord ook wat in je eigen mappen zit.
  bestand({ me, omgeving, woorden, adres }) {
    const boven = `SELECT id FROM files WHERE deleted_at IS NULL AND ((user_id = ${Number(me)} AND parent_id IS NULL) OR id IN (SELECT resource_id FROM resource_shares WHERE kind = 'file' AND member_id = ${Number(me)} AND status = 'accepted')) AND ${inOmgevingSql(me, omgeving, "bestand", "files.id", "files.user_id")}`;
    if (!woorden.length) return { sql: `SELECT files.id, files.updated AS op, is_folder, name FROM files WHERE id IN (${boven})`, params: [], volg: "is_folder DESC, name COLLATE NOCASE, id" };
    // CROSS JOIN: eerst de map, dan wat erin zit. Andersom leest SQLite voor elke map al je bestanden.
    const w = perWoord(NAAM_OF_TEKST, adres ? [adres.replace(/^@/, "")] : woorden);
    return { sql: `SELECT files.id, files.updated AS op, is_folder, name FROM files WHERE id IN (WITH RECURSIVE t(id) AS (${boven} UNION SELECT f.id FROM t CROSS JOIN files f WHERE f.parent_id = t.id AND f.user_id = ${Number(me)} AND f.deleted_at IS NULL) SELECT id FROM t) AND ${w.sql}`,
      params: w.params, volg: "is_folder DESC, name COLLATE NOCASE, id" };
  },
  foto({ me, omgeving, q, woorden, adres }) {
    const w = fotoWoorden(me, adres ? [adres.replace(/^@/, "")] : woorden);
    return { sql: `SELECT p.id, p.taken_at AS op FROM photos p WHERE p.user_id = ? AND p.deleted_at IS NULL AND ${inOmgevingSql(me, omgeving, "foto", "p.id")} AND ((${w.sql}) OR p.id IN (SELECT value FROM json_each(?)))`,
      params: [me, ...w.params, JSON.stringify(q && !adres ? fotosBij(me, q) : [])], volg: "op DESC, id DESC" };
  },
  album({ me, omgeving, woorden, adres }) {
    const w = perWoord("instr(plat(a.name), ?)", adres ? [adres.replace(/^@/, "")] : woorden);
    return { sql: `SELECT a.id, NULL AS op, a.name FROM albums a WHERE (a.user_id = ? OR a.id IN ${gedeeld("album")}) AND ${inOmgevingSql(me, omgeving, "album", "a.id", "a.user_id")} AND ${w.sql}`, params: [me, me, ...w.params], volg: "name COLLATE NOCASE, id" };
  },
};

/** De soort uit onze eigen lijst, nooit de tekst die iemand stuurde: daarmee kiezen we hieronder een functie. */
function eigen(soort: Los): Los { const s = LOS.find((x) => x === soort); if (!s) throw Object.assign(new Error("Kies eerst wat je wilt verplaatsen"), { statusCode: 400 }); return s; }

function vraag(me: number, omgeving: number, soort: Los, f: Filter): Vraag {
  const q = (f.q ?? "").trim(), adres = ADRES.test(q) ? q.toLowerCase() : null;
  const v = WAT[eigen(soort)]({ me, omgeving, q, adres, woorden: plat(q).split(/\s+/).filter(Boolean) }), tijd: string[] = [], params: unknown[] = [];
  if (f.van !== undefined) { tijd.push("op >= ?"); params.push(f.van); }
  if (f.tot !== undefined) { tijd.push("op < ?"); params.push(f.tot); }
  // Een contact en een album hebben geen datum: die vallen buiten elke periode.
  return tijd.length ? { ...v, sql: `SELECT * FROM (${v.sql}) WHERE ${tijd.join(" AND ")}`, params: [...v.params, ...params] } : v;
}
/** Naast de cloud (leesdraad.ts): op naam of bedrijf zoeken leest alle mail. Behalve contacten: daar zoekt een eigen functie in, in kaarten die al gelezen zijn. */
async function lees<T>(soort: Los, me: number, sql: string, params: unknown[]): Promise<T[]> {
  if (soort !== "contact") return ernaast(sql).pluck<T>().all(...params);
  await leesKaarten(me); return db.prepare(sql).pluck().all(...params) as T[];
}
export const telLos = async (me: number, omgeving: number, soort: Los, f: Filter) => { const v = vraag(me, omgeving, soort, f); return (await lees<number>(soort, me, `SELECT COUNT(*) FROM (${v.sql})`, v.params))[0]; };
/** De nummers van alles wat past, ook als dat er heel veel zijn. */
export const alleLos = (me: number, omgeving: number, soort: Los, f: Filter) => { const v = vraag(me, omgeving, soort, f); return lees<number | string>(soort, me, `SELECT id FROM (${v.sql}) ORDER BY ${v.volg}`, v.params); };
export async function lijstLos(me: number, omgeving: number, soort: Los, f: Filter, aantal: number, vanaf: number): Promise<Keuze[]> {
  const v = vraag(me, omgeving, soort, f);
  return toonLos(me, soort, await lees<number | string>(soort, me, `SELECT id FROM (${v.sql}) ORDER BY ${v.volg} LIMIT ? OFFSET ?`, [...v.params, aantal, vanaf]));
}

const mensen = (json: string | null) => { try { return (JSON.parse(json || "[]") as { name?: string; address: string }[]).map((a) => a.name || a.address).join(", "); } catch { return ""; } };
/** Hoe het in de lijst staat. Alleen wat van iemand zelf is: de woorden eromheen maakt het scherm. */
const TOON: Record<Los, (me: number, ids: string) => Keuze[]> = {
  bericht: (me, ids) => { const meer = mijnPostvakken(me).length > 1; return (db.prepare(`SELECT id, user_id, folder, subject, from_name, from_addr, to_addrs, date, (SELECT COUNT(*) FROM messages n WHERE n.user_id = messages.user_id AND n.thread_key = messages.thread_key) AS n FROM messages WHERE id IN (SELECT value FROM json_each(?))`)
    .all(ids) as { id: number; user_id: number; folder: string; subject: string | null; from_name: string | null; from_addr: string | null; to_addrs: string | null; date: number; n: number }[])
    .map((m) => ({ id: m.id, titel: m.subject ?? "", sub: [m.folder === "sent" ? mensen(m.to_addrs) : m.from_name || m.from_addr || "", meer && m.user_id !== me ? postvak(m.user_id)?.name : ""].filter(Boolean).join(" · "), op: m.date, n: m.n })); },
  afspraak: (me, ids) => (db.prepare("SELECT e.id, e.title, e.start, e.all_day, e.rrule, e.calendar_id, c.name AS agenda FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE e.id IN (SELECT value FROM json_each(?))").all(ids) as { id: number; title: string; start: number; all_day: number; rrule: string | null; calendar_id: number; agenda: string }[])
    .map((e) => ({ id: e.id, titel: e.title, sub: e.agenda, op: e.start, heleDag: !!e.all_day, herhaalt: !!e.rrule, vast: !resourceAccess("calendar", e.calendar_id, me, true) })),
  taak: (me, ids) => (db.prepare("SELECT t.id, t.title, t.due, t.done_at, t.list_id, l.name AS lijst FROM tasks t LEFT JOIN task_lists l ON l.id = t.list_id WHERE t.id IN (SELECT value FROM json_each(?))").all(ids) as { id: number; title: string; due: string | null; done_at: number | null; list_id: number | null; lijst: string | null }[])
    .map((t) => ({ id: t.id, titel: t.title, sub: t.lijst ?? "", datum: t.due, klaar: !!t.done_at, vast: !!t.list_id && !resourceAccess("tasklist", t.list_id, me, true) })),
  contact: (me, ids) => (db.prepare("SELECT c.id, c.name, c.email, c.phone, cb.boek_id AS boek FROM contacts c LEFT JOIN contact_boek cb ON cb.contact_id = c.id WHERE c.id IN (SELECT value FROM json_each(?))").all(ids) as { id: string; name: string; email: string | null; phone: string | null; boek: number | null }[])
    .map((c) => ({ id: c.id, titel: c.name, sub: [c.email, c.phone].filter(Boolean).join(" · "), vast: !!c.boek && !resourceAccess("addressbook", c.boek, me, true) })),
  notitie: (_me, ids) => (db.prepare("SELECT id, title, updated, substr(body, 1, 200) AS begin FROM user_notes WHERE id IN (SELECT value FROM json_each(?))").all(ids) as { id: number; title: string; updated: number; begin: string }[])
    .map((n) => { const begin = n.begin.replace(/\s+/g, " ").trim(); return { id: n.id, titel: n.title || begin.slice(0, 80), sub: n.title ? begin.slice(0, 120) : "", op: n.updated }; }),
  bestand: (_me, ids) => (db.prepare("SELECT id, name, is_folder, parent_id, updated FROM files WHERE id IN (SELECT value FROM json_each(?))").all(ids) as { id: number; name: string; is_folder: number; parent_id: number | null; updated: number }[])
    .map((f) => ({ id: f.id, titel: f.name, isMap: !!f.is_folder, op: f.is_folder ? null : f.updated, in: f.parent_id === null ? "" : pathOf(db, f.parent_id).map((p) => p.name).join(" / ") })),
  foto: (_me, ids) => (db.prepare("SELECT id, filename, description, taken_at, thumb_path IS NOT NULL AS beeld FROM photos WHERE id IN (SELECT value FROM json_each(?))").all(ids) as { id: number; filename: string; description: string | null; taken_at: number; beeld: number }[])
    .map((p) => ({ id: p.id, titel: p.description || p.filename, op: p.taken_at, beeld: !!p.beeld })),
  album: (_me, ids) => (db.prepare("SELECT a.id, a.name, (SELECT COUNT(*) FROM album_photos ap JOIN photos p ON p.id = ap.photo_id WHERE ap.album_id = a.id AND p.deleted_at IS NULL) AS n FROM albums a WHERE a.id IN (SELECT value FROM json_each(?))").all(ids) as { id: number; name: string; n: number }[])
    .map((a) => ({ id: a.id, titel: a.name, n: a.n })),
};
export function toonLos(me: number, soort: Los, ids: (number | string)[]): Keuze[] {
  const per = new Map(TOON[eigen(soort)](me, JSON.stringify(ids)).map((k) => [String(k.id), k])); return ids.flatMap((id) => per.get(String(id)) ?? []);
}
