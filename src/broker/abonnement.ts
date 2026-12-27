/** Wat een abonnement kost, hoe het heet en het vastleggen van een betaling. */
import type { OrderRow } from "./db.js";
import type { Bundle } from "./config.js";
import { fromCents, toCents } from "./bedrag.js";
import type { Ctx } from "./context.js";

export const short = (o: OrderRow) => o.id.slice(0, 8);
export const subscriptionDescription = (title: string, o: OrderRow) => `Eigen Cloud ${title} — ${o.domain} (${short(o)})`;
/** Maandbedrag: bundelprijs + aantal extra gebruikers × prijs per extra gebruiker. */
export function amountFor(b: Bundle, extraUsers: number) {
  return fromCents(toCents(b.monthly.value) + extraUsers * toCents(b.extraUserMonthly?.value ?? "0"));
}
/** Waar de klant na het betalen terugkomt (betaald.ts). `soort`: welke betaling het was, zodat de tekst klopt. */
export const betaaldUrl = (ctx: Ctx, orderId: string, soort: "first" | "mandate" | "settle" | "klus") => `${ctx.cfg.publicUrl}/betaald?order=${orderId}&soort=${soort}`;
export function recordPayment(ctx: Ctx, o: OrderRow, p: any, kind: "mandate" | "settle" | "klus", covers?: string[]) {
  ctx.db.prepare(`INSERT INTO payments (id, order_id, status, sequence_type, subscription_id, amount, updated_at, kind, description, created_at, covers)
    VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
    .run(p.id, o.id, p.status ?? "open", p.sequenceType ?? null, p.amount?.value ?? null, Date.now(), kind, p.description ?? null, Date.now(), covers ? JSON.stringify(covers) : null);
}
