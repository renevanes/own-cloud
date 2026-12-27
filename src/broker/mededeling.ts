/** Mededelingen voor klanten: maken, stoppen en laten zien. */
import crypto from "node:crypto";
import type { Ctx } from "./context.js";
import type { StaffRow } from "./verslag.js";
import { getOrder } from "./db.js";

export class SupportError extends Error { constructor(readonly status: number, message: string) { super(message); } }
type Severity = "info" | "onderhoud" | "storing";
const SEVERITIES: Severity[] = ["info", "onderhoud", "storing"];
export interface AnnouncementRow { id: string; title: string; body: string; severity: Severity; starts_at: number | null; ends_at: number | null; order_ids: string | null; auto: number; created_by: string | null; created_at: number; ended_at: number | null }
export function createAnnouncement(ctx: Ctx, by: StaffRow | null, body: any, auto = false): AnnouncementRow {
  const title = String(body?.title ?? "").trim().slice(0, 140);
  const text = String(body?.body ?? "").trim().slice(0, 5000);
  if (!title || !text) throw new SupportError(400, "Vul een titel en een tekst in");
  const severity = (body?.severity ?? "info") as Severity;
  if (!SEVERITIES.includes(severity)) throw new SupportError(400, "Kies het soort bericht: info, onderhoud of storing");
  const t = (v: unknown) => (v === undefined || v === null || v === "" ? null : typeof v === "number" ? v : Date.parse(String(v)));
  const startsAt = t(body?.startsAt), endsAt = t(body?.endsAt);
  if (Number.isNaN(startsAt) || Number.isNaN(endsAt)) throw new SupportError(400, "De begin- of eindtijd klopt niet");
  if (startsAt && endsAt && endsAt <= startsAt) throw new SupportError(400, "De eindtijd ligt vóór de begintijd");
  let orderIds: string[] | null = null;
  if (body?.audience === "orders" || Array.isArray(body?.orderIds)) {
    orderIds = [...new Set((Array.isArray(body?.orderIds) ? body.orderIds : []).map(String))] as string[];
    if (!orderIds.length) throw new SupportError(400, "Kies voor wie het bericht is");
    const unknown = orderIds.filter((id) => !getOrder(ctx.db, id));
    if (unknown.length) throw new SupportError(400, `Onbekende bestelling: ${unknown.join(", ")}`);
  }
  const id = crypto.randomBytes(8).toString("hex");
  ctx.db.prepare("INSERT INTO announcements (id, title, body, severity, starts_at, ends_at, order_ids, auto, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, title, text, severity, startsAt, endsAt, orderIds ? JSON.stringify(orderIds) : null, auto ? 1 : 0, by?.id ?? null, Date.now());
  return ctx.db.prepare("SELECT * FROM announcements WHERE id = ?").get(id) as AnnouncementRow;
}
export function endAnnouncement(ctx: Ctx, id: string) {
  const r = ctx.db.prepare("UPDATE announcements SET ended_at = ? WHERE id = ? AND ended_at IS NULL").run(Date.now(), id);
  return r.changes > 0;
}
export const announcementActive = (a: AnnouncementRow, now = Date.now()) => !a.ended_at && (!a.starts_at || a.starts_at <= now) && (!a.ends_at || a.ends_at > now);
export function announcementView(a: AnnouncementRow, forStaff = false) {
  const now = Date.now();
  return {
    id: a.id, title: a.title, body: a.body, severity: a.severity, startsAt: a.starts_at, endsAt: a.ends_at,
    auto: !!a.auto, createdAt: a.created_at,
    ...(forStaff ? {
      orderIds: a.order_ids ? JSON.parse(a.order_ids) : null, endedAt: a.ended_at,
      state: a.ended_at || (a.ends_at && a.ends_at <= now) ? "afgelopen" : a.starts_at && a.starts_at > now ? "gepland" : "actief",
    } : {}),
  };
}
/** Actieve berichten voor een klant: voor iedereen, of voor één van zijn bestellingen. */
export function announcementsFor(ctx: Ctx, customerId: string) {
  const mine = new Set((ctx.db.prepare("SELECT id FROM orders WHERE customer_id = ?").all(customerId) as { id: string }[]).map((o) => o.id));
  const rows = ctx.db.prepare("SELECT * FROM announcements WHERE ended_at IS NULL ORDER BY created_at DESC, rowid DESC").all() as AnnouncementRow[];
  return rows.filter((a) => announcementActive(a) && (!a.order_ids || (JSON.parse(a.order_ids) as string[]).some((id) => mine.has(id))));
}
export const DOCUMENT: Record<string, string> = { "Algemene voorwaarden": "algemene voorwaarden", Privacyverklaring: "privacyverklaring", Verwerkersovereenkomst: "verwerkersovereenkomst" };
/** Het bericht bij nieuwe voorwaarden (juridisch.ts). Staat hier omdat de voorwaarden zelf niet vertaald worden. */
export const documentGewijzigd = (titel: string, versie: number, datum: string, samenvatting: string, url: string) => ({
  title: `${titel} gewijzigd`,
  body: `We hebben onze ${DOCUMENT[titel] ?? titel} bijgewerkt (versie ${versie}, ${datum}).${samenvatting ? ` ${samenvatting.replace(/\.?$/, ".")}` : ""} Je leest de nieuwe tekst op ${url}. Heb je vragen, neem dan contact met ons op.`,
});
