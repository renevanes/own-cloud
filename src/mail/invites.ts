import fs from "node:fs";
import ICAL from "ical.js";
import type { FastifyInstance } from "fastify";
import { db, getSetting } from "../db.js";
import { persoon, requireAuth, uid } from "../auth.js";
import { object } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { importIcs } from "../calendar/ics.js";
import { bekendeZone, STANDAARD, tijdstip } from "../calendar/tijdzone.js";
import { expand, type EventRow } from "../calendar/recurrence.js";
import { OWNER_ID, defaultCalendar, getUser } from "../users.js";
import { assertGemak } from "./gemak.js";
import { agendaBij } from "../machtigen/agenda.js";
import { kanVersturen, postvak } from "../postvakken/toegang.js";
import { extraAdressen } from "../domeinen/index.js";
import { enqueueMail, processOutbox } from "./outbox.js";
import { isLocalRecipient, senderFor } from "./send.js";
import { mailOutOpen } from "./slot.js";
import { ownAddress } from "./instellingen.js";
import { calendarAccessSql } from "../delen/toegang.js";

/**
 * Uitnodigingen in je mail (iCalendar in een bericht, RFC 5546/6047). Er gebeurt niets vanzelf: pas als jij antwoordt, komt
 * de afspraak in je agenda en gaat er een antwoord naar de organisator. Staat mail naar buiten uit, dan blijft het bij je
 * agenda; er blijft geen antwoord klaarstaan om later alsnog weg te gaan.
 */
export type Answer = "yes" | "maybe" | "no";
const PARTSTAT: Record<Answer, string> = { yes: "ACCEPTED", maybe: "TENTATIVE", no: "DECLINED" };
const WORD: Record<Answer, string> = { yes: "Ja", maybe: "Misschien", no: "Nee" };
const MAYBE = "Misschien: ";
const MAX_ICS = 512 * 1024;

type Component = InstanceType<typeof ICAL.Component>;
interface Saved { answer: Answer; sequence: number; organizer: string; sent: number }
interface Invite {
  root: Component; events: Component[]; cancel: boolean; uid: string; recurrence: string; sequence: number;
  title: string; location: string; start: number; end: number; allDay: boolean; rrule: string | null; organizer: { name: string; address: string };
}

const bare = (value: unknown) => String(value ?? "").replace(/^mailto:/i, "").trim().toLowerCase();
const isAddress = (a: string) => a.length <= 320 && /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(a);
const addressIn = (from: string) => (/<([^<>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();

export function parseInvite(text: string): Invite | null {
  try {
    const root = new ICAL.Component(ICAL.parse(text));
    const method = String(root.getFirstPropertyValue("method") ?? "").toUpperCase();
    if (root.name !== "vcalendar" || !["REQUEST", "CANCEL"].includes(method)) return null;
    const all = root.getAllSubcomponents("vevent");
    const uid = String(all[0]?.getFirstPropertyValue("uid") ?? "");
    if (!uid || uid.length > 500 || /[\r\n#\0]/.test(uid)) return null;
    // Eén uitnodiging gaat over één afspraak (of reeks); wat er verder in het bestand staat, blijft buiten je agenda.
    const events = all.filter((v) => v.getFirstPropertyValue("uid") === uid);
    const main = events.find((v) => !v.getFirstProperty("recurrence-id")) ?? events[0];
    const ev = new ICAL.Event(main);
    if (!ev.startDate) return null;
    const zwevend = bekendeZone(root.getFirstPropertyValue("x-wr-timezone")) ?? STANDAARD, veld = (n: string) => ev.component.getFirstProperty(n);
    const allDay = ev.startDate.isDate, start = tijdstip(veld("dtstart"), ev.startDate, zwevend);
    const organizer = main.getFirstProperty("organizer");
    return {
      root, events, cancel: method === "CANCEL", uid, recurrence: ev.recurrenceId ? String(tijdstip(veld("recurrence-id"), ev.recurrenceId, zwevend)) : "",
      sequence: Number(main.getFirstPropertyValue("sequence") ?? 0) || 0,
      title: (ev.summary || "(zonder titel)").slice(0, 1000), location: (ev.location || "").slice(0, 1000),
      start, end: ev.endDate ? tijdstip(veld("dtend") ?? veld("dtstart"), ev.endDate, zwevend) : start + (allDay ? 864e5 : 3600e3), allDay,
      rrule: main.getFirstPropertyValue("rrule")?.toString() ?? null,
      organizer: { name: String(organizer?.getParameter("cn") ?? "").slice(0, 200), address: bare(organizer?.getFirstValue()) },
    };
  } catch { return null; }
}

async function inviteOf(messageId: number): Promise<Invite | null> {
  const rows = db.prepare("SELECT path,size FROM attachments WHERE message_id=? AND (lower(mime) IN ('text/calendar','application/ics') OR lower(filename) LIKE '%.ics') ORDER BY id LIMIT 3").all(messageId) as { path: string; size: number }[];
  for (const a of rows) {
    if (a.size > MAX_ICS) continue;
    const file = await ensureLocal(a.path, { stil: true });
    const invite = file ? parseInvite(fs.readFileSync(file, "utf8")) : null;
    if (invite) return invite;
  }
  return null;
}

/** Op welke adressen kun je zijn uitgenodigd? Je eigen adres, en als eigenaar ook het Gmail-adres dat meeleest. */
function myAddresses(userId: number): string[] {
  const box = postvak(userId);
  if (box?.kind === "kopie") return [(box.address ?? "").toLowerCase()];
  const list = [getUser(userId)?.address ?? "", addressIn(senderFor(userId).from), ...extraAdressen(userId)];
  if (userId === OWNER_ID) list.push(ownAddress(), getSetting("gmail_address") ?? "");
  return [...new Set(list.map((a) => a.toLowerCase()).filter(Boolean))];
}

const savedAnswer = (userId: number, i: Invite) =>
  db.prepare("SELECT answer,sequence,organizer,sent FROM mail_invites WHERE user_id=? AND uid=? AND recurrence=?").get(userId, i.uid, i.recurrence) as Saved | undefined;
const eventUid = (i: Invite) => (i.recurrence ? `${i.uid}#${i.recurrence}` : i.uid);
const inCalendar = (userId: number, i: Invite) => !!db.prepare("SELECT 1 FROM events WHERE user_id=? AND uid IN (?,?)").get(userId, eventUid(i), i.uid);
/** Waarom je hier niet (meer) op kunt antwoorden. */
function refusal(folder: string, i: Invite, saved: Saved | undefined, agenda: number | null): string | null {
  if (agenda === null) return "Antwoorden kan alleen wie ook de agenda bijhoudt van degene voor wie deze mail is.";
  if (folder === "spam" || folder === "trash") return "Zet dit bericht eerst terug in je inbox als je erop wilt antwoorden.";
  if (saved && saved.organizer !== i.organizer.address) return "Dit bericht komt van een andere organisator dan de afspraak in je agenda.";
  if (saved && i.sequence < saved.sequence) return "Er is al een nieuwere versie van deze uitnodiging.";
  return null;
}

/** Wat het berichtvenster laat zien, of null als er geen uitnodiging in zit. */
export async function inviteFor(messageId: number, folder: string, userId: number, agenda: number | null = userId) {
  const i = await inviteOf(messageId);
  if (!i) return null;
  const saved = savedAnswer(userId, i);
  const clashes = agenda === null || i.cancel || i.allDay || i.end <= i.start || i.end - i.start > 7 * 864e5 ? [] :
    (db.prepare(`SELECT e.* FROM events e WHERE ${calendarAccessSql("e")} AND all_day=0 AND uid NOT IN (?,?) AND ((rrule IS NULL AND start<? AND end>?) OR (rrule IS NOT NULL AND start<?))`)
      .all(agenda, agenda, eventUid(i), i.uid, i.end, i.start, i.end) as EventRow[])
      .filter((e) => { try { return expand(e, i.start, i.end).length > 0; } catch { return false; } }).map((e) => e.title);
  const changed = !!saved && i.sequence > saved.sequence;
  return {
    cancelled: i.cancel, title: i.title, location: i.location, start: i.start, end: i.end, all_day: i.allDay, recurring: !!i.rrule,
    organizer: i.organizer, answer: saved && !changed ? saved.answer : null, changed, sent: !!saved?.sent && !changed,
    inCalendar: agenda !== null && inCalendar(agenda, i), clashes: clashes.slice(0, 3), refusal: refusal(folder, i, saved, agenda),
  };
}

function removeFromCalendar(userId: number, i: Invite) {
  if (!i.recurrence) {
    db.prepare("DELETE FROM events WHERE user_id=? AND (uid=? OR substr(uid,1,?)=?)").run(userId, i.uid, i.uid.length + 1, `${i.uid}#`);
    return;
  }
  // Eén keer uit een reeks: die keer weghalen en in de reeks overslaan.
  db.prepare("DELETE FROM events WHERE user_id=? AND uid=?").run(userId, eventUid(i));
  const series = db.prepare("SELECT id,exdates FROM events WHERE user_id=? AND uid=?").get(userId, i.uid) as { id: number; exdates: string } | undefined;
  if (series) db.prepare("UPDATE events SET exdates=?,updated=? WHERE id=?").run(JSON.stringify([...new Set([...JSON.parse(series.exdates) as number[], Number(i.recurrence)])]), Date.now(), series.id);
}

function putInCalendar(userId: number, i: Invite, answer: Answer) {
  const only = new ICAL.Component("vcalendar");
  for (const z of i.root.getAllSubcomponents("vtimezone")) only.addSubcomponent(new ICAL.Component(structuredClone(z.toJSON())));
  for (const v of i.events) only.addSubcomponent(new ICAL.Component(structuredClone(v.toJSON())));
  const r = importIcs(only.toString(), defaultCalendar(userId), userId);
  if (!r.added && !r.updated) throw Object.assign(new Error("Deze uitnodiging kan niet in je agenda. Maak de afspraak met de hand."), { statusCode: 400 });
  if (answer === "maybe") db.prepare("UPDATE events SET title=? || title WHERE user_id=? AND uid=?").run(MAYBE, userId, eventUid(i));
}

/** Het antwoord voor de agenda van de organisator (iTIP REPLY): alleen jouw antwoord, geen andere genodigden. */
export function replyIcs(i: Invite, me: { address: string; name: string }, answer: Answer, now = new Date()): string {
  const main = i.events.find((v) => !v.getFirstProperty("recurrence-id")) ?? i.events[0];
  const cal = new ICAL.Component("vcalendar"), ev = new ICAL.Component("vevent");
  cal.addPropertyWithValue("prodid", "-//eigen-cloud//NL"); cal.addPropertyWithValue("version", "2.0"); cal.addPropertyWithValue("method", "REPLY");
  for (const z of i.root.getAllSubcomponents("vtimezone")) cal.addSubcomponent(new ICAL.Component(structuredClone(z.toJSON())));
  for (const name of ["uid", "recurrence-id", "sequence", "organizer", "dtstart", "dtend", "duration", "summary"]) {
    const p = main.getFirstProperty(name);
    if (p) ev.addProperty(new ICAL.Property(structuredClone(p.toJSON()), ev));
  }
  ev.addPropertyWithValue("dtstamp", ICAL.Time.fromJSDate(now, true));
  const attendee = ev.addPropertyWithValue("attendee", `mailto:${me.address}`);
  attendee.setParameter("partstat", PARTSTAT[answer]);
  if (me.name) attendee.setParameter("cn", me.name.replace(/["\r\n]/g, ""));
  cal.addSubcomponent(ev);
  return cal.toString() + "\r\n";
}

export function inviteRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.post<{ Params: { id: string }; Body: { answer: Answer | "remove" } }>("/api/mail/messages/:id/invite", {
    schema: { body: object({ answer: { enum: ["yes", "maybe", "no", "remove"] } }, ["answer"]) },
  }, async (req, reply) => {
    assertGemak();
    // Een uitnodiging in een gedeeld postvak komt in de agenda van wie antwoordt; namens een ander in de agenda van die ander.
    const me = uid(req), ik = persoon(req), agenda = agendaBij(me, ik), msg = db.prepare("SELECT id,folder,message_id FROM messages WHERE id=? AND user_id=?").get(req.params.id, me) as { id: number; folder: string; message_id: string | null } | undefined;
    const i = msg ? await inviteOf(msg.id) : null;
    if (!msg || !i) return reply.code(404).send({ error: "Geen uitnodiging gevonden" });
    const why = refusal(msg.folder, i, savedAnswer(me, i), agenda);
    if (why || agenda === null) return reply.code(409).send({ error: why });
    const { answer } = req.body;
    if (i.cancel !== (answer === "remove")) return reply.code(400).send({ error: i.cancel ? "Deze afspraak is afgezegd" : "Kies ja, misschien of nee" });
    if (answer === "remove") { db.transaction(() => removeFromCalendar(agenda, i))(); return { ok: true, sent: false }; }

    db.transaction(() => {
      if (answer === "no") removeFromCalendar(agenda, i); else putInCalendar(agenda, i, answer);
      db.prepare(`INSERT INTO mail_invites (user_id,uid,recurrence,answer,sequence,organizer,sent,updated) VALUES (?,?,?,?,?,?,0,?)
        ON CONFLICT(user_id,uid,recurrence) DO UPDATE SET answer=excluded.answer, sequence=excluded.sequence, organizer=excluded.organizer, sent=0, updated=excluded.updated`)
        .run(me, i.uid, i.recurrence, answer, i.sequence, i.organizer.address, Date.now());
    })();

    const to = i.organizer.address, mine = myAddresses(me);
    if (!isAddress(to) || mine.includes(to)) return { ok: true, sent: false, reason: "geen-organisator" };
    if (!mailOutOpen() && !(await isLocalRecipient(to))) return { ok: true, sent: false, reason: "mail-uit" };
    // Antwoord met het adres waarop je bent uitgenodigd, anders herkent de agenda van de organisator je niet.
    const invited = i.events.flatMap((v) => v.getAllProperties("attendee")).map((p) => bare(p.getFirstValue())).find((a) => mine.includes(a));
    const from = kanVersturen(me) ? me : ik, user = getUser(from)!, address = (from === me ? invited : undefined) ?? addressIn(senderFor(from).from);
    try {
      const queued = await enqueueMail({
        to: [to], subject: `${WORD[answer]}: ${i.title.slice(0, 200)}`,
        text: `${user.name} ${answer === "yes" ? "komt" : answer === "no" ? "komt niet" : "komt misschien"}: ${i.title}`,
        inReplyTo: msg.message_id ?? undefined, references: msg.message_id ? [msg.message_id] : undefined,
        calendarReply: replyIcs(i, { address, name: user.name }, answer), by: ik,
      }, from);
      await processOutbox(queued.id);
      const failed = db.prepare("SELECT error FROM mail_delivery WHERE outbox_id=? AND status='failed'").pluck().get(queued.id) as string | undefined;
      if (failed !== undefined) return { ok: true, sent: false, reason: "mislukt", error: failed };
      db.prepare("UPDATE mail_invites SET sent=1 WHERE user_id=? AND uid=? AND recurrence=?").run(me, i.uid, i.recurrence);
      return { ok: true, sent: true };
    } catch (e) {
      // De afspraak staat al goed in je agenda; alleen het antwoord ging niet weg.
      return { ok: true, sent: false, reason: "mislukt", error: (e as Error).message };
    }
  });
}
