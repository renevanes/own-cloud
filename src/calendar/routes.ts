import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { OWNER_ID, defaultCalendar, getUser } from "../users.js";
import { eindVan, expand, validateRecurrence, type EventRow } from "./recurrence.js";
import { exportIcs, importIcs } from "./ics.js";
import { cancelGuests } from "./gasten.js";
import { verwijderDeel } from "./reeks.js";
import { eisRuimteVrij } from "./samen.js";
import { stoptVolgen, volgtVan } from "./volgen.js";
import { agendasVanTelefoon } from "../bijhouden/opTelefoon.js";
import { withSharing } from "../sharing.js";
import { checkRevision, revisionTag } from "../security/preconditions.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { noteerAgenda } from "../machtigen/agenda.js";
import { afsprakenErbij, erbij, laatsteAfspraak } from "../delen/erbij.js";
import { icalTokenFor } from "./icaltoken.js";
import { calendarAccessSql, resourceAccess, resourceOwner } from "../delen/toegang.js";
import { stopDelen } from "../delen/stoppen.js";
import { plat } from "../plat.js";

interface EventInput {
  calendar_id?: number; title?: string; description?: string | null; location?: string | null;
  start?: number; end?: number; all_day?: boolean; tz?: string | null; rrule?: string | null; reminder_min?: number | null;
}

/**
 * Geheim adres van de agenda-feed. Gebruiker 1, de eerste eigenaar, houdt ICAL_TOKEN (bestaande abonnementen blijven werken);
 * ieder ander krijgt een eigen token dat daarvan is afgeleid (niets opgeslagen, dus niets te repliceren). Hier staat bewust niet
 * OWNER_ID: het adres hoort bij de mens en verhuist niet mee als de cloud een andere eigenaar krijgt (src/eigenaar).
 */
function icalOwner(token: string): number | null {
  const same = (a: string | null) => !!a && Buffer.byteLength(a) === Buffer.byteLength(token) && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(token));
  if (same(icalTokenFor(OWNER_ID))) return OWNER_ID;
  for (const r of db.prepare("SELECT id FROM users WHERE status IN ('active','invited')").all() as { id: number }[]) if (same(icalTokenFor(r.id))) return r.id;
  return null;
}

const ownsCalendar = (userId: number, calId: unknown) => !!db.prepare("SELECT 1 FROM calendars WHERE id = ? AND user_id = ?").get(calId, userId);

export function calendarRoutes(app: FastifyInstance) {
  // Privé iCal-feed: abonneer hierop vanuit je telefoonagenda. Beveiligd met een geheim token in de URL.
  app.get<{ Params: { token: string } }>("/ical/:token/agenda.ics", async (req, reply) => {
    const owner = icalOwner(req.params.token);
    if (owner === null) return reply.code(404).send();
    const events = db.prepare(`SELECT e.* FROM events e WHERE ${calendarAccessSql("e")}`).all(owner, owner) as EventRow[];
    reply.header("Content-Type", "text/calendar; charset=utf-8");
    return exportIcs(events, owner === OWNER_ID ? undefined : `Agenda van ${getUser(owner)?.name ?? ""}`.trim());
  });

  app.register(async (api) => {
    api.addHook("preHandler", requireAuth);

    api.get("/api/calendars", async (req) => {
      const me = uid(req);
      defaultCalendarSafe(me);
      const rijen = withSharing("calendar", db.prepare(`SELECT id,name,color,user_id AS ownerId, CASE WHEN user_id=? THEN 'owner' ELSE (SELECT role FROM resource_shares s WHERE s.kind='calendar' AND s.resource_id=c.id AND s.member_id=? AND s.status='accepted') END AS role FROM calendars c WHERE user_id=? OR EXISTS (SELECT 1 FROM resource_shares s WHERE s.kind='calendar' AND s.resource_id=c.id AND s.member_id=? AND s.status='accepted') ORDER BY id`).all(me, me, me, me) as { id: number; ownerId: number }[], me);
      const volgt = volgtVan(rijen.map((c) => c.id));
      // Alleen bekijken, ook voor de eigenaar: elk scherm en elke telefoon snapt dat al.
      return rijen.map((c) => (volgt.has(c.id) ? { ...c, role: "read", volgt: volgt.get(c.id) } : c));
    });

    api.post<{ Body: { name: string; color?: string } }>("/api/calendars", async (req, reply) => {
      if (!req.body?.name) return reply.code(400).send({ error: "Geef de agenda een naam" });
      const r = db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?, ?, ?)").run(req.body.name, req.body.color ?? "#10b981", uid(req));
      plaatsNieuw(req, uid(req), "agenda", Number(r.lastInsertRowid));
      return { id: Number(r.lastInsertRowid) };
    });

    api.patch<{ Params: { id: string }; Body: { name?: string; color?: string } }>("/api/calendars/:id", async (req, reply) => {
      const r = db.prepare("UPDATE calendars SET name = COALESCE(?, name), color = COALESCE(?, color) WHERE id = ? AND user_id = ?").run(req.body?.name ?? null, req.body?.color ?? null, req.params.id, uid(req));
      if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
      return { ok: true };
    });

    api.delete<{ Params: { id: string } }>("/api/calendars/:id", async (req, reply) => {
      const me = uid(req);
      if (!ownsCalendar(me, req.params.id)) return reply.code(404).send({ error: "Niet gevonden" });
      const count = (db.prepare("SELECT COUNT(*) AS n FROM calendars WHERE user_id = ? AND id NOT IN (SELECT calendar_id FROM agenda_volgen)").get(me) as { n: number }).n;
      if (count <= 1 && resourceAccess("calendar", req.params.id, me, true)) return reply.code(400).send({ error: "De laatste agenda kan niet worden verwijderd." });
      stoptVolgen(req.params.id);
      db.prepare("DELETE FROM calendars WHERE id = ? AND user_id = ?").run(req.params.id, me);
      stopDelen("calendar", Number(req.params.id));
      return { ok: true };
    });

    /** Alle (uitgebreide) afspraken binnen een periode. Met `toestel` zonder de agenda's die van die telefoon komen: daar staan ze al. */
    api.get<{ Querystring: { from: string; to: string; q?: string; toestel?: string } }>("/api/events", async (req, reply) => {
      const from = Number(req.query.from), to = Number(req.query.to);
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return reply.code(400).send({ error: "Geef from en to (unix ms)" });
      if (to - from > 400 * 864e5) return reply.code(400).send({ error: "Periode te lang (max. ruim een jaar)" });
      const rows = db.prepare(`SELECT e.* FROM events e WHERE ${calendarAccessSql("e")} AND ((rrule IS NULL AND start < ? AND MAX(end, start + CASE all_day WHEN 1 THEN 86400000 ELSE 1 END) > ?) OR (rrule IS NOT NULL AND start < ?))`).all(uid(req), uid(req), to, from, to) as EventRow[];
      const q = plat(req.query.q), daar = req.query.toestel ? agendasVanTelefoon(uid(req), req.query.toestel) : null;
      return rows
        .filter((e) => !daar?.has(e.calendar_id) && (!q || plat(`${e.title} ${e.location ?? ""} ${e.description ?? ""}`).includes(q)))
        .flatMap((e) => expand(e, from, to))
        .sort((a, b) => a.occurrence_start - b.occurrence_start);
    });

    api.get<{ Params: { id: string } }>("/api/events/:id", async (req, reply) => {
      const e = db.prepare("SELECT * FROM events WHERE id = ?").get(req.params.id) as EventRow | undefined;
      if (e && resourceAccess("calendar", e.calendar_id, uid(req))) reply.header("ETag", revisionTag("event", e.id, e.updated ?? 0));
      return e && resourceAccess("calendar", e.calendar_id, uid(req)) ? { ...e, end: eindVan(e) } : reply.code(404).send({ error: "Niet gevonden" });
    });

    api.post<{ Body: EventInput }>("/api/events", async (req, reply) => {
      const b = req.body;
      const me = uid(req);
      validateRecurrence(b.rrule, b.tz);
      if (!b.title || b.start === undefined || b.end === undefined || b.end < b.start) return reply.code(400).send({ error: "Titel, start en eind zijn verplicht" });
      const cal = b.calendar_id ?? defaultCalendar(me);
      if (!resourceAccess("calendar", cal, me, true)) return reply.code(400).send({ error: "Deze agenda kan je niet wijzigen" });
      const r = db.prepare(`INSERT INTO events (uid, calendar_id, title, description, location, start, end, all_day, tz, rrule, reminder_min, updated, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        crypto.randomUUID(), cal, b.title, b.description ?? null, b.location ?? null, b.start, b.end,
        b.all_day ? 1 : 0, b.all_day ? null : (b.tz ?? "Europe/Amsterdam"), b.rrule || null, b.reminder_min ?? null, Date.now(), resourceOwner("calendar", cal));
      erbij("calendar", cal, [Number(r.lastInsertRowid)], me); noteerAgenda(cal, me);
      return { id: Number(r.lastInsertRowid) };
    });

    api.patch<{ Params: { id: string }; Body: EventInput }>("/api/events/:id", async (req, reply) => {
      const me = uid(req);
      const cur = db.prepare("SELECT * FROM events WHERE id = ?").get(req.params.id) as EventRow | undefined;
      if (!cur || !resourceAccess("calendar", cur.calendar_id, me, true)) return reply.code(404).send({ error: "Niet gevonden" });
      checkRevision(req, revisionTag("event", cur.id, cur.updated ?? 0));
      const b = req.body;
      if (b.calendar_id !== undefined && !resourceAccess("calendar", b.calendar_id, me, true)) return reply.code(400).send({ error: "Deze agenda kan je niet wijzigen" });
      const next = {
        ...cur, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)),
        all_day: b.all_day === undefined ? cur.all_day : b.all_day ? 1 : 0,
        rrule: b.rrule === undefined ? cur.rrule : b.rrule || null,
      };
      if (next.end < next.start) return reply.code(400).send({ error: "Eind moet na start liggen" });
      validateRecurrence(next.rrule, next.tz);
      const updated = Math.max(Date.now(), (cur.updated ?? 0) + 1);
      db.transaction(() => { db.prepare(`UPDATE events SET calendar_id=@calendar_id, title=@title, description=@description, location=@location, start=@start, end=@end,
        all_day=@all_day, tz=@tz, rrule=@rrule, reminder_min=@reminder_min, user_id=@user_id, updated=@updated WHERE id=@id`).run({
        id: cur.id, calendar_id: next.calendar_id, title: next.title, description: next.description, location: next.location, start: next.start, end: next.end,
        all_day: next.all_day, tz: next.tz, rrule: next.rrule, reminder_min: next.reminder_min, user_id: resourceOwner("calendar", next.calendar_id), updated,
      }); eisRuimteVrij(cur.id); if (next.calendar_id !== cur.calendar_id) erbij("calendar", next.calendar_id, [cur.id], me); })();
      reply.header("ETag", revisionTag("event", cur.id, updated)); noteerAgenda(cur.calendar_id, me);
      return { ok: true, updated };
    });

    /** Verwijdert een hele reeks, of met ?occurrence=<ms> alleen één herhaling; met &deel=volgend ook alle keren erna. `was` is om terug te zetten. */
    api.delete<{ Params: { id: string }; Querystring: { occurrence?: string; deel?: string } }>("/api/events/:id", async (req, reply) => {
      const cur = db.prepare("SELECT * FROM events WHERE id = ?").get(req.params.id) as (EventRow & { user_id: number }) | undefined;
      if (!cur || !resourceAccess("calendar", cur.calendar_id, uid(req), true)) return reply.code(404).send({ error: "Niet gevonden" });
      checkRevision(req, revisionTag("event", cur.id, cur.updated ?? 0));
      const keer = cur.rrule && req.query.occurrence ? Number(req.query.occurrence) : undefined, deel = keer === undefined ? "alles" : req.query.deel === "volgend" ? "volgend" : "een";
      if (keer !== undefined && !Number.isSafeInteger(keer)) return reply.code(400).send({ error: "Ongeldig tijdstip" });
      const cancel = deel === "alles" || (deel === "volgend" && keer! <= cur.start) ? cancelGuests(cur, uid(req)) : null, was = verwijderDeel(cur, keer, deel); noteerAgenda(cur.calendar_id, uid(req));
      await cancel?.().catch((e) => console.error("gasten afzeggen:", (e as Error).message));
      return { ok: true, was, ...(cancel ? {} : { occurrenceRemoved: true }) };
    });

    api.post<{ Body: { ics: string; calendar_id?: number } }>("/api/calendar/import", async (req) => {
      const me = uid(req);
      const calendar = req.body.calendar_id ?? defaultCalendar(me);
      if (!resourceAccess("calendar", calendar, me, true)) throw Object.assign(new Error("Deze agenda kan je niet wijzigen"), { statusCode: 403 });
      const na = laatsteAfspraak(), r = importIcs(req.body.ics, calendar, resourceOwner("calendar", calendar)!);
      afsprakenErbij(calendar, na, me); noteerAgenda(calendar, me);
      return r;
    });

    api.get("/api/calendar/export.ics", async (req, reply) => {
      reply.header("Content-Type", "text/calendar; charset=utf-8");
      reply.header("Content-Disposition", 'attachment; filename="agenda.ics"');
      return exportIcs(db.prepare(`SELECT e.* FROM events e WHERE ${calendarAccessSql("e")}`).all(uid(req), uid(req)) as EventRow[]);
    });
  });
}

/** Een nieuwe gebruiker heeft normaal al een agenda; mocht die ontbreken, dan maken we hem (niet op een volger). */
function defaultCalendarSafe(userId: number) {
  try { defaultCalendar(userId); } catch { /* volger of fence: volgende keer */ }
}
