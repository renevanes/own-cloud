/**
 * Een afspraak die zich herhaalt, voor een deel wijzigen of weghalen: alleen deze keer, deze en alle volgende, of de hele reeks.
 *
 * Een losse keer krijgt de uid van de reeks met "#" en het tijdstip van die keer erachter (net als bij het inlezen van een .ics);
 * telefoons en agendaprogramma's zien hem zo als uitzondering op de reeks. Bij "deze en volgende" stopt de oude reeks en begint er een nieuwe.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { noteerAgenda } from "../machtigen/agenda.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { checkRevision, revisionTag } from "../security/preconditions.js";
import { metRuimtes, ruimteMee, ruimtesTerug } from "./samen.js";
import { expand, utcToWall, validateRecurrence, wallToUtc, type EventRow } from "./recurrence.js";
import { resourceAccess, resourceOwner } from "../delen/toegang.js";

type Rij = EventRow & { user_id: number };
export const DELEN = ["een", "volgend", "alles"] as const;
export type Deel = (typeof DELEN)[number];
const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
const zoneVan = (e: { all_day: number; tz: string | null }) => (e.all_day ? "UTC" : e.tz || "Europe/Amsterdam");
const stempel = (ms: number, dag: boolean) => { const s = new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); return dag ? s.slice(0, 8) : s; };
const zonderEind = (rrule: string) => rrule.replace(/^RRULE:/, "").split(";").filter((d) => !/^(UNTIL|COUNT)=/i.test(d)).join(";");
const volgendeRevisie = (e: Rij) => Math.max(Date.now(), (e.updated ?? 0) + 1);
/** De losse keren van deze reeks, met het tijdstip waar ze voor in de plaats kwamen. */
const losse = (e: Rij) => (db.prepare("SELECT id, uid FROM events WHERE user_id = ? AND substr(uid, 1, ?) = ?").all(e.user_id, e.uid.length + 1, `${e.uid}#`) as { id: number; uid: string }[]).map((l) => ({ id: l.id, keer: Number(l.uid.slice(e.uid.length + 1)) }));

function eisKeer(e: Rij, keer: number) {
  if (!e.rrule || !expand(e, keer - 1, keer + 1).some((o) => o.occurrence_start === keer)) throw fout("Deze keer staat niet meer in je agenda. Open de afspraak opnieuw.", 409);
}
/** De reeks loopt tot vlak voor `keer`. */
function kortIn(e: Rij, keer: number) {
  const ex = (JSON.parse(e.exdates) as number[]).filter((x) => x < keer);
  db.prepare("UPDATE events SET rrule = ?, exdates = ?, updated = ? WHERE id = ?").run(`${zonderEind(e.rrule!)};UNTIL=${stempel(e.all_day ? keer - 864e5 : keer - 1000, !!e.all_day)}`, JSON.stringify(ex), volgendeRevisie(e), e.id);
}

/** Alles wat bij deze verwijdering verandert, zoals het was: om het terug te kunnen zetten. */
export function verwijderDeel(e: Rij, keer: number | undefined, deel: Deel): Rij[] {
  const rij = db.prepare("SELECT * FROM events WHERE id = ?"), was = [metRuimtes(e)];
  db.transaction(() => {
    if (keer !== undefined && e.rrule && deel === "een") { db.prepare("UPDATE events SET exdates = ?, updated = ? WHERE id = ?").run(JSON.stringify([...(JSON.parse(e.exdates) as number[]), keer]), volgendeRevisie(e), e.id); return; }
    const vanaf = keer !== undefined && deel === "volgend" && keer > e.start ? keer : -Infinity;
    for (const l of e.rrule ? losse(e) : []) if (l.keer >= vanaf) { was.push(metRuimtes(rij.get(l.id) as Rij)); db.prepare("DELETE FROM events WHERE id = ?").run(l.id); }
    // Een losse keer weg: de reeks telt als gewijzigd, zodat een telefoon het merkt.
    if (e.uid.includes("#")) db.prepare("UPDATE events SET updated = MAX(?, updated + 1) WHERE user_id = ? AND uid = ?").run(Date.now(), e.user_id, e.uid.split("#")[0]);
    if (vanaf === -Infinity) db.prepare("DELETE FROM events WHERE id = ?").run(e.id); else kortIn(e, vanaf);
  })();
  return was;
}
const KOLOMMEN = ["uid", "calendar_id", "title", "description", "location", "start", "end", "all_day", "tz", "rrule", "exdates", "reminder_min", "user_id"] as const;
const schrijf = (r: Pick<Rij, (typeof KOLOMMEN)[number]>) => Number((db.prepare(`INSERT INTO events (${KOLOMMEN.join(",")},updated) VALUES (${KOLOMMEN.map((k) => `@${k}`).join(",")},@updated)
  ON CONFLICT(user_id, uid) DO UPDATE SET ${KOLOMMEN.map((k) => `${k}=excluded.${k}`).join(",")},updated=excluded.updated RETURNING id`).get({ ...Object.fromEntries(KOLOMMEN.map((k) => [k, r[k]])), updated: Date.now() }) as { id: number }).id);

interface Invoer { calendar_id: number; title: string; description?: string | null; location?: string | null; start: number; end: number; all_day: boolean; tz?: string | null; rrule?: string | null; reminder_min?: number | null; occurrence: number; deel: Deel }
/** Geeft het nummer van de afspraak met de nieuwe gegevens. */
function wijzig(e: Rij, b: Invoer): number {
  const eigenaar = resourceOwner("calendar", b.calendar_id)!, nieuw = {
    calendar_id: b.calendar_id, title: b.title, description: b.description ?? null, location: b.location ?? null, all_day: Number(b.all_day),
    tz: b.all_day ? null : (b.tz ?? e.tz ?? "Europe/Amsterdam"), reminder_min: b.reminder_min ?? null, user_id: eigenaar,
  };
  if (b.deel === "een") {
    db.prepare("UPDATE events SET exdates = ?, updated = ? WHERE id = ?").run(JSON.stringify([...(JSON.parse(e.exdates) as number[]), b.occurrence]), volgendeRevisie(e), e.id);
    // Zijn er gasten, dan wordt het een afspraak op zichzelf: gasten nodig je uit voor een hele afspraak.
    return schrijf({ ...nieuw, uid: eigenaar === e.user_id && !db.prepare("SELECT 1 FROM event_guests WHERE event_id = ?").get(e.id) ? `${e.uid}#${b.occurrence}` : crypto.randomUUID(), start: b.start, end: b.end, rrule: null, exdates: "[]" });
  }
  // Alles schuift op de wandklok evenveel op als deze keer: zo blijft 9 uur ook na de zomertijd 9 uur.
  const van = zoneVan(e), naar = zoneVan(nieuw), verschil = utcToWall(b.start, naar) - utcToWall(b.occurrence, van), duur = utcToWall(b.end, naar) - utcToWall(b.start, naar);
  const schuif = (ms: number) => wallToUtc(utcToWall(ms, van) + verschil, naar), ex = JSON.parse(e.exdates) as number[];
  if (b.deel === "volgend" && b.occurrence > e.start) {
    let rrule = b.rrule || null;
    const samen = /(?:^|;)COUNT=(\d+)/i.exec(rrule ?? "");
    if (rrule && samen && rrule === e.rrule) rrule = `${zonderEind(rrule)};COUNT=${Math.max(1, Number(samen[1]) - expand({ ...e, exdates: "[]" }, e.start - 1, b.occurrence).filter((o) => o.occurrence_start < b.occurrence).length)}`;
    for (const l of losse(e)) if (l.keer >= b.occurrence) db.prepare("UPDATE events SET uid = ? WHERE id = ?").run(crypto.randomUUID(), l.id);
    kortIn(e, b.occurrence);
    return schrijf({ ...nieuw, uid: crypto.randomUUID(), start: b.start, end: b.end, rrule, exdates: JSON.stringify(ex.filter((x) => x > b.occurrence).map(schuif)) });
  }
  const start = schuif(e.start), end = wallToUtc(utcToWall(start, naar) + duur, naar);
  if (start !== e.start || eigenaar !== e.user_id) for (const l of losse(e)) db.prepare("UPDATE events SET uid = ?, user_id = ?, calendar_id = ? WHERE id = ?").run(`${e.uid}#${schuif(l.keer)}`, eigenaar, b.calendar_id, l.id);
  db.prepare(`UPDATE events SET calendar_id=@calendar_id, title=@title, description=@description, location=@location, start=@start, end=@end, all_day=@all_day, tz=@tz, rrule=@rrule, exdates=@exdates, reminder_min=@reminder_min, user_id=@user_id, updated=@updated WHERE id=@id`)
    .run({ ...nieuw, start, end, rrule: b.rrule || null, exdates: JSON.stringify(ex.map(schuif)), updated: volgendeRevisie(e), id: e.id });
  return e.id;
}

const tekst = (n: number) => ({ anyOf: [string(n), { type: "null" }] }), tijd = integer(-8.64e15, 8.64e15);
export function reeksRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.post<{ Params: { id: string }; Body: Invoer }>("/api/events/:id/reeks", { schema: { body: object({
    calendar_id: integer(1), title: { type: "string", minLength: 1, maxLength: 10_000 }, description: tekst(1_000_000), location: tekst(10_000), start: tijd, end: tijd, all_day: { type: "boolean" }, tz: tekst(100), rrule: tekst(1000),
    reminder_min: { anyOf: [integer(0), { type: "null" }] }, occurrence: tijd, deel: { enum: DELEN },
  }, ["calendar_id", "title", "start", "end", "all_day", "occurrence", "deel"]) } }, async (req) => {
    const me = uid(req), b = req.body, e = db.prepare("SELECT * FROM events WHERE id = ?").get(req.params.id) as Rij | undefined;
    if (!e || !resourceAccess("calendar", e.calendar_id, me, true)) throw fout("Niet gevonden", 404);
    checkRevision(req, revisionTag("event", e.id, e.updated ?? 0));
    if (!resourceAccess("calendar", b.calendar_id, me, true)) throw fout("Deze agenda kan je niet wijzigen");
    if (b.end < b.start) throw fout("Eind moet na start liggen");
    validateRecurrence(b.rrule, b.tz); eisKeer(e, b.occurrence);
    noteerAgenda(e.calendar_id, me);
    return { ok: true, id: db.transaction(() => { const id = wijzig(e, b); ruimteMee(e.id, id); return id; })() };
  });
  /** Zet terug wat DELETE teruggaf (`was`). Alleen in agenda's waarin je mag schrijven, en op dezelfde uid, dus nooit dubbel. */
  app.post<{ Body: { was: Rij[] } }>("/api/events/terug", { schema: { body: object({ was: { type: "array", minItems: 1, maxItems: 1000, items: { type: "object" } } }, ["was"]) } }, async (req) => {
    const me = uid(req);
    db.transaction(() => {
      for (const r of req.body.was) {
        if (!Number.isInteger(r.calendar_id) || !resourceAccess("calendar", r.calendar_id, me, true)) throw fout("Deze agenda kan je niet wijzigen", 403);
        const ex = JSON.parse(String(r.exdates || "[]")) as unknown;
        if (typeof r.uid !== "string" || !r.uid || r.uid.length > 1000 || typeof r.title !== "string" || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end) || r.end < r.start || !Array.isArray(ex) || !ex.every(Number.isSafeInteger)) throw fout("Terugzetten lukt niet");
        validateRecurrence(r.rrule, r.tz);
        const s = (v: unknown) => (typeof v === "string" ? v : null);
        ruimtesTerug(schrijf({ uid: r.uid, calendar_id: r.calendar_id, title: r.title, description: s(r.description), location: s(r.location), start: r.start, end: r.end, all_day: r.all_day ? 1 : 0, tz: s(r.tz), rrule: s(r.rrule), exdates: JSON.stringify(ex), reminder_min: Number.isInteger(r.reminder_min) ? r.reminder_min : null, user_id: resourceOwner("calendar", r.calendar_id)! }), (r as { ruimtes?: unknown }).ruimtes, me);
      }
    })();
    for (const k of new Set(req.body.was.map((r) => r.calendar_id))) noteerAgenda(k, me);
    return { ok: true };
  });
}
