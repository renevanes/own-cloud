/**
 * Hulpvragen met meer mensen: wie pakt het op, wat gaat voor, notities die de klant niet ziet, vaste antwoorden, en wat de
 * klant van de hulp vond. Het gesprek met de klant zelf staat in support.ts.
 */
import crypto from "node:crypto";
import type { Ctx } from "../context.js";
import { antwoordVoor } from "../gereed.js";
import { can } from "../staff.js";
import type { TicketRow } from "../support.js";
import { UserError } from "../fout.js";
import { todayNl } from "../dag.js";
import { getStaff, type StaffRow } from "../verslag.js";
import { getAfspraken } from "../afspraken.js";

export const VOORRANG = ["hoog", "gewoon", "laag"] as const;
export type Voorrang = (typeof VOORRANG)[number];
export type Oordeel = "goed" | "slecht";
interface WerkRow { ticket_id: string; staff_id: string | null; voorrang: Voorrang; oordeel: Oordeel | null; oordeel_at: number | null }

const werkVan = (ctx: Ctx, ticketId: string) => ctx.db.prepare("SELECT * FROM ticket_werk WHERE ticket_id = ?").get(ticketId) as WerkRow | undefined;
const naam = (ctx: Ctx, id: string | null) => { const s = id ? getStaff(ctx, id) : undefined; return s ? { id: s.id, naam: s.name || s.email } : null; };

/** Wat er bij een hulpvraag hoort voor medewerkers. Een vertrokken medewerker telt als "van niemand". */
export function werkView(ctx: Ctx, t: TicketRow) {
  const w = werkVan(ctx, t.id);
  return { van: naam(ctx, w?.staff_id ?? null), voorrang: w?.voorrang ?? "gewoon", oordeel: w?.oordeel ?? null, uiterlijk: t.status === "open" ? antwoordVoor(t.updated_at, getAfspraken(ctx).antwoordDagen) : null };
}
export const werkNotities = (ctx: Ctx, ticketId: string) =>
  (ctx.db.prepare("SELECT id, staff_id, body, at FROM ticket_notities WHERE ticket_id = ? ORDER BY id").all(ticketId) as { id: number; staff_id: string | null; body: string; at: number }[])
    .map((n) => ({ id: n.id, door: naam(ctx, n.staff_id)?.naam ?? null, body: n.body, at: n.at }));

/** Wie een hulpvraag kan oppakken. */
export const helpers = (ctx: Ctx) => (ctx.db.prepare("SELECT * FROM staff ORDER BY COALESCE(name, email) COLLATE NOCASE").all() as StaffRow[]).filter((s) => can(s.role, "tickets")).map((s) => ({ id: s.id, naam: s.name || s.email }));

export function zetWerk(ctx: Ctx, t: TicketRow, body: any) {
  const cur = werkVan(ctx, t.id);
  let staffId = cur?.staff_id ?? null, voorrang: Voorrang = cur?.voorrang ?? "gewoon";
  if (body?.van !== undefined) {
    staffId = body.van ? String(body.van) : null;
    if (staffId && !helpers(ctx).some((s) => s.id === staffId)) throw new UserError(400, "Deze medewerker kan geen hulpvragen beantwoorden");
  }
  if (body?.voorrang !== undefined) {
    if (!VOORRANG.includes(body.voorrang)) throw new UserError(400, "Kies hoog, gewoon of laag");
    voorrang = body.voorrang;
  }
  ctx.db.prepare("INSERT INTO ticket_werk (ticket_id, staff_id, voorrang) VALUES (?, ?, ?) ON CONFLICT(ticket_id) DO UPDATE SET staff_id = excluded.staff_id, voorrang = excluded.voorrang").run(t.id, staffId, voorrang);
  return { van: staffId, voorrang };
}
/** Wie als eerste antwoordt op een vraag van niemand, pakt hem daarmee op. */
export function pakOp(ctx: Ctx, t: TicketRow, s: StaffRow) {
  if (!naam(ctx, werkVan(ctx, t.id)?.staff_id ?? null)) zetWerk(ctx, t, { van: s.id });
}
export function werkNotitie(ctx: Ctx, t: TicketRow, s: StaffRow, body: unknown) {
  const tekst = String(body ?? "").trim().slice(0, 5000);
  if (!tekst) throw new UserError(400, "Schrijf eerst je notitie");
  ctx.db.prepare("INSERT INTO ticket_notities (ticket_id, staff_id, body, at) VALUES (?, ?, ?, ?)").run(t.id, s.id, tekst, Date.now());
}

// ───────── Vaste antwoorden ─────────

export const antwoorden = (ctx: Ctx) => ctx.db.prepare("SELECT id, titel, tekst FROM vaste_antwoorden ORDER BY titel COLLATE NOCASE").all() as { id: string; titel: string; tekst: string }[];
export function bewaarAntwoord(ctx: Ctx, body: any, id?: string) {
  const titel = String(body?.titel ?? "").trim().slice(0, 80), tekst = String(body?.tekst ?? "").trim().slice(0, 5000);
  if (!titel || !tekst) throw new UserError(400, "Vul een titel en een tekst in");
  if (id && !ctx.db.prepare("SELECT 1 FROM vaste_antwoorden WHERE id = ?").get(id)) throw new UserError(404, "Dit antwoord bestaat niet");
  const doel = id ?? crypto.randomBytes(6).toString("hex");
  ctx.db.prepare("INSERT INTO vaste_antwoorden (id, titel, tekst, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET titel = excluded.titel, tekst = excluded.tekst, updated_at = excluded.updated_at").run(doel, titel, tekst, Date.now());
  return doel;
}
export function wisAntwoord(ctx: Ctx, id: string) {
  if (!ctx.db.prepare("DELETE FROM vaste_antwoorden WHERE id = ?").run(id).changes) throw new UserError(404, "Dit antwoord bestaat niet");
}

// ───────── Wat vond de klant ervan ─────────

/** Het bewijs in de link van de mail: alleen wie de mail kreeg, kan over deze vraag oordelen. */
const bewijs = (ctx: Ctx, ticketId: string) => ctx.secrets.hmac(`oordeel:${ticketId}`).slice(0, 32);
export const oordeelLink = (ctx: Ctx, ticketId: string) => `${ctx.cfg.publicUrl}/oordeel/${ticketId}/${bewijs(ctx, ticketId)}`;
export function oordeelTicket(ctx: Ctx, id: string, code: string): TicketRow | null {
  const want = Buffer.from(bewijs(ctx, id)), got = Buffer.from(String(code));
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return (ctx.db.prepare("SELECT * FROM tickets WHERE id = ?").get(id) as TicketRow | undefined) ?? null;
}
export function zetOordeel(ctx: Ctx, t: TicketRow, oordeel: Oordeel, now = Date.now()) {
  ctx.db.prepare("INSERT INTO ticket_werk (ticket_id, oordeel, oordeel_at) VALUES (?, ?, ?) ON CONFLICT(ticket_id) DO UPDATE SET oordeel = excluded.oordeel, oordeel_at = excluded.oordeel_at").run(t.id, oordeel, now);
}

// ───────── Cijfers ─────────

export function hulpCijfers(ctx: Ctx, dagen = 90, now = Date.now()) {
  const afspraak = getAfspraken(ctx).antwoordDagen;
  const rows = ctx.db.prepare(`SELECT t.id, t.created_at, w.oordeel, (SELECT MIN(m.at) FROM ticket_messages m WHERE m.ticket_id = t.id AND m.author = 'staff') AS eerste
    FROM tickets t LEFT JOIN ticket_werk w ON w.ticket_id = t.id WHERE t.created_at > ?`).all(now - dagen * 86400_000) as { id: string; created_at: number; oordeel: Oordeel | null; eerste: number | null }[];
  const beantwoord = rows.filter((r) => r.eerste !== null), duur = beantwoord.map((r) => r.eerste! - r.created_at).sort((a, b) => a - b);
  const opTijd = beantwoord.filter((r) => todayNl(new Date(r.eerste!)) <= antwoordVoor(r.created_at, afspraak)).length;
  const oordelen = rows.filter((r) => r.oordeel);
  return {
    dagen, vragen: rows.length, beantwoord: beantwoord.length, afspraak,
    /** De middelste wachttijd tot het eerste antwoord: één vergeten vraag trekt die niet scheef. */
    wachtMs: duur.length ? duur[Math.floor((duur.length - 1) / 2)] : null,
    opTijdPct: beantwoord.length ? Math.floor((opTijd / beantwoord.length) * 100) : null,
    oordelen: oordelen.length, goedPct: oordelen.length ? Math.round((oordelen.filter((r) => r.oordeel === "goed").length / oordelen.length) * 100) : null,
  };
}
