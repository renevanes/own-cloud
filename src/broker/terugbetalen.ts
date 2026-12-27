/** Terugbetalen via Mollie, en wat er van een betaling nog terug kan. */
import crypto from "node:crypto";
import { fromCents, toCents } from "./bedrag.js";
import type { Ctx } from "./context.js";
import type { PaymentRow } from "./db.js";

/** Wat er van een betaling nog terug kan (centen). */
export function refundLeft(ctx: Ctx, p: PaymentRow) {
  const terug = (ctx.db.prepare("SELECT COALESCE(SUM(CAST(ROUND(CAST(amount AS REAL) * 100) AS INTEGER)), 0) AS c FROM refunds WHERE payment_id = ? AND COALESCE(status, '') NOT IN ('failed','canceled')").get(p.id) as { c: number }).c;
  return toCents(p.amount ?? "0") - terug;
}

/** Terugbetalen via Mollie en vastleggen. Zonder `cents`: alles wat nog kan. */
export async function refundPayment(ctx: Ctx, p: PaymentRow, opts: { cents?: number; description: string; staffId?: string | null; key?: string }) {
  const value = fromCents(opts.cents ?? refundLeft(ctx, p));
  const r = await ctx.apis.mollie.createRefund(p.id, { amount: { currency: "EUR", value }, description: opts.description }, opts.key);
  const id = String(r?.id ?? `re_local_${crypto.randomBytes(4).toString("hex")}`);
  ctx.db.prepare("INSERT INTO refunds (id, payment_id, order_id, amount, status, description, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, p.id, p.order_id, value, r?.status ?? null, opts.description, opts.staffId ?? null, Date.now());
  return { id, amount: value, status: (r?.status ?? null) as string | null };
}
