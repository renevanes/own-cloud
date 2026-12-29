/**
 * Zelf je abonnement regelen: overzicht (betalingen, facturen, machtiging), bundel wisselen, betaalmethode
 * wijzigen, achterstand betalen, opzegging terugdraaien en de verhuiscode van je domein opvragen.
 */
import { nietErbij } from "./regels/kern.js";
import { geplandVoor, plekVan, zelfGekozen } from "./prijs/kern.js";
import { getoond } from "./prijs/kosten.js";
import { betaaldTot, lopendJaar, nietInJaar } from "./prijs/jaarstand.js";
import { heeftSamen } from "./samen/index.js";
import { type OrderRow, type PaymentRow, getOrder, getCustomer, orderState, patchState, event } from "./db.js";
import { type Ctx, bundleOf, withLock } from "./context.js";
import { saveKit } from "./provision.js";
import { mailKlant, trySend } from "./mail.js";
import { betaalStand, incassoStil, openstaand } from "./incasso.js";
import { pickMandate, mandateLabel } from "./machtiging.js";
import { bewaarTot } from "./nazorg.js";
import { refundLeft } from "./terugbetalen.js";
import { herroepingVan, herroepView } from "./herroepen.js";
import { UserError } from "./fout.js";
import { todayNl } from "./dag.js";
import { toCents, fromCents, euro, dateNl } from "./bedrag.js";
import { APART, isApart, nietApart } from "./apart/soort.js";
import { beheerView } from "./beheerd/kern.js";
import { betaaldUrl, short, subscriptionDescription, recordPayment } from "./abonnement.js";
import { zoekEigenDomein } from "./eigendom.js";
import { bedragVoor, metRuimte, ruimteView } from "./ruimte/stand.js";
import { domeinCents } from "./prijs/domeinnaam.js";

/** Middernacht (Nederlandse tijd) van een datum, in ms. */
export function nlMidnight(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  for (const h of [1, 2, 0, 3]) {
    const t = Date.UTC(y, m - 1, d) - h * 3600_000;
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hour: "2-digit", hourCycle: "h23" }).format(new Date(t));
    if (todayNl(new Date(t)) === date && Number(parts) === 0) return t;
  }
  return Date.UTC(y, m - 1, d);
}

/** Je domeinnaam is van jou: ook met een openstaand bedrag, opgeschort of opgezegd kun je hem meenemen. */
const transferable = (o: OrderRow) => (o.domain_mode === "register" || o.domain_mode === "transfer") && ["ready", "payment_problem", "suspended", "cancelled"].includes(o.status);
/**
 * Tot wanneer iemand zijn opzegging kan terugdraaien: zolang de gegevens er nog zijn (bij alleen hulp tot het einde van de
 * betaalde periode). Niet na ontbinden, en niet als de cloud toen was opgeschort: dan staan de servers uit.
 */
const doorTot = (ctx: Ctx, o: OrderRow) => (o.status !== "cancelled" || !o.paid_at || !o.ends_at || herroepingVan(ctx.db, o.id) || orderState(o).suspendedFrom || !(o.kit_enc || isApart(o)) ? null
  : isApart(o) ? (o.ends_at > todayNl() ? o.ends_at : null) : bewaarTot(o));
const canResume = (ctx: Ctx, o: OrderRow) => { const t = doorTot(ctx, o); return !!t && todayNl() <= t; };

/** Wat er nog openstaat, ook na opschorten of opzeggen. Na ontbinden krijgt de klant juist alles terug. */
export function outstandingOf(ctx: Ctx, o: OrderRow) {
  const rows = herroepingVan(ctx.db, o.id) ? [] : openstaand(ctx, o.id);
  const cents = rows.reduce((n, r) => n + toCents(r.amount ?? o.amount), 0);
  return cents > 0 ? { cents, rows } : null;
}

// ───────── Overzicht ─────────

export async function billingView(ctx: Ctx, o: OrderRow) {
  const cust = getCustomer(ctx.db, o.customer_id)!;
  const b = bundleOf(ctx, o.bundle);
  let nextPaymentDate: string | null = null;
  let mandate: { method: string; label: string; status: string } | null = null;
  let subMandateId: string | null = null;
  const active = o.mollie_subscription_id && !["cancelled", "awaiting_payment"].includes(o.status);
  if (active && cust.mollie_customer_id) {
    try {
      const sub = await ctx.apis.mollie.getSubscription(cust.mollie_customer_id, o.mollie_subscription_id!);
      subMandateId = sub?.mandateId ?? null;
      if (sub?.status === "active") nextPaymentDate = sub.nextPaymentDate ?? null;
    } catch (e) {
      event(ctx.db, o.id, "billing-subscription-error", (e as Error).message);
      nextPaymentDate = betaaldTot(ctx, o);
    }
  }
  if (cust.mollie_customer_id && o.paid_at) {
    try {
      const m = pickMandate(await ctx.apis.mollie.mandates(cust.mollie_customer_id), subMandateId);
      if (m) mandate = { method: String(m.method), label: mandateLabel(m), status: String(m.status) };
    } catch (e) { event(ctx.db, o.id, "billing-mandate-error", (e as Error).message); }
  }
  const rows = ctx.db.prepare("SELECT p.*, i.id AS invoice_id FROM payments p LEFT JOIN invoices i ON i.payment_id = p.id WHERE p.order_id = ? AND COALESCE(p.kind, 'first') IN ('first','recurring','settle','klus') ORDER BY COALESCE(p.paid_at, p.created_at, p.updated_at) DESC, p.rowid DESC")
    .all(o.id) as (PaymentRow & { invoice_id: string | null })[];
  /** Wat er van een betaling is teruggestort, bijvoorbeeld omdat er dubbel betaald was. */
  const terug = (r: PaymentRow) => (r.status === "paid" ? toCents(r.amount ?? o.amount) - refundLeft(ctx, r) : 0);
  const out = outstandingOf(ctx, o), straks = active ? geplandVoor(ctx, o.id) : undefined, jaar = herroepingVan(ctx.db, o.id) ? null : lopendJaar(ctx, o), verdeling = jaar ? getoond(ctx, jaar.totaal, plekVan(ctx, o), "jaar") : getoond(ctx, o.amount, plekVan(ctx, o)), opslag = ruimteView(ctx, o);
  return {
    orderId: o.id,
    status: o.status,
    domain: o.domain,
    bundle: { id: o.bundle, title: b?.title ?? o.bundle, monthly: { currency: "EUR", value: o.amount } },
    nextPaymentDate,
    endsAt: o.status === "cancelled" && o.ends_at ? nlMidnight(o.ends_at) : null,
    mandate,
    payments: rows.map((r) => ({
      id: r.id,
      date: todayNl(new Date(r.paid_at ?? r.created_at ?? r.updated_at)),
      amount: { currency: "EUR", value: r.amount ?? o.amount },
      status: r.status,
      description: r.description ?? (r.kind === "settle" ? "Achterstallige betaling" : `Eigen Cloud ${b?.title ?? o.bundle} — ${o.domain}`),
      invoiceId: r.invoice_id,
      ...(terug(r) > 0 ? { terug: { currency: "EUR", value: fromCents(terug(r)) } } : {}),
    })),
    outstanding: out ? { currency: "EUR", value: fromCents(out.cents) } : null,
    ...(isApart(o) ? { alleenHulp: true } : {}), ...beheerView(ctx, o),
    bundles: isApart(o) ? [] : ctx.cfg.bundles.map((x) => { const mist = nietErbij(ctx, x.id); return { id: x.id, title: x.title, monthly: { ...x.monthly, value: fromCents(toCents(x.monthly.value) + domeinCents(ctx, o.domain_mode)) }, current: x.id === o.bundle, ...(mist.length ? { nietErbij: mist } : {}) }; }),
    users: isApart(o) ? null : { included: metRuimte(ctx, o.id, b)?.includes.users ?? 1, extra: o.extra_users, extraUserMonthly: b?.extraUserMonthly ?? null },
    ...(opslag ? { opslag } : {}),
    canResume: canResume(ctx, o),
    ...(canResume(ctx, o) ? { doorTot: nlMidnight(doorTot(ctx, o)!) } : {}),
    /** Er wordt niets meer afgeschreven tot de klant betaalt of een betaalmethode kiest. */
    ...(active && incassoStil(o) ? { incassoStil: true } : {}),
    /** Na opschorten kreeg de cloud een nieuwe sleutel: de console haalt dan het pakket opnieuw op. */
    ...(orderState(o).toegangAt ? { toegang: orderState(o).toegangAt as number } : {}),
    domainTransferable: transferable(o),
    herroepen: herroepView(ctx, o),
    ...(heeftSamen(ctx, o.id) ? { samen: true } : {}),
    ...(verdeling ? { verdeling } : {}),
    ...(jaar ? { jaar } : {}),
    ...(straks ? { nieuwePrijs: { value: straks.nieuw, vanaf: straks.ingang } } : {}),
  };
}

// ───────── Bundel wisselen ─────────

export async function changeBundle(ctx: Ctx, orderId: string, bundleId: string) {
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!;
    const b = bundleOf(ctx, bundleId);
    if (!b || b.id === APART) throw new UserError(400, "Deze bundel bestaat niet");
    nietApart(o); nietInJaar(ctx, o);
    if (b.id === o.bundle) throw new UserError(400, "Je hebt deze bundel al");
    // Je cloud haalt zelf geen servers weg; anders blijven die draaien (en kosten ze geld) zonder dat iemand het ziet.
    if (b.includes.dataServers === 1 && (bundleOf(ctx, o.bundle)?.includes.dataServers ?? 1) > 1) throw new UserError(409, "Naar een pakket met één server gaat niet vanzelf. Vraag het bij Hulp vragen, dan zetten we het voor je om.");
    if (o.status !== "ready") throw new UserError(409, "Je kunt je bundel alleen wisselen als je cloud klaar is en je betalingen in orde zijn");
    const cust = getCustomer(ctx.db, o.customer_id)!;
    if (!o.mollie_subscription_id || !cust.mollie_customer_id) throw new UserError(409, "Je abonnement wordt nog aangemaakt. Probeer het zo opnieuw.");
    // Extra gebruikers gaan mee naar de nieuwe bundel (tegen de prijs per extra gebruiker van die bundel).
    const extra = b.extraUserMonthly ? o.extra_users : 0;
    const amount = bedragVoor(ctx, o.id, b, extra);
    const sub = await ctx.apis.mollie.updateSubscription(cust.mollie_customer_id, o.mollie_subscription_id, {
      amount: { currency: "EUR", value: amount },
      description: subscriptionDescription(b.title, o),
    });
    const effective: string = sub?.nextPaymentDate ?? betaaldTot(ctx, o);
    const from = o.bundle;
    ctx.db.prepare("UPDATE orders SET bundle = ?, amount = ?, extra_users = ? WHERE id = ?").run(b.id, amount, extra, o.id);
    zelfGekozen(ctx, o.id);
    // Het pakket meteen bijwerken: de console mag de extra servers direct bouwen (de bewaker kijkt naar de nieuwe bundel).
    saveKit(ctx, o.id);
    event(ctx.db, o.id, "bundle-changed", { from, to: b.id, effective });
    await mailKlant(ctx.mail, cust, `Je bundel is gewijzigd naar ${b.title}`,
      `Hallo,\n\nJe bundel voor ${o.domain} is nu ${b.title}. Je kunt de nieuwe mogelijkheden meteen gebruiken.\n\nVanaf ${dateNl(effective)} betaal je ${euro(amount)} per maand. Er wordt niets extra of terug verrekend voor de lopende maand.\n\nGroet,\nEigen Cloud Dienst`);
    return { ok: true, bundle: { id: b.id, title: b.title, monthly: b.monthly }, effective, ...(extra ? { amount: { currency: "EUR", value: amount } } : {}) };
  });
}

// ───────── Extra gebruikers ─────────

/**
 * Aantal extra gebruikers instellen (het totaal, niet erbij). Net als bundel wisselen: het Mollie-abonnement krijgt
 * het nieuwe bedrag vanaf de volgende betaling, het pakket (kit.users) wordt meteen bijgewerkt.
 */
export async function setExtraUsers(ctx: Ctx, orderId: string, countRaw: unknown) {
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!;
    const count = Number(countRaw);
    if (!Number.isInteger(count) || count < 0 || count > 100) throw new UserError(400, "Kies een aantal extra gebruikers van 0 tot 100");
    const b = bundleOf(ctx, o.bundle);
    if (!b) throw new UserError(409, "Je bundel wordt niet meer aangeboden. Kies eerst een andere bundel.");
    nietInJaar(ctx, o);
    if (!b.extraUserMonthly && count > 0) throw new UserError(409, "Bij deze bundel kun je geen extra gebruikers bijkopen");
    if (count === o.extra_users) throw new UserError(400, count ? (count === 1 ? "Je hebt al 1 extra gebruiker" : `Je hebt al ${count} extra gebruikers`) : "Je hebt geen extra gebruikers");
    if (o.status !== "ready") throw new UserError(409, "Je kunt gebruikers alleen aanpassen als je cloud klaar is en je betalingen in orde zijn");
    const cust = getCustomer(ctx.db, o.customer_id)!;
    if (!o.mollie_subscription_id || !cust.mollie_customer_id) throw new UserError(409, "Je abonnement wordt nog aangemaakt. Probeer het zo opnieuw.");
    const amount = bedragVoor(ctx, o.id, b, count);
    const sub = await ctx.apis.mollie.updateSubscription(cust.mollie_customer_id, o.mollie_subscription_id, {
      amount: { currency: "EUR", value: amount },
      description: subscriptionDescription(b.title, o),
    });
    const effective: string = sub?.nextPaymentDate ?? betaaldTot(ctx, o);
    ctx.db.prepare("UPDATE orders SET extra_users = ?, amount = ? WHERE id = ?").run(count, amount, o.id);
    zelfGekozen(ctx, o.id);
    if (o.kit_enc) saveKit(ctx, o.id);
    event(ctx.db, o.id, "users-changed", { from: o.extra_users, to: count, amount, effective });
    const inBundel = metRuimte(ctx, o.id, b).includes.users, users = inBundel + count;
    await mailKlant(ctx.mail, cust, "Het aantal gebruikers van je cloud is gewijzigd",
      `Hallo,\n\nIn je cloud voor ${o.domain} kunnen nu ${users} gebruikers een eigen mailbox, agenda en foto's hebben (${inBundel} bij je bundel${count ? ` en ${count} extra` : ""}).\n\nVanaf ${dateNl(effective)} betaal je ${euro(amount)} per maand. Er wordt niets extra of terug verrekend voor de lopende maand.\n\nGroet,\nEigen Cloud Dienst`);
    return { ok: true, users: { included: inBundel, extra: count, total: users }, amount: { currency: "EUR" as const, value: amount }, effective };
  });
}

// ───────── Betalen in de checkout van Mollie ─────────

/** Nieuwe machtiging: een betaling van € 0,01 (die we na afloop terugstorten). */
export async function startMandateChange(ctx: Ctx, orderId: string) {
  const o = getOrder(ctx.db, orderId)!;
  const cust = getCustomer(ctx.db, o.customer_id)!;
  if (!(["ready", "payment_problem", "suspended", "provisioning", "paid"].includes(o.status) || canResume(ctx, o)) || !o.mollie_subscription_id || !cust.mollie_customer_id)
    throw new UserError(409, "Je kunt je betaalmethode alleen wijzigen bij een lopend abonnement");
  const p = await ctx.apis.mollie.createPayment({
    amount: { currency: "EUR", value: "0.01" },
    description: `Betaalmethode wijzigen ${short(o)}`,
    redirectUrl: betaaldUrl(ctx, o.id, "mandate"),
    webhookUrl: `${ctx.cfg.publicUrl}/v1/mollie/webhook`,
    customerId: cust.mollie_customer_id,
    sequenceType: "first",
    locale: "nl_NL",
    metadata: { orderId: o.id, purpose: "mandate" },
  });
  const checkoutUrl = p?._links?.checkout?.href;
  if (!p?.id || !checkoutUrl) throw new Error("Mollie gaf geen betaallink terug");
  recordPayment(ctx, o, p, "mandate");
  event(ctx.db, o.id, "mandate-change-started", { id: p.id });
  return { checkoutUrl: checkoutUrl as string };
}

/**
 * Achterstand in één keer betalen. Eenmalig, zonder nieuwe machtiging; alleen als de incasso is gestopt geeft de klant er meteen
 * een nieuwe machtiging bij, zodat we daarna weer elke maand kunnen afschrijven.
 */
export async function startSettle(ctx: Ctx, orderId: string) {
  const o = getOrder(ctx.db, orderId)!;
  const out = outstandingOf(ctx, o);
  if (!out) throw new UserError(409, "Er staat niets open");
  const cust = getCustomer(ctx.db, o.customer_id)!, opnieuw = !!cust.mollie_customer_id && o.status !== "cancelled" && !!incassoStil(o);
  const p = await ctx.apis.mollie.createPayment({
    amount: { currency: "EUR", value: fromCents(out.cents) },
    description: `Openstaand bedrag Eigen Cloud ${o.domain} (${short(o)})`,
    redirectUrl: betaaldUrl(ctx, o.id, "settle"),
    webhookUrl: `${ctx.cfg.publicUrl}/v1/mollie/webhook`,
    ...(cust.mollie_customer_id ? { customerId: cust.mollie_customer_id } : {}),
    sequenceType: opnieuw ? "first" : "oneoff",
    locale: "nl_NL",
    metadata: { orderId: o.id, purpose: "settle" },
  });
  const checkoutUrl = p?._links?.checkout?.href;
  if (!p?.id || !checkoutUrl) throw new Error("Mollie gaf geen betaallink terug");
  recordPayment(ctx, o, p, "settle", out.rows.map((r) => r.id));
  event(ctx.db, o.id, "settle-started", { id: p.id, amount: fromCents(out.cents) });
  return { checkoutUrl: checkoutUrl as string };
}

// ───────── Opzegging terugdraaien ─────────

export async function resumeSubscription(ctx: Ctx, orderId: string) {
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!;
    const cust = getCustomer(ctx.db, o.customer_id)!;
    if (!canResume(ctx, o) || !cust.mollie_customer_id) throw new UserError(409, "Je abonnement kan niet meer worden voortgezet. Bestel opnieuw om weer te beginnen.");
    const mandate = pickMandate(await ctx.apis.mollie.mandates(cust.mollie_customer_id));
    if (!mandate) throw new UserError(409, "We hebben geen geldige machtiging meer van je. Kies eerst Betaalmethode wijzigen, en daarna Toch doorgaan.");
    const b = bundleOf(ctx, o.bundle);
    // Na de einddatum maar voor het wissen: dan betaalt de klant weer vanaf morgen.
    const startDate = o.ends_at! > todayNl() ? o.ends_at! : todayNl(new Date(Date.now() + 86400_000));
    const sub = await ctx.apis.mollie.createSubscription(cust.mollie_customer_id, {
      amount: { currency: "EUR", value: o.amount },
      interval: "1 month",
      // Uniek per klant: ook naast het opgezegde abonnement van deze bestelling.
      description: `${subscriptionDescription(b?.title ?? o.bundle, o)} vanaf ${startDate}`,
      webhookUrl: `${ctx.cfg.publicUrl}/v1/mollie/webhook`,
      startDate,
      mandateId: mandate.id,
      metadata: { orderId: o.id },
    });
    patchState(ctx.db, o.id, { incassoStil: null });
    const stand = betaalStand(ctx, getOrder(ctx.db, o.id)!);
    ctx.db.prepare("UPDATE orders SET mollie_subscription_id = ?, subscription_start = ?, status = ?, error = NULL, ends_at = NULL, cancelled_at = NULL WHERE id = ?")
      .run(sub.id, sub.startDate ?? startDate, stand, o.id);
    event(ctx.db, o.id, "subscription-resumed", { id: sub.id, startDate, mandate: mandate.id });
    await mailKlant(ctx.mail, cust, "Je abonnement loopt weer door",
      `Hallo,\n\nFijn dat je blijft! Je abonnement voor ${o.domain} loopt weer door. De volgende betaling van ${euro(o.amount)} wordt op ${dateNl(startDate)} afgeschreven.\n\nGroet,\nEigen Cloud Dienst`);
    await trySend(ctx.mail, ctx.cfg.adminEmail, `Opzegging teruggedraaid: ${o.domain}`, `Bestelling ${o.id} (${cust.email}) loopt weer; nieuw abonnement ${sub.id} vanaf ${startDate}.`);
    return { ok: true, status: stand, nextPaymentDate: (sub.nextPaymentDate ?? startDate) as string };
  });
}

// ───────── Domein meenemen ─────────

export async function domainAuthCode(ctx: Ctx, orderId: string) {
  const o = getOrder(ctx.db, orderId)!;
  if (o.domain_mode === "own") throw new UserError(409, "Dit domein staat niet bij ons geregistreerd. Je beheert het zelf bij je eigen registrar.");
  if (o.domain_mode === "sub") throw new UserError(409, "Een gratis adres van de dienst kun je niet verhuizen. Wil je je eigen domein? Neem dan een domein en zet je mail daarnaartoe over.");
  if (!transferable(o)) throw new UserError(409, "Een verhuiscode kun je opvragen als je cloud klaar is");
  const id = await zoekEigenDomein(ctx, o);
  if (!id) throw new UserError(409, "Je domein staat (nog) niet bij ons geregistreerd. Is de verhuizing al klaar?");
  const authCode = await ctx.apis.openprovider.authCode(id);
  event(ctx.db, o.id, "authcode-requested");
  return { domain: o.domain, authCode };
}

