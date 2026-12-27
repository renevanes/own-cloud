import crypto from "node:crypto";
import ICAL from "ical.js";
import { simpleParser } from "mailparser";
import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { list, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { getUser } from "../users.js";
import { exportIcs } from "./ics.js";
import type { EventRow } from "./recurrence.js";
import { enqueueMail, processOutbox } from "../mail/outbox.js";
import { isLocalRecipient, senderFor } from "../mail/send.js";
import { mailOutOpen } from "../mail/slot.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek } from "../taal/index.js";
import { resourceAccess } from "../delen/toegang.js";
import { noteerAgenda, organisator } from "../machtigen/agenda.js";

/**
 * Gasten bij je eigen afspraken (iTIP: REQUEST, CANCEL en het antwoord REPLY). Er gaat alleen iets weg als jij in het scherm
 * van de afspraak opslaat of verwijdert. Staat mail naar buiten uit, dan krijgen gasten van buiten niets en blijft er ook
 * niets klaarstaan; ze staan dan bij de afspraak als nog niet uitgenodigd.
 */
export const GASTEN_FEATURE = "gasten-v1";
const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(GASTEN_FEATURE) ? "Je servers worden nog bijgewerkt. Gasten uitnodigen kan zodra alle dataservers de nieuwste versie draaien." : null);
const MAX = 50;

export type GuestStatus = "pending" | "yes" | "maybe" | "no";
interface Guest { address: string; name: string; status: GuestStatus; sent: number }
interface Result { sent: string[]; closed: string[]; failed: string[] }
const PARTSTAT: Record<GuestStatus, string> = { pending: "NEEDS-ACTION", yes: "ACCEPTED", maybe: "TENTATIVE", no: "DECLINED" };
const STATUS: Record<string, GuestStatus> = { ACCEPTED: "yes", TENTATIVE: "maybe", DECLINED: "no" };
const bare = (v: unknown) => (/<([^<>]+)>/.exec(String(v ?? ""))?.[1] ?? String(v ?? "")).replace(/^mailto:/i, "").trim().toLowerCase();
const bad = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });

export const guestsOf = (eventId: number) => db.prepare("SELECT address,name,status,sent FROM event_guests WHERE event_id=? ORDER BY address").all(eventId) as Guest[];
const meeting = (eventId: number) => db.prepare("SELECT sequence,hash FROM event_meetings WHERE event_id=?").get(eventId) as { sequence: number; hash: string } | undefined;
/** Verandert dit, dan moeten de gasten het weten. Een andere herinnering of agenda gaat hun niets aan. */
const fingerprint = (e: EventRow) => crypto.createHash("sha256").update(JSON.stringify([e.title, e.description, e.location, e.start, e.end, e.all_day, e.rrule, e.exdates])).digest("hex");

function ics(e: EventRow, guests: Guest[], method: "REQUEST" | "CANCEL", sequence: number, me: { name: string; address: string }): string {
  // Een losse afspraak in wereldtijd begrijpt elke agenda; een herhaling heeft de tijdzone nodig voor zomer- en wintertijd.
  const root = new ICAL.Component(ICAL.parse(exportIcs([{ ...e, tz: e.rrule ? e.tz : null, reminder_min: null, updated: Date.now() } as EventRow])));
  root.removeProperty("x-wr-calname"); root.addPropertyWithValue("method", method);
  const ev = root.getFirstSubcomponent("vevent")!;
  ev.addPropertyWithValue("sequence", sequence); ev.addPropertyWithValue("status", method === "CANCEL" ? "CANCELLED" : "CONFIRMED");
  const cn = (s: string) => s.replace(/["\r\n]/g, "");
  const organizer = ev.addPropertyWithValue("organizer", `mailto:${me.address}`); if (me.name) organizer.setParameter("cn", cn(me.name));
  for (const g of guests) {
    const a = ev.addPropertyWithValue("attendee", `mailto:${g.address}`);
    if (g.name) a.setParameter("cn", cn(g.name));
    a.setParameter("partstat", PARTSTAT[g.status]); a.setParameter("rsvp", "TRUE");
  }
  return root.toString() + "\r\n";
}

function when(e: EventRow, taal: string): string {
  const day = (ms: number, timeZone: string) => new Date(ms).toLocaleDateString(streek(taal), { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone });
  if (e.all_day) return e.end - e.start > 864e5 ? `${day(e.start, "UTC")} tot en met ${day(e.end - 864e5, "UTC")}` : `${day(e.start, "UTC")}, hele dag`;
  const tz = e.tz ?? "Europe/Amsterdam", time = (ms: number) => new Date(ms).toLocaleTimeString(streek(taal), { hour: "2-digit", minute: "2-digit", timeZone: tz });
  return day(e.start, tz) === day(e.end, tz) ? `${day(e.start, tz)}, ${time(e.start)} tot ${time(e.end)}` : `${day(e.start, tz)} ${time(e.start)} tot ${day(e.end, tz)} ${time(e.end)}`;
}

async function mailTo(userId: number, e: EventRow, to: Guest[], all: Guest[], kind: "new" | "changed" | "cancel", sequence: number, door = userId): Promise<Result> {
  const out: Result = { sent: [], closed: [], failed: [] }, me = getUser(userId)!, method = kind === "cancel" ? "CANCEL" : "REQUEST";
  const from = { name: me.name, address: bare(senderFor(userId).from) };
  // Welke taal een gast spreekt weten we niet; wie uitnodigt schrijft in zijn eigen taal.
  const taal = taalVoor(userId), zeg = (s: string) => vertaalBericht(taal, s, { los: true });
  const word = { new: "Uitnodiging", changed: "Gewijzigd", cancel: "Afgezegd" }[kind];
  for (const g of to) {
    if (!mailOutOpen() && !(await isLocalRecipient(g.address))) { out.closed.push(g.address); continue; }
    try {
      const queued = await enqueueMail({
        to: [g.address], subject: `${zeg(word)}: ${e.title.slice(0, 200)}`, auto: true,
        text: [`${me.name} ${zeg(kind === "cancel" ? "zegt een afspraak af" : kind === "changed" ? "heeft een afspraak gewijzigd" : "nodigt je uit")}: ${e.title}`, "", zeg(when(e, taal)), ...(e.location ? [e.location] : []), ...(e.description ? ["", e.description] : [])].join("\n"),
        calendar: { method, content: ics(e, kind === "cancel" ? [g] : all, method, sequence, from) }, by: door, soort: "agenda",
      }, userId);
      await processOutbox(queued.id);
      if (db.prepare("SELECT 1 FROM mail_delivery WHERE outbox_id=? AND status='failed'").get(queued.id)) out.failed.push(g.address); else out.sent.push(g.address);
    } catch { out.failed.push(g.address); }
  }
  return out;
}

const eventOf = (id: number | string) => db.prepare("SELECT * FROM events WHERE id=?").get(id) as (EventRow & { user_id: number }) | undefined;
/** Alleen bij afspraken in je eigen agenda of een die je voor iemand bijhoudt, en niet bij een afspraak waarvoor een ander die persoon uitnodigde. */
function assertOrganizer(e: (EventRow & { user_id: number }) | undefined, me: number): asserts e is EventRow & { user_id: number } {
  if (!e || organisator(e, me) === null) throw bad("Gasten uitnodigen kan alleen bij afspraken in je eigen agenda", 403);
  if (!resourceAccess("calendar", e.calendar_id, me, true)) throw bad("In een agenda die je volgt kun je geen gasten uitnodigen", 403);
  if (e.uid.includes("#")) throw bad("Nodig gasten uit voor de hele reeks, niet voor één keer");
  if (db.prepare("SELECT 1 FROM mail_invites WHERE user_id=? AND uid=?").get(e.user_id, e.uid)) throw bad("Voor deze afspraak ben je zelf uitgenodigd. Alleen de organisator kan gasten toevoegen.", 403);
}

/** Zet de gastenlijst en vertelt ze wat er nieuw is: nieuwe gasten altijd, de anderen alleen als de afspraak veranderde. */
export async function setGuests(door: number, eventId: number, wanted: { name: string; address: string }[]): Promise<Result> {
  const why = blocked(); if (why) throw bad(why, 409);
  const e = eventOf(eventId); assertOrganizer(e, door);
  const userId = e.user_id;
  const mine = [getUser(userId)?.address.toLowerCase(), bare(senderFor(userId).from)];
  const next = new Map(wanted.filter((g) => !mine.includes(g.address)).map((g) => [g.address, g]));
  if (next.size > MAX) throw bad(`Nodig hooguit ${MAX} gasten uit`);
  const before = guestsOf(eventId), old = meeting(eventId), hash = fingerprint(e), changed = !!old && old.hash !== hash;
  const gone = before.filter((g) => !next.has(g.address)), sequence = old ? old.sequence + (changed || gone.length ? 1 : 0) : 0;
  db.transaction(() => {
    db.prepare("INSERT INTO event_meetings (event_id,user_id,sequence,hash) VALUES (?,?,?,?) ON CONFLICT(event_id) DO UPDATE SET sequence=excluded.sequence, hash=excluded.hash").run(eventId, userId, sequence, hash);
    for (const g of gone) db.prepare("DELETE FROM event_guests WHERE event_id=? AND address=?").run(eventId, g.address);
    for (const g of next.values()) db.prepare("INSERT INTO event_guests (event_id,user_id,address,name) VALUES (?,?,?,?) ON CONFLICT(event_id,address) DO UPDATE SET name=CASE WHEN excluded.name='' THEN name ELSE excluded.name END").run(eventId, userId, g.address, g.name);
    // Een andere tijd is een nieuwe vraag: wie al ja zei, moet dat opnieuw kunnen zeggen.
    if (changed) db.prepare("UPDATE event_guests SET status='pending' WHERE event_id=?").run(eventId);
  })();
  const all = guestsOf(eventId), results: Result[] = [];
  results.push(await mailTo(userId, e, gone.filter((g) => g.sent), all, "cancel", sequence, door));
  results.push(await mailTo(userId, e, all.filter((g) => !g.sent), all, "new", sequence, door));
  if (changed) results.push(await mailTo(userId, e, all.filter((g) => g.sent), all, "changed", sequence, door));
  for (const a of results.slice(1).flatMap((r) => r.sent)) db.prepare("UPDATE event_guests SET sent=1 WHERE event_id=? AND address=?").run(eventId, a);
  return { sent: results.flatMap((r) => r.sent), closed: results.flatMap((r) => r.closed), failed: results.flatMap((r) => r.failed) };
}

/** Vlak vóór het verwijderen: onthoudt wie er af te zeggen is. De functie die terugkomt verstuurt het, ná het verwijderen. */
export function cancelGuests(e: EventRow & { user_id?: number }, userId: number): () => Promise<void> {
  const guests = guestsOf(e.id).filter((g) => g.sent), m = meeting(e.id);
  const voor = e.user_id === undefined ? null : organisator({ user_id: e.user_id, calendar_id: e.calendar_id }, userId);
  if (!guests.length || !m || voor === null) return async () => {};
  return async () => { await mailTo(voor, e, guests, guests, "cancel", m.sequence + 1, userId); };
}

/** Een gast antwoordt. Alleen van de gast zelf, en niet op een oudere versie van de afspraak. */
export async function noteReply(raw: Buffer, userId: number, trusted: (from: string) => boolean): Promise<boolean> {
  if (blocked() || !/text\/calendar|application\/ics/i.test(raw.toString("latin1"))) return false;
  const m = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
  const part = m.attachments.find((a) => ["text/calendar", "application/ics"].includes(a.contentType) && a.size < 512 * 1024), from = m.from?.value ?? [];
  if (!part || from.length !== 1 || !trusted(bare(from[0].address))) return false;
  try {
    const root = new ICAL.Component(ICAL.parse(part.content.toString("utf8"))), ev = root.getFirstSubcomponent("vevent");
    if (String(root.getFirstPropertyValue("method") ?? "").toUpperCase() !== "REPLY" || !ev || ev.getFirstProperty("recurrence-id")) return false;
    const address = bare(from[0].address), who = ev.getAllProperties("attendee").find((p) => bare(p.getFirstValue()) === address);
    const status = STATUS[String(who?.getParameter("partstat") ?? "").toUpperCase()];
    const row = db.prepare("SELECT e.id, t.sequence FROM events e JOIN event_meetings t ON t.event_id=e.id JOIN event_guests g ON g.event_id=e.id AND g.address=? WHERE e.user_id=? AND e.uid=?").get(address, userId, String(ev.getFirstPropertyValue("uid") ?? "")) as { id: number; sequence: number } | undefined;
    if (!status || !row || (Number(ev.getFirstPropertyValue("sequence") ?? 0) || 0) < row.sequence) return false;
    db.prepare("UPDATE event_guests SET status=? WHERE event_id=? AND address=?").run(status, row.id, address);
    return true;
  } catch { return false; }
}

/** In losse stappen, zodat ook een vreemd lang adres meteen klaar is. */
function isAddress(a: string): boolean {
  const [name, domain, ...more] = a.split("@");
  return a.length <= 320 && !more.length && !!name && !!domain && !/[\s<>,;:"]/.test(a) && domain.includes(".") && domain.split(".").every(Boolean);
}

export function gastenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get<{ Params: { id: string } }>("/api/events/:id/guests", async (req) => {
    const e = eventOf(req.params.id), me = uid(req);
    try { assertOrganizer(e, me); } catch (err) { return { guests: [], refusal: (err as Error).message }; }
    return { guests: guestsOf(e.id), refusal: null };
  });
  app.put<{ Params: { id: string }; Body: { guests: string[] } }>("/api/events/:id/guests", { schema: { body: object({ guests: list(string(640), MAX + 1) }, ["guests"]) } }, async (req) => {
    const wanted = req.body.guests.filter((g) => g.trim()).map((g) => {
      const address = bare(g), name = /^(.*)<[^<>]+>\s*$/.exec(g)?.[1].replace(/["\r\n]/g, "").trim() ?? "";
      if (!isAddress(address)) throw bad(`Dit is geen e-mailadres: ${g.slice(0, 100)}`);
      return { address, name };
    });
    const id = Number(req.params.id), result = await setGuests(uid(req), id, wanted); noteerAgenda(eventOf(id)!.calendar_id, uid(req));
    return { ok: true, ...result, guests: guestsOf(id) };
  });
}
