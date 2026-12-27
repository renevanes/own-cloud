/**
 * De maandelijkse incasso als die niet vanzelf gaat. Hoe Mollie werkt (docs.mollie.com/payments/recurring, nagekeken 27-12-2026):
 * - een mislukte incasso probeert Mollie zelf nog een paar keer, ongeveer elke dag. Al die pogingen zijn samen één maand;
 * - lukt geen enkele poging, of klopt de rekening niet meer, dan stopt Mollie het hele abonnement. Er wordt dan nooit meer iets
 *   afgeschreven, en daar komt geen bericht van. Daarom kijkt de Dienst het elke dag zelf na en maakt hij een nieuw abonnement
 *   zodra de klant heeft betaald of een nieuwe betaalmethode heeft gekozen.
 */
import { ApiError } from "./aanroep.js";
import { subscriptionDescription } from "./abonnement.js";
import { isApart } from "./apart/soort.js";
import { type Ctx, addMonths, bundleOf, withLock } from "./context.js";
import { todayNl } from "./dag.js";
import { type OrderRow, type PaymentRow, event, getCustomer, getOrder, orderState, patchState, setStatus } from "./db.js";
import { mailKlant, trySend } from "./mail.js";

export const MISLUKT = ["failed", "canceled", "expired", "charged_back"];
const DAG = 86400_000;
/** Pogingen binnen zoveel dagen na de eerste horen bij dezelfde maand. */
const ZELFDE_MAAND = 20 * DAG;
const toen = (p: PaymentRow) => p.created_at ?? p.updated_at;

/** De incasso's per maand, elk met alle pogingen. Na een geslaagde poging begint er een nieuwe maand. */
function maanden(ctx: Ctx, orderId: string): PaymentRow[][] {
  const uit: PaymentRow[][] = [];
  for (const p of ctx.db.prepare("SELECT * FROM payments WHERE order_id = ? AND kind = 'recurring' ORDER BY COALESCE(created_at, updated_at), rowid").all(orderId) as PaymentRow[]) {
    const m = uit.at(-1);
    if (m && m[0].subscription_id === p.subscription_id && toen(p) - toen(m[0]) < ZELFDE_MAAND && !m.some((x) => x.status === "paid")) m.push(p);
    else uit.push([p]);
  }
  return uit;
}
const isBetaald = (m: PaymentRow[]) => m.some((p) => p.status === "paid" || p.settled_by);

/** Wat nog betaald moet worden: van elke onbetaalde maand de laatste poging, en wat er is teruggeboekt. */
export function openstaand(ctx: Ctx, orderId: string): PaymentRow[] {
  const mis = maanden(ctx, orderId).filter((m) => !isBetaald(m)).flatMap((m) => m.filter((p) => MISLUKT.includes(p.status)).slice(-1));
  const terug = ctx.db.prepare("SELECT * FROM payments WHERE order_id = ? AND settled_by IS NULL AND kind IN ('first','settle') AND status = 'charged_back'").all(orderId) as PaymentRow[];
  return [...terug, ...mis].sort((a, b) => toen(a) - toen(b));
}

/** De maand waar deze betaling bij hoort; een teruggeboekte eerste of achterstallige betaling staat op zichzelf. */
function maandVan(ctx: Ctx, orderId: string, id: string): PaymentRow[] {
  const m = maanden(ctx, orderId).find((x) => x.some((p) => p.id === id));
  return m ?? (ctx.db.prepare("SELECT * FROM payments WHERE id = ?").all(id) as PaymentRow[]);
}

/**
 * Deze maanden zijn alsnog betaald, met betaling `door` (of met de hand). Geeft terug wat er intussen al betaald bleek te zijn:
 * de klant rekende zelf af terwijl Mollie het nog eens probeerde.
 */
export function boekAf(ctx: Ctx, orderId: string, ids: string[], door: string): PaymentRow[] {
  const dubbel: PaymentRow[] = [];
  for (const id of ids) {
    const m = maandVan(ctx, orderId, id), p = m.find((x) => x.id === id);
    if (!p) continue;
    if (m.some((x) => x.status === "paid" || (x.settled_by && x.settled_by !== door))) { dubbel.push(p); continue; }
    for (const x of m) ctx.db.prepare("UPDATE payments SET settled_by = ? WHERE id = ? AND settled_by IS NULL").run(door, x.id);
  }
  return dubbel;
}

/** Is deze maand al op een andere manier betaald? Dan is deze geslaagde incasso er een te veel (ook als hij zelf eerst was mislukt). */
export const alBetaald = (ctx: Ctx, orderId: string, id: string) => maandVan(ctx, orderId, id).some((p) => !!p.settled_by);

/** Sinds wanneer er niets meer wordt afgeschreven, of null als de incasso gewoon loopt. */
export const incassoStil = (o: OrderRow): string | null => orderState<{ incassoStil?: string }>(o).incassoStil ?? null;

/** De stand die hoort bij een lopende bestelling: pas "klaar" als er niets openstaat en er weer wordt afgeschreven. */
export function betaalStand(ctx: Ctx, o: OrderRow) {
  if (openstaand(ctx, o.id).length || incassoStil(o)) return "payment_problem" as const;
  return o.kit_enc || isApart(o) ? "ready" as const : "provisioning" as const;
}
/** Na een betaling: weer "klaar" als alles in orde is. */
export function weerInOrde(ctx: Ctx, orderId: string) {
  const o = getOrder(ctx.db, orderId)!;
  if (o.status !== "payment_problem") return;
  const s = betaalStand(ctx, o);
  if (s !== "payment_problem") setStatus(ctx.db, o.id, s);
}

// ───────── Is Mollie gestopt? ─────────

const LOOPT = ["ready", "payment_problem"];
/** Het abonnement zoals Mollie het kent; null als het er niet (meer) is. */
async function bijMollie(ctx: Ctx, o: OrderRow): Promise<{ status?: string } | null> {
  try { return await ctx.apis.mollie.getSubscription(getCustomer(ctx.db, o.customer_id)!.mollie_customer_id!, o.mollie_subscription_id!); }
  catch (e) { if (e instanceof ApiError && (e.status === 404 || e.status === 410)) return null; throw e; }
}

/** Nakijken of Mollie nog afschrijft (binnen het slot van de bestelling). */
export async function kijkNa(ctx: Ctx, orderId: string) {
  const o = getOrder(ctx.db, orderId)!, klant = getCustomer(ctx.db, o.customer_id)!;
  if (!LOOPT.includes(o.status) || !o.mollie_subscription_id || !klant.mollie_customer_id) return;
  const sub = await bijMollie(ctx, o);
  patchState(ctx.db, o.id, { incassoGezien: todayNl() });
  if (["active", "pending"].includes(sub?.status ?? "") || incassoStil(o)) return;
  patchState(ctx.db, o.id, { incassoStil: todayNl() });
  event(ctx.db, o.id, "incasso-gestopt", { id: o.mollie_subscription_id, status: sub?.status ?? "weg" });
  const open = openstaand(ctx, o.id).length > 0;
  setStatus(ctx.db, o.id, "payment_problem", "De automatische incasso is gestopt");
  await mailKlant(ctx.mail, klant, "We kunnen niet meer afschrijven voor je cloud",
    `Hallo,\n\nDe automatische incasso voor ${o.domain} is gestopt. Je cloud blijft gewoon werken.\n\n${open ? "Betaal het openstaande bedrag in de app, onder Abonnement. Daarna schrijven we weer elke maand af." : "Kies in de app, onder Abonnement, opnieuw een betaalmethode. Daarna schrijven we weer elke maand af."}\n\nGroet,\nEigen Cloud Dienst`);
  await trySend(ctx.mail, ctx.cfg.adminEmail, `Incasso gestopt: ${o.domain}`,
    `Mollie schrijft niets meer af voor bestelling ${o.id} (${o.domain}, ${klant.email}). De klant heeft een mail gekregen. Zodra hij betaalt of een betaalmethode kiest, loopt het vanzelf weer.`);
}

/** Elke dag één keer per lopende bestelling, in stukjes. */
export async function bewaakIncasso(ctx: Ctx) {
  const rijen = ctx.db.prepare(`SELECT id FROM orders WHERE status IN ('ready','payment_problem') AND mollie_subscription_id IS NOT NULL
    AND COALESCE(json_extract(state, '$.incassoGezien'), '') <> ? LIMIT 25`).all(todayNl()) as { id: string }[];
  for (const { id } of rijen) await withLock(id, () => kijkNa(ctx, id)).catch((e) => event(ctx.db, id, "incasso-error", (e as Error).message));
}

/**
 * Weer elke maand afschrijven met deze machtiging: een nieuw abonnement bij Mollie in plaats van het gestopte. De eerste
 * betaling is een maand na de vorige, of morgen als die dag al voorbij is.
 */
export async function startIncasso(ctx: Ctx, orderId: string, mandateId: string) {
  const o = getOrder(ctx.db, orderId)!, mcid = getCustomer(ctx.db, o.customer_id)!.mollie_customer_id!;
  if (o.mollie_subscription_id) {
    try { await ctx.apis.mollie.cancelSubscription(mcid, o.mollie_subscription_id); }
    catch (e) {
      // Al gestopt? Dan is het goed. Loopt het toch nog, dan nooit een tweede ernaast.
      if (!(e instanceof ApiError && [404, 410, 422].includes(e.status)) || (await bijMollie(ctx, o))?.status === "active") throw e;
    }
  }
  const vorige = maanden(ctx, o.id).at(-1)?.[0], morgen = todayNl(new Date(Date.now() + DAG));
  const volgende = vorige ? addMonths(todayNl(new Date(toen(vorige))), 1) : o.subscription_start ?? morgen;
  const startDate = volgende > todayNl() ? volgende : morgen;
  const sub = await ctx.apis.mollie.createSubscription(mcid, {
    amount: { currency: "EUR", value: o.amount }, interval: "1 month", startDate, mandateId, metadata: { orderId: o.id },
    // Uniek per klant: ook naast het abonnement dat Mollie heeft gestopt.
    description: `${subscriptionDescription(bundleOf(ctx, o.bundle)?.title ?? o.bundle, o)} vanaf ${startDate}`,
    webhookUrl: `${ctx.cfg.publicUrl}/v1/mollie/webhook`,
  });
  ctx.db.prepare("UPDATE orders SET mollie_subscription_id = ?, subscription_start = ? WHERE id = ?").run(sub.id, sub.startDate ?? startDate, o.id);
  patchState(ctx.db, o.id, { incassoStil: null, incassoGezien: todayNl() });
  event(ctx.db, o.id, "incasso-hervat", { id: sub.id, startDate, mandate: mandateId });
}
