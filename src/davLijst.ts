/**
 * Wat er in een agenda of adresboek staat, voor programma's die het bijhouden (CalDAV en CardDAV). Eerst alleen de lijst; de inhoud en het
 * kenmerk (etag) van elk stuk maken we pas als het nodig is. Een grote agenda gaat in stukjes, zodat de rest van de cloud intussen doorloopt.
 */
import crypto from "node:crypto";
import ICAL from "ical.js";
import { exportIcs } from "./calendar/ics.js";
import type { EventRow } from "./calendar/recurrence.js";
import { db } from "./db.js";

export const digest = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const etag = (s: string) => `"${digest(s)}"`;

export interface Stuk { id: string; filename: string; updated: number; /** Leeg bij een contact. */ events: EventRow[]; /** De inhoud; undefined = intussen weg. */ data: () => string | undefined }
export interface Klaar extends Stuk { inhoud: string; etag: string }

export function calendarUid(data: string): string | null {
  try {
    const root = new ICAL.Component(ICAL.parse(data));
    const events = root.getAllSubcomponents("vevent");
    const uids = [...new Set(events.map((e) => String(e.getFirstPropertyValue("uid") ?? "")))];
    if (uids.length !== 1 || !uids[0] || uids[0].length > 500 || /[\r\n#\0]/.test(uids[0])) return null;
    return uids[0];
  } catch { return null; }
}
/** Bij welke afspraak een bewaard bestand hoort. Uit het bestand lezen is traag; het kenmerk verandert mee met de inhoud, dus één keer is genoeg. */
const uidVan = new Map<string, string | null>();
function bewaardeUid(kenmerk: string, data: string) {
  let id = uidVan.get(kenmerk);
  if (id === undefined) { id = calendarUid(data); if (uidVan.size >= 50_000) uidVan.clear(); uidVan.set(kenmerk, id); }
  return id;
}

export function agendaStukken(cal: number): Stuk[] {
  const groepen = new Map<string, EventRow[]>();
  for (const e of db.prepare("SELECT * FROM events WHERE calendar_id=? ORDER BY uid").all(cal) as EventRow[]) { const id = e.uid.split("#")[0], l = groepen.get(id); if (l) l.push(e); else groepen.set(id, [e]); }
  const bewaard = new Map<string, { filename: string; data: string; updated: number }>();
  for (const r of db.prepare("SELECT filename,data,etag,updated FROM dav_resources WHERE calendar_id=?").all(cal) as { filename: string; data: string; etag: string; updated: number }[]) {
    const id = bewaardeUid(r.etag, r.data);
    if (id && !bewaard.has(id)) bewaard.set(id, r);
  }
  return [...groepen].map(([id, events]) => {
    const b = bewaard.get(id), updated = Math.max(...events.map((e) => e.updated ?? e.start));
    return { id, filename: b?.filename ?? `${digest(id)}.ics`, updated, events, data: () => (b && b.updated >= updated ? b.data : exportIcs(events)) };
  });
}
/** De kaarten in een adresboek, of met null je eigen contacten die in geen adresboek staan. Een kaart kan een foto bevatten: we lezen er een handvol tegelijk. */
export function contactStukken(user: number, boek: number | null): Stuk[] {
  const kaarten = db.prepare("SELECT id, vcard FROM contacts WHERE id IN (SELECT value FROM json_each(?))"), klaar = new Map<string, string>();
  const lijst = (db.prepare(`SELECT c.id,c.updated,r.filename FROM contacts c LEFT JOIN contact_resources r ON r.id=c.id LEFT JOIN contact_boek b ON b.contact_id=c.id WHERE ${boek === null ? "c.user_id=? AND b.boek_id IS NULL" : "b.boek_id=?"} ORDER BY c.id`).all(boek ?? user) as { id: string; updated: number; filename: string | null }[]);
  const lees = (nr: number) => {
    const { id } = lijst[nr];
    if (!klaar.has(id)) { klaar.clear(); for (const k of kaarten.all(JSON.stringify(lijst.slice(nr, nr + 50).map((c) => c.id))) as { id: string; vcard: string }[]) klaar.set(k.id, k.vcard); }
    const uit = klaar.get(id); klaar.delete(id); return uit; // één keer: wie later weer vraagt, krijgt wat er dan staat
  };
  return lijst.map((c, nr) => ({ id: c.id, filename: c.filename ?? `${c.id}.vcf`, updated: c.updated, events: [], data: () => lees(nr) }));
}

export function maakKlaar(s: Stuk): Klaar | undefined {
  const inhoud = s.data();
  return inhoud === undefined ? undefined : { ...s, inhoud, etag: etag(inhoud) };
}
/** Alles langs, met tussendoor ruimte voor anderen. */
export async function langs<T>(stukken: Stuk[], fn: (k: Klaar) => T): Promise<T[]> {
  const uit: T[] = []; let begin = performance.now();
  for (const s of stukken) {
    if (performance.now() - begin > 15) { await new Promise((r) => setImmediate(r)); begin = performance.now(); }
    const k = maakKlaar(s);
    if (k) uit.push(fn(k));
  }
  return uit;
}
/**
 * Verandert zodra er iets in de verzameling verandert: daaraan ziet een programma of het iets moet ophalen. Telefoons vragen dit de hele dag door,
 * dus zolang er niets veranderde (src/stand.ts) geven we het vorige antwoord.
 */
const stempels = new Map<string, { stand: string; tag: string }>();
export async function stempel(welke: string, stand: string, stukken: () => Stuk[]): Promise<string> {
  const al = stempels.get(welke);
  if (al?.stand === stand) return al.tag;
  const tag = digest(JSON.stringify(await langs(stukken(), (k) => [k.filename, k.etag])));
  if (stempels.size >= 2000) stempels.clear();
  stempels.set(welke, { stand, tag });
  return tag;
}
