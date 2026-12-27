/**
 * Clouds die de aanbieder beheert. De klant zet zijn cloud zelf op in de app en heeft als enige de herstelsleutel (keuze van Rene,
 * 27-12-2026). Daarna let de aanbieder op de techniek en lost storingen op. Hij krijgt daar geen sleutel bij: hij kan bij de servers
 * eromheen, en meekijken in de cloud kan alleen als de klant dat toestaat.
 */
import type { Ctx } from "../context.js";
import { type OrderRow, event, getSetting, orderState, patchState } from "../db.js";
import { UserError } from "../fout.js";
import { trySend } from "../mail.js";
import { isApart, nietApart } from "../apart/soort.js";

/** Kunnen klanten hiervoor kiezen? Staat aan tot de aanbieder het uitzet; wie het al koos, houdt het. */
export const beheerAan = (ctx: Ctx) => getSetting<{ aan: boolean }>(ctx.db, "beheerd")?.aan ?? true;
export const isBeheerd = (o: Pick<OrderRow, "bundle" | "state">) => !isApart(o) && orderState(o as OrderRow).beheerd === true;

/** Wat iemand op de wachtlijst koos. */
export const eerderGekozen = (ctx: Ctx, email: string) =>
  ctx.db.prepare("SELECT hoe FROM wachtlijst WHERE email = ?").pluck().get(email.toLowerCase()) as "beheerd" | "zelf" | undefined;
/** Bij een nieuwe bestelling: wat de app meestuurt, en anders wat er op de wachtlijst staat. */
export const bijBestellen = (ctx: Ctx, email: string, keuze: unknown) =>
  (beheerAan(ctx) && (typeof keuze === "boolean" ? keuze : eerderGekozen(ctx, email) === "beheerd") ? { beheerd: true } : {});

export function zetBeheerd(ctx: Ctx, o: OrderRow, aan: unknown, door: string) {
  nietApart(o);
  if (typeof aan !== "boolean") throw new UserError(400, "Kies wie de cloud beheert");
  if (o.status === "cancelled") throw new UserError(409, "Deze cloud is opgezegd");
  if (isBeheerd(o) === aan) return false;
  patchState(ctx.db, o.id, { beheerd: aan });
  event(ctx.db, o.id, aan ? "beheer-aan" : "beheer-uit", { door });
  return true;
}
/** De klant kiest het zelf in de app. De aanbieder krijgt bericht, want voor hem verandert er dan werk. */
export async function klantKiestBeheer(ctx: Ctx, o: OrderRow, aan: unknown) {
  if (aan === true && !beheerAan(ctx)) throw new UserError(409, "Je aanbieder beheert nu geen clouds voor klanten");
  if (zetBeheerd(ctx, o, aan, "klant")) await trySend(ctx.mail, ctx.cfg.adminEmail, `${aan ? "Beheer gevraagd" : "Beheer gestopt"}: ${o.domain}`, aan
    ? `De klant van ${o.domain} laat zijn cloud vanaf nu door jullie beheren. Zie ${ctx.cfg.publicUrl}/beheer/#/klant/${o.id}`
    : `De klant van ${o.domain} beheert zijn cloud vanaf nu zelf. Zie ${ctx.cfg.publicUrl}/beheer/#/klant/${o.id}`);
  return { aan };
}
/** Voor de app van de klant; niets als er niets te kiezen of te vertellen is. */
export const beheerView = (ctx: Ctx, o: OrderRow) => {
  const aan = isBeheerd(o), kan = !isApart(o) && beheerAan(ctx);
  return aan || kan ? { beheer: { aan, kan } } : {};
};

// ───────── Onderweg ─────────

const DAG = 86400_000;
/** Zoveel dagen blijft een bestelling zonder betaling in beeld; daarna is iemand waarschijnlijk afgehaakt. */
const AFGEHAAKT = 30;
const STAP: Partial<Record<OrderRow["status"], string>> = {
  awaiting_payment: "Heeft besteld, nog niet betaald", paid: "Betaald, wordt klaargezet", provisioning: "Betaald, wordt klaargezet",
  failed: "Klaarzetten is mislukt", ready: "Alles staat klaar, nog niet gestart",
};
export interface Onderweg { id: string; soort: "wachtlijst" | "klant"; naam: string; sub: string; uitleg: string; sinds: number }

/** Wie zijn cloud door de aanbieder laat beheren en nog niet draait, met waar hij is gebleven. Zo zie je wie hulp kan gebruiken. */
export function onderweg(ctx: Ctx, metWachtlijst: boolean, nu = Date.now()): Onderweg[] {
  const rijen = ctx.db.prepare(`SELECT o.*, c.email FROM orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN health h ON h.order_id = o.id
    WHERE o.status IN ('awaiting_payment','paid','provisioning','failed','ready') AND h.order_id IS NULL AND json_extract(o.state, '$.beheerd') = 1
      AND (o.status <> 'awaiting_payment' OR (o.created_at > ? AND NOT EXISTS (SELECT 1 FROM orders x WHERE x.customer_id = o.customer_id AND x.id <> o.id AND x.status <> 'cancelled' AND (x.paid_at IS NOT NULL OR x.created_at > o.created_at))))
    ORDER BY COALESCE(o.paid_at, o.created_at)`).all(nu - AFGEHAAKT * DAG) as (OrderRow & { email: string })[];
  const klanten = rijen.filter((o) => !isApart(o)).map((o): Onderweg => ({ id: o.id, soort: "klant", naam: o.domain, sub: o.email, uitleg: STAP[o.status]!, sinds: o.paid_at ?? o.created_at }));
  if (!metWachtlijst) return klanten;
  const toegelaten = ctx.db.prepare(`SELECT w.id, w.naam, w.email, w.besluit_at FROM wachtlijst w WHERE w.stand = 'toegelaten' AND w.hoe = 'beheerd'
    AND NOT EXISTS (SELECT 1 FROM orders o JOIN customers c ON c.id = o.customer_id WHERE c.email = w.email AND (o.paid_at IS NOT NULL OR (o.status = 'awaiting_payment' AND o.created_at > ?)))
    ORDER BY w.besluit_at`).all(nu - AFGEHAAKT * DAG) as { id: string; naam: string; email: string; besluit_at: number }[];
  return [...klanten, ...toegelaten.map((w): Onderweg => ({ id: w.id, soort: "wachtlijst", naam: w.naam, sub: w.email, uitleg: "Toegelaten, nog niet besteld", sinds: w.besluit_at }))];
}
