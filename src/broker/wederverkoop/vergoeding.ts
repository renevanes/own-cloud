/**
 * Wat de Dienst zelf overhoudt van een betaling: het bedrag min btw en min de geschatte kosten. We leggen het vast op het moment
 * van betalen, zodat een andere kostprijs van later het aandeel van een wederverkoper over oude maanden niet verandert.
 */
import type { Ctx } from "../context.js";
import { getOrder } from "../db.js";
import { fromCents, toCents, vatSplit } from "../invoice.js";
import { plekVan } from "../prijs/kern.js";
import { kostenVan } from "../prijs/kosten.js";

/** In centen, excl. btw; onder nul als er geld bij moet. Null zolang de prijs van een server niet is ingevuld. */
export function overVan(ctx: Ctx, paymentId: string): number | null {
  const al = ctx.db.prepare("SELECT cents FROM betaling_vergoeding WHERE payment_id = ?").get(paymentId) as { cents: number } | undefined;
  if (al) return al.cents;
  const p = ctx.db.prepare("SELECT order_id, amount, covers FROM payments WHERE id = ? AND paid_at IS NOT NULL AND COALESCE(kind, 'first') IN ('first','recurring','settle')").get(paymentId) as { order_id: string; amount: string | null; covers: string | null } | undefined;
  const kosten = p ? kostenVan(ctx, plekVan(ctx, getOrder(ctx.db, p.order_id)!)) : null;
  if (!p || kosten === null) return null;
  // Een achterstand die in een keer is betaald, gaat over meer maanden.
  const maanden = Math.max(1, (JSON.parse(p.covers ?? "[]") as string[]).length);
  const cents = vatSplit(toCents(p.amount ?? "0"), ctx.cfg.vatPercent).excl - kosten * maanden;
  ctx.db.prepare("INSERT OR IGNORE INTO betaling_vergoeding (payment_id, cents) VALUES (?, ?)").run(paymentId, cents);
  return cents;
}

/** Waar een wederverkoper in deelt: nooit minder dan nul. */
export function vergoedingVan(ctx: Ctx, paymentId: string): number | null { const c = overVan(ctx, paymentId); return c === null ? null : Math.max(0, c); }

/** De vergoeding per bundel zoals die nu is, als voorbeeld bij het kiezen van een percentage. */
export const perBundel = (ctx: Ctx) => ctx.cfg.bundles.map((b) => {
  const kosten = kostenVan(ctx, b);
  return { titel: b.title, vergoeding: kosten === null ? null : fromCents(Math.max(0, vatSplit(toCents(b.monthly.value), ctx.cfg.vatPercent).excl - kosten)) };
});
