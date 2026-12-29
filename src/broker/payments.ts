/**
 * Mollie: eerste betaling (iDEAL e.d.) → machtiging → maandelijkse incasso. De webhook vertelt alleen
 * een id; de echte status halen we altijd zelf op bij Mollie.
 */
import { type OrderRow, type PaymentKind, type PaymentRow, getOrder, getCustomer, orderState, setStatus, event } from "./db.js";
import { type Ctx, bundleOf, setStep, withLock, addMonths } from "./context.js";
import { provisionOrder } from "./provision.js";
import { mailKlant, trySend } from "./mail.js";
import { invoicePayment, periodStartFor } from "./invoice.js";
import { verwerkBetaling } from "./samen/klussen.js";
import { vergoedingVan } from "./wederverkoop/vergoeding.js";
import { todayNl } from "./dag.js";
import { toCents, fromCents } from "./bedrag.js";
import { eersteMaanden } from "./prijs/jaarstand.js";
import { APART, isApart } from "./apart/soort.js";
import { alBetaald, betaalStand, boekAf, incassoStil, kijkNa, MISLUKT, startIncasso, weerInOrde } from "./incasso.js";
import { pickMandate } from "./machtiging.js";
import { refundLeft, refundPayment } from "./terugbetalen.js";
import { resumeOrder } from "./ops.js";

/**
 * Maakt het maandabonnement aan (één keer; ook na een onderbroken poging). Alleen binnen het slot van de bestelling (`withLock`): het bericht van
 * Mollie en de achtergrondlus komen soms op hetzelfde moment, en dan zou de klant twee abonnementen krijgen. Of er net een na het opzeggen.
 */
export async function ensureSubscription(ctx: Ctx, orderId: string) {
  const o = getOrder(ctx.db, orderId);
  if (!o || o.mollie_subscription_id || !o.paid_at || ["cancelled", "awaiting_payment"].includes(o.status)) return;
  const cust = getCustomer(ctx.db, o.customer_id)!;
  if (!cust.mollie_customer_id) return;
  const b = bundleOf(ctx, o.bundle);
  // Bestaat er al een (bijv. aangemaakt vlak voor een crash)? Dan die gebruiken.
  const list = await ctx.apis.mollie.req("GET", `/customers/${encodeURIComponent(cust.mollie_customer_id)}/subscriptions?limit=250`);
  const existing = (list?._embedded?.subscriptions ?? []).find((s: any) => s.metadata?.orderId === o.id && s.status !== "canceled");
  // Met een jaar vast is het hele jaar al betaald: de eerste maandbetaling komt daarna.
  const startDate = addMonths(todayNl(new Date(o.paid_at)), eersteMaanden(ctx, o.id));
  const sub = existing ?? await ctx.apis.mollie.createSubscription(cust.mollie_customer_id, {
    amount: { currency: "EUR", value: o.amount },
    interval: "1 month",
    description: `Eigen Cloud ${b?.title ?? o.bundle} — ${o.domain} (${o.id.slice(0, 8)})`,
    webhookUrl: `${ctx.cfg.publicUrl}/v1/mollie/webhook`,
    startDate,
    metadata: { orderId: o.id },
  });
  ctx.db.prepare("UPDATE orders SET mollie_subscription_id = ?, subscription_start = ? WHERE id = ?").run(sub.id, sub.startDate ?? startDate, o.id);
  event(ctx.db, o.id, "subscription", { id: sub.id, startDate: sub.startDate ?? startDate });
}

function findOrder(ctx: Ctx, p: any): OrderRow | undefined {
  if (p.subscriptionId) {
    const o = ctx.db.prepare("SELECT * FROM orders WHERE mollie_subscription_id = ?").get(p.subscriptionId) as OrderRow | undefined;
    if (o) return o;
  }
  const byPayment = ctx.db.prepare("SELECT * FROM orders WHERE mollie_payment_id = ?").get(p.id) as OrderRow | undefined;
  if (byPayment) return byPayment;
  return p.metadata?.orderId ? getOrder(ctx.db, String(p.metadata.orderId)) : undefined;
}

/** Welke soort betaling is dit? (De metadata zetten we zelf; Mollie geeft hem ongewijzigd terug.) */
function kindOf(p: any, o: OrderRow): PaymentKind {
  const purpose = p.metadata?.purpose;
  if (purpose === "mandate") return "mandate";
  if (purpose === "settle") return "settle";
  if (purpose === "klus") return "klus";
  if (p.subscriptionId) return "recurring";
  // Ook een eerdere betaallink van deze bestelling: die kan de klant nog hebben openstaan.
  if (p.id === o.mollie_payment_id || p.sequenceType === "first") return "first";
  return "other";
}

const ms = (s: unknown) => { const t = typeof s === "string" ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null; };

export async function handleWebhook(ctx: Ctx, paymentId: string) { await (await leesBetaling(ctx, paymentId))(); }

const NIETS = async () => {};
/** Kijkt hoe het met een betaling staat en verwerkt dat. Geeft terug wat daarna nog moet gebeuren (klaarzetten, weer aanzetten): dat duurt langer. */
export async function leesBetaling(ctx: Ctx, paymentId: string): Promise<() => Promise<void>> {
  if (!/^tr_[A-Za-z0-9]+$/.test(paymentId)) return NIETS;
  const p = await ctx.apis.mollie.getPayment(paymentId);
  const order = findOrder(ctx, p);
  if (!order) { event(ctx.db, null, "webhook-unknown", { id: paymentId }); return NIETS; }
  // Een teruggeboekte betaling (storno) houdt bij Mollie de status "paid"; alleen amountChargedBack verraadt het.
  if (p.status === "paid" && Number(p.amountChargedBack?.value) > 0) p.status = "charged_back";
  const cust = getCustomer(ctx.db, order.customer_id)!;
  if (p.customerId && cust.mollie_customer_id && p.customerId !== cust.mollie_customer_id) { event(ctx.db, order.id, "webhook-mismatch", { id: paymentId }); return NIETS; }

  const kind = kindOf(p, order);
  const createdAt = ms(p.createdAt) ?? Date.now();
  const paidAt = p.status === "paid" ? ms(p.paidAt) ?? Date.now() : null;
  const periodStart = kind === "recurring" ? periodStartFor(order.subscription_start, todayNl(new Date(createdAt))) : null;
  ctx.db.prepare(`INSERT INTO payments (id, order_id, status, sequence_type, subscription_id, amount, updated_at, kind, method, description, created_at, paid_at, period_start)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, method = COALESCE(excluded.method, payments.method),
      paid_at = COALESCE(payments.paid_at, excluded.paid_at), kind = COALESCE(payments.kind, excluded.kind),
      description = COALESCE(payments.description, excluded.description), period_start = COALESCE(payments.period_start, excluded.period_start),
      amount = COALESCE(payments.amount, excluded.amount), subscription_id = COALESCE(payments.subscription_id, excluded.subscription_id)`)
    .run(p.id, order.id, p.status, p.sequenceType ?? null, p.subscriptionId ?? null, p.amount?.value ?? null, Date.now(), kind, p.method ?? null, p.description ?? null, createdAt, paidAt, periodStart);
  if (paidAt) vergoedingVan(ctx, p.id);

  let startProvisioning = false, weerAan = false;
  await withLock(order.id, async () => {
    const o = getOrder(ctx.db, order.id)!;
    if (kind === "first") {
      if (p.status === "paid" && await teVeel(ctx, o, p.id)) return;
      if (p.status === "paid" && o.status === "awaiting_payment") {
        ctx.db.prepare("UPDATE orders SET status = 'paid', paid_at = ?, next_attempt_at = 0 WHERE id = ?").run(Date.now(), o.id);
        setStep(ctx.db, o.id, "payment", "done", "Betaald; je machtiging voor de maandelijkse incasso staat");
        event(ctx.db, o.id, "paid", { id: p.id });
      } else if (MISLUKT.includes(p.status) && o.status === "awaiting_payment" && p.id === o.mollie_payment_id) {
        setStep(ctx.db, o.id, "payment", "fail", "De betaling is niet afgerond. Er is niets afgeschreven.");
      }
      if (p.status === "paid") {
        await invoicePayment(ctx, getOrder(ctx.db, o.id)!, p.id).catch((e) => event(ctx.db, o.id, "invoice-error", (e as Error).message));
        try { await ensureSubscription(ctx, o.id); }
        catch (e) { event(ctx.db, o.id, "subscription-error", (e as Error).message); } // de achtergrondlus probeert het opnieuw
        weerInOrde(ctx, o.id);
        startProvisioning = ["paid", "provisioning"].includes(getOrder(ctx.db, o.id)!.status);
      } else if (p.status === "charged_back") await nietBetaald(ctx, o, p);
      return;
    }
    if (kind === "mandate") { if (p.status === "paid") await mandatePaid(ctx, o, p); return; }
    if (kind === "settle") { if (p.status === "paid") weerAan = await settlePaid(ctx, o, p); else if (p.status === "charged_back") await nietBetaald(ctx, o, p); return; }
    if (kind === "klus") return klusBetaald(ctx, o, p);
    if (kind !== "recurring") { event(ctx.db, o.id, "webhook-other", { id: p.id, status: p.status }); return; }
    // Maandelijkse incasso
    if (p.status === "paid") {
      event(ctx.db, o.id, "recurring-paid", { id: p.id });
      // Mollie probeerde het nog eens terwijl de klant deze maand al zelf had betaald.
      if (alBetaald(ctx, o.id, p.id)) return stortTerug(ctx, o, p.id);
      weerInOrde(ctx, o.id);
      weerAan = magWeerAan(ctx, o.id);
      await invoicePayment(ctx, o, p.id).catch((e) => event(ctx.db, o.id, "invoice-error", (e as Error).message));
    } else if (MISLUKT.includes(p.status)) {
      // Een nieuwe poging voor een maand die al betaald is: daar hoeft de klant niets mee.
      if (p.status === "charged_back" || !alBetaald(ctx, o.id, p.id)) await nietBetaald(ctx, o, p);
      await kijkNa(ctx, o.id).catch((e) => event(ctx.db, o.id, "incasso-error", (e as Error).message));
    }
  });
  return async () => {
    if (startProvisioning) await provisionOrder(ctx, order.id);
    // Opgeschort omdat er niet betaald was, en nu wel: dan gaat alles weer aan (voorwaarden, punt 4).
    if (weerAan) await resumeOrder(ctx, order.id).catch(async (e) => {
      event(ctx.db, order.id, "resume-error", (e as Error).message);
      await trySend(ctx.mail, ctx.cfg.adminEmail, `Weer aanzetten lukt niet: ${order.domain}`, `De klant van bestelling ${order.id} heeft betaald, maar de cloud weer aanzetten ging mis. Kies in het beheer bij deze klant Hervatten.`);
    });
  };
}

/**
 * Een eerste betaling waar niets tegenover staat: de bestelling was al betaald via een andere betaallink, is intussen
 * geannuleerd, of het adres is al bij een andere bestelling in gebruik. Dan gaat het geld meteen terug.
 */
async function teVeel(ctx: Ctx, o: OrderRow, id: string) {
  // Deze telt al: Mollie meldt een betaling vaker, ook als er later nog een tweede binnenkwam.
  if (ctx.db.prepare("SELECT 1 FROM invoices WHERE payment_id = ?").get(id)) return false;
  const al = ctx.db.prepare("SELECT 1 FROM payments WHERE order_id = ? AND kind = 'first' AND id <> ? AND status IN ('paid','charged_back') AND done_at IS NULL").get(o.id, id);
  const bezet = o.status === "awaiting_payment" && !isApart(o) && ctx.db.prepare("SELECT 1 FROM orders WHERE domain = ? AND id <> ? AND bundle <> ? AND status NOT IN ('awaiting_payment','cancelled','failed')").get(o.domain, o.id, APART);
  if (!al && !bezet && !(o.status === "cancelled" && !o.paid_at)) return false;
  await stortTerug(ctx, o, id);
  if (bezet) setStatus(ctx.db, o.id, "cancelled");
  return true;
}

/** Een incasso is mislukt of een betaling is teruggeboekt: de klant kan het zelf betalen, de cloud blijft werken. */
async function nietBetaald(ctx: Ctx, o: OrderRow, p: any) {
  const storno = p.status === "charged_back", cust = getCustomer(ctx.db, o.customer_id)!;
  const al = !!ctx.db.prepare("SELECT 1 FROM events WHERE order_id = ? AND kind = 'chargeback' AND detail LIKE ?").get(o.id, `%${p.id}%`);
  if (storno && !al) event(ctx.db, o.id, "chargeback", { id: p.id });
  if (!storno) event(ctx.db, o.id, "recurring-failed", { id: p.id, status: p.status });
  const loopt = ["ready", "provisioning", "paid"].includes(o.status);
  if (loopt) {
    setStatus(ctx.db, o.id, "payment_problem", storno ? "Een betaling is teruggeboekt" : "De maandelijkse incasso is niet gelukt");
    const zelf = `${storno ? "" : "Vaak proberen we het de komende dagen vanzelf nog een paar keer. "}Je kunt het bedrag ook zelf betalen in de app, onder Abonnement. Daar kun je ook je betaalmethode wijzigen. Lukt dat niet? Neem dan contact met ons op.`;
    await mailKlant(ctx.mail, cust, storno ? "Je betaling voor Eigen Cloud is teruggeboekt" : "Je betaling voor Eigen Cloud is niet gelukt",
      storno ? `Hallo,\n\nEen betaling voor ${o.domain} is teruggeboekt. Je cloud blijft gewoon werken.\n\n${zelf}\n\nWilde je stoppen? Zeg dan op in de app, onder Abonnement.\n\nGroet,\nEigen Cloud Dienst`
        : `Hallo,\n\nDe maandelijkse incasso voor ${o.domain} is niet gelukt. Je cloud blijft gewoon werken.\n\n${zelf}\n\nGroet,\nEigen Cloud Dienst`);
  }
  if (loopt || (storno && !al)) await trySend(ctx.mail, ctx.cfg.adminEmail, `${storno ? "Betaling teruggeboekt" : "Incasso mislukt"}: ${o.domain}`,
    `Betaling ${p.id} (${p.status}) voor bestelling ${o.id} (${o.domain}, ${cust.email}).\nOpschorten na de wachttijd: npm run dienst:cli -- opschorten ${o.id}`);
}

/** Een klus staat los van het abonnement: mislukt het betalen, dan blijft de klus gewoon te betalen. */
async function klusBetaald(ctx: Ctx, o: OrderRow, p: any) {
  const r = verwerkBetaling(ctx, o, p);
  if (r === "betaald") await invoicePayment(ctx, o, p.id).catch((e) => event(ctx.db, o.id, "invoice-error", (e as Error).message));
  if (r === "dubbel") await stortTerug(ctx, o, p.id);
}

/** Dubbel betaald: (dit deel van) de betaling gaat vanzelf terug, één keer. */
async function stortTerug(ctx: Ctx, o: OrderRow, id: string, cents?: number) {
  if (isDone(ctx, id)) return;
  event(ctx.db, o.id, "dubbel-betaald", { id, ...(cents ? { bedrag: fromCents(cents) } : {}) });
  try {
    const pay = ctx.db.prepare("SELECT * FROM payments WHERE id = ?").get(id) as PaymentRow;
    await refundPayment(ctx, pay, { cents, description: "Dubbel betaald: we storten dit terug", key: `dubbel-${id}` });
    markDone(ctx, id);
  } catch (e) {
    event(ctx.db, o.id, "refund-error", (e as Error).message);
    await trySend(ctx.mail, ctx.cfg.adminEmail, `Dubbele betaling terugstorten: ${o.domain}`, `Een klant heeft iets twee keer betaald (${id}). Terugstorten lukte niet vanzelf. Doe het zelf in het beheer, bij Betalingen.`);
  }
}

const isDone = (ctx: Ctx, id: string) => !!(ctx.db.prepare("SELECT done_at FROM payments WHERE id = ?").get(id) as { done_at: number | null } | undefined)?.done_at;
const markDone = (ctx: Ctx, id: string) => ctx.db.prepare("UPDATE payments SET done_at = ? WHERE id = ?").run(Date.now(), id);

/** Nieuwe machtiging (€ 0,01 betaald): abonnement erop zetten, het centje terugstorten, klant mailen. */
async function mandatePaid(ctx: Ctx, o: OrderRow, p: any) {
  if (isDone(ctx, p.id)) return;
  const cust = getCustomer(ctx.db, o.customer_id)!;
  if (!p.mandateId) { event(ctx.db, o.id, "mandate-missing", { id: p.id }); return; }
  // Na het opzeggen loopt er niets: dan geldt de nieuwe machtiging zodra de klant toch doorgaat.
  if (o.status !== "cancelled" && o.mollie_subscription_id && cust.mollie_customer_id) {
    try {
      if (incassoStil(o)) { await startIncasso(ctx, o.id, p.mandateId); weerInOrde(ctx, o.id); }
      else await ctx.apis.mollie.updateSubscription(cust.mollie_customer_id, o.mollie_subscription_id, { mandateId: p.mandateId });
    } catch (e) {
      // Niet als klaar markeren: een volgende webhook (of nakijken) probeert het opnieuw.
      event(ctx.db, o.id, "mandate-update-error", (e as Error).message);
      await trySend(ctx.mail, ctx.cfg.adminEmail, `Betaalmethode wijzigen mislukt: ${o.domain}`,
        `Machtiging ${p.mandateId} (betaling ${p.id}) kon niet aan abonnement ${o.mollie_subscription_id} worden gekoppeld:\n${(e as Error).message}`);
      return;
    }
  }
  try { await ctx.apis.mollie.createRefund(p.id, { amount: p.amount ?? { currency: "EUR", value: "0.01" }, description: "Betaalmethode gewijzigd: we storten de cent terug" }); }
  catch (e) { event(ctx.db, o.id, "mandate-refund-error", (e as Error).message); }
  markDone(ctx, p.id);
  event(ctx.db, o.id, "mandate-changed", { payment: p.id, mandate: p.mandateId });
  await mailKlant(ctx.mail, cust, "Je betaalmethode is gewijzigd",
    `Hallo,\n\nJe betaalmethode voor ${o.domain} is gewijzigd. De volgende maandelijkse betaling gaat via je nieuwe betaalmethode.\n\nDe € 0,01 van de controlebetaling storten we terug.\n\nHeb je dit niet zelf gedaan? Neem dan meteen contact met ons op.\n\nGroet,\nEigen Cloud Dienst`);
}

/**
 * Achterstand betaald: mislukte incasso's afboeken, weer "klaar", factuur. Is de incasso gestopt, dan loopt hij hierna weer.
 * Geeft true als een opgeschorte cloud nu weer aan mag.
 */
async function settlePaid(ctx: Ctx, o: OrderRow, p: any): Promise<boolean> {
  const row = ctx.db.prepare("SELECT covers FROM payments WHERE id = ?").get(p.id) as { covers: string | null };
  if (isDone(ctx, p.id)) return false;
  const ids: string[] = row.covers ? JSON.parse(row.covers) : [];
  const dubbel = boekAf(ctx, o.id, ids, p.id);
  if (dubbel.length) {
    // Intussen lukte de incasso toch (of de klant betaalde twee keer): dat deel gaat terug en komt niet op de factuur.
    const cents = Math.min(dubbel.reduce((n, d) => n + toCents(d.amount ?? o.amount), 0), refundLeft(ctx, ctx.db.prepare("SELECT * FROM payments WHERE id = ?").get(p.id) as PaymentRow));
    await stortTerug(ctx, o, p.id, cents);
  }
  await hervatIncasso(ctx, o, p.mandateId);
  weerInOrde(ctx, o.id);
  markDone(ctx, p.id);
  event(ctx.db, o.id, "settled", { id: p.id, covers: ids });
  if (dubbel.length < ids.length || !ids.length) await invoicePayment(ctx, getOrder(ctx.db, o.id)!, p.id).catch((e) => event(ctx.db, o.id, "invoice-error", (e as Error).message));
  return magWeerAan(ctx, o.id);
}
/** Opgeschort omdat er niet betaald was, en nu is alles betaald. */
function magWeerAan(ctx: Ctx, orderId: string) {
  const o = getOrder(ctx.db, orderId)!;
  return o.status === "suspended" && orderState(o).suspendedFrom === "payment_problem" && betaalStand(ctx, o) !== "payment_problem";
}

/** De incasso was gestopt: weer starten met de nieuwe machtiging, of een die nog geldt. Zonder machtiging kiest de klant er zelf een. */
export async function hervatIncasso(ctx: Ctx, o: OrderRow, mandateId?: string) {
  const mcid = getCustomer(ctx.db, o.customer_id)!.mollie_customer_id;
  if (!incassoStil(o) || o.status === "cancelled" || !mcid) return;
  try {
    const m = mandateId ?? pickMandate(await ctx.apis.mollie.mandates(mcid))?.id;
    if (m) await startIncasso(ctx, o.id, m);
  } catch (e) { event(ctx.db, o.id, "incasso-error", (e as Error).message); }
}
