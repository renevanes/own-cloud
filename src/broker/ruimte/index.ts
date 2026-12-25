/**
 * Ruimte per klant: opslag bijkopen in stappen van 100 GB, en wat de aanbieder één klant zonder kosten geeft. De prijs volgt de
 * geschatte kosten van de opslag, tenzij de aanbieder zelf een prijs kiest. Raakt de ruimte vol, dan hoort de klant dat; er wordt
 * nooit iets geblokkeerd en nooit vanzelf iets bijgekocht.
 */
import { nietApart } from "../apart/index.js";
import type { FastifyInstance } from "fastify";
import type { Bundle } from "../config.js";
import { type Ctx, bundleOf, paidThrough, withLock } from "../context.js";
import { type Db, type OrderRow, event, getCustomer, getOrder, getSetting, setSetting } from "../db.js";
import { UserError, amountFor, subscriptionDescription } from "../billing.js";
import { bestelSlot } from "../gereed.js";
import { dateNl, euro, fromCents, toCents } from "../invoice.js";
import { mailKlant } from "../mail.js";
import { ruimteErbij, zelfGekozen } from "../prijs/kern.js";
import { saveKit } from "../provision.js";
import { audit } from "../staff.js";
import { createAnnouncement } from "../support.js";
import { type AdminHandler, inhoud } from "../werkplek/index.js";

export const STAP = 100;
const MAX_STAPPEN = 100;

/** `cents` is het maandbedrag voor alle bijgekochte stappen samen: wie eerder kocht, houdt zijn prijs. */
export const ruimteTabellen = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS ruimte (
    order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, stappen INTEGER NOT NULL DEFAULT 0, cents INTEGER NOT NULL DEFAULT 0,
    gratis_gb INTEGER NOT NULL DEFAULT 0, gratis_gebruikers INTEGER NOT NULL DEFAULT 0, gemeld INTEGER NOT NULL DEFAULT 0);
`);
interface Rij { stappen: number; cents: number; gratis_gb: number; gratis_gebruikers: number; gemeld: number }
export const ruimteVan = (ctx: Ctx, orderId: string): Rij =>
  (ctx.db.prepare("SELECT stappen, cents, gratis_gb, gratis_gebruikers, gemeld FROM ruimte WHERE order_id = ?").get(orderId) as Rij | undefined) ?? { stappen: 0, cents: 0, gratis_gb: 0, gratis_gebruikers: 0, gemeld: 0 };
function zet(ctx: Ctx, orderId: string, v: Partial<Rij>) {
  const n = { ...ruimteVan(ctx, orderId), ...v };
  ctx.db.prepare(`INSERT INTO ruimte (order_id, stappen, cents, gratis_gb, gratis_gebruikers, gemeld) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET stappen = excluded.stappen, cents = excluded.cents, gratis_gb = excluded.gratis_gb, gratis_gebruikers = excluded.gratis_gebruikers, gemeld = excluded.gemeld`)
    .run(orderId, n.stappen, n.cents, n.gratis_gb, n.gratis_gebruikers, n.gemeld);
}

/** De bundel zoals deze klant hem heeft: met de opslag en gebruikers die er voor hem bij zitten. */
export function metRuimte(ctx: Ctx, orderId: string, b: Bundle): Bundle;
export function metRuimte(ctx: Ctx, orderId: string, b: Bundle | undefined): Bundle | undefined;
export function metRuimte(ctx: Ctx, orderId: string, b: Bundle | undefined) {
  if (!b) return b;
  const r = ruimteVan(ctx, orderId);
  return { ...b, includes: { ...b.includes, storageGb: b.includes.storageGb + r.stappen * STAP + r.gratis_gb, users: b.includes.users + r.gratis_gebruikers } };
}
/** Maandbedrag van deze klant bij een bundel: de bundel, extra gebruikers en de opslag die hij bijkocht. */
export const bedragVoor = (ctx: Ctx, orderId: string, b: Bundle, extraGebruikers: number, opslagCents = ruimteVan(ctx, orderId).cents) => fromCents(toCents(amountFor(b, extraGebruikers)) + opslagCents);

// ───────── Aanbod ─────────

/** `prijs`: per 100 GB per maand, met btw; null = de geschatte kosten met btw. Staat uit tot de aanbieder het aanzet. */
export interface OpslagAanbod { aan: boolean; prijs: string | null }
export const aanbod = (ctx: Ctx): OpslagAanbod => ({ aan: false, prijs: null, ...getSetting<Partial<OpslagAanbod>>(ctx.db, "extra_opslag") });
const kostprijs = (ctx: Ctx, b: Bundle) => Math.ceil(Number((STAP * Number(ctx.cfg.costs.storageGbMonthly) * b.storage.length * (100 + ctx.cfg.vatPercent)).toFixed(6)));
export const stapPrijs = (ctx: Ctx, b: Bundle) => { const p = aanbod(ctx).prijs; return p === null ? kostprijs(ctx, b) : toCents(p); };

export function ruimteView(ctx: Ctx, o: OrderRow) {
  const b = bundleOf(ctx, o.bundle), r = ruimteVan(ctx, o.id);
  if (!b?.includes.storageGb) return null;
  const h = ctx.db.prepare("SELECT storage_used_bytes AS n FROM health WHERE order_id = ?").get(o.id) as { n: number | null } | undefined;
  return {
    gb: metRuimte(ctx, o.id, b).includes.storageGb, bundelGb: b.includes.storageGb + r.gratis_gb, extraGb: r.stappen * STAP, stapGb: STAP, gebruikt: h?.n ?? null,
    nu: r.cents ? fromCents(r.cents) : null, stap: aanbod(ctx).aan ? { currency: "EUR" as const, value: fromCents(stapPrijs(ctx, b)) } : null,
  };
}

// ───────── De klant kiest ─────────

/** `gb` is het totaal dat hij bijkoopt. Net als bij gebruikers geldt het nieuwe bedrag vanaf de volgende betaling. */
export async function zetOpslag(ctx: Ctx, orderId: string, ruw: unknown) {
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!, b = bundleOf(ctx, o.bundle), r = ruimteVan(ctx, orderId), gb = Number(ruw), stappen = gb / STAP;
    if (!Number.isInteger(stappen) || stappen < 0 || stappen > MAX_STAPPEN) throw new UserError(400, `Kies extra opslag in stappen van ${STAP} GB`);
    if (!b) throw new UserError(409, "Je bundel wordt niet meer aangeboden. Kies eerst een andere bundel.");
    nietApart(o);
    if (stappen === r.stappen) throw new UserError(400, "Dit heb je al");
    if (o.status !== "ready") throw new UserError(409, "Je kunt je opslag alleen aanpassen als je cloud klaar is en je betalingen in orde zijn");
    const klant = getCustomer(ctx.db, o.customer_id)!;
    if (stappen > r.stappen) {
      if (!aanbod(ctx).aan) throw new UserError(409, "Je aanbieder verkoopt geen extra opslag");
      const slot = bestelSlot(ctx, klant.email);
      if (slot) throw new UserError(409, slot);
    } else {
      const v = ruimteView(ctx, o), over = (b.includes.storageGb + r.gratis_gb + gb) * 1e9;
      if (v?.gebruikt && v.gebruikt > over) throw new UserError(409, "Je gebruikt nu meer dan er dan overblijft. Ruim eerst op.");
    }
    if (!o.mollie_subscription_id || !klant.mollie_customer_id) throw new UserError(409, "Je abonnement wordt nog aangemaakt. Probeer het zo opnieuw.");
    const cents = stappen > r.stappen ? r.cents + (stappen - r.stappen) * stapPrijs(ctx, b) : Math.round((r.cents * stappen) / r.stappen);
    const amount = bedragVoor(ctx, orderId, b, o.extra_users, cents);
    const sub = await ctx.apis.mollie.updateSubscription(klant.mollie_customer_id, o.mollie_subscription_id, { amount: { currency: "EUR", value: amount }, description: subscriptionDescription(b.title, o) });
    const effective: string = sub?.nextPaymentDate ?? paidThrough(o.subscription_start);
    ctx.db.transaction(() => { zet(ctx, orderId, { stappen, cents, gemeld: 0 }); ctx.db.prepare("UPDATE orders SET amount = ? WHERE id = ?").run(amount, orderId); zelfGekozen(ctx, orderId); })();
    event(ctx.db, orderId, "storage-changed", { from: r.stappen * STAP, to: gb, amount, effective });
    const nu = metRuimte(ctx, orderId, b).includes.storageGb;
    await mailKlant(ctx.mail, klant, "De opslag van je cloud is gewijzigd",
      `Hallo,\n\nJe cloud voor ${o.domain} heeft nu ${nu} GB opslag.\n\nVanaf ${dateNl(effective)} betaal je ${euro(amount)} per maand. Er wordt niets extra of terug verrekend voor de lopende maand.\n\nGroet,\nEigen Cloud Dienst`);
    return { ok: true, opslag: ruimteView(ctx, getOrder(ctx.db, orderId)!), amount: { currency: "EUR" as const, value: amount }, effective };
  });
}

/** Bij elke melding van een cloud. Eén bericht bij 90%, één bij vol; pas onder de 80% begint het opnieuw. */
export function kijkRuimte(ctx: Ctx, o: OrderRow, gebruikt: number | null) {
  const b = bundleOf(ctx, o.bundle), gb = b ? metRuimte(ctx, o.id, b).includes.storageGb : 0;
  if (gebruikt === null || !gb || !["ready", "payment_problem"].includes(o.status)) return;
  const pct = Math.floor(gebruikt / (gb * 1e7)), was = ruimteVan(ctx, o.id).gemeld, nu = pct >= 100 ? 100 : pct >= 90 ? Math.max(was, 90) : pct < 80 ? 0 : was;
  if (nu === was) return;
  zet(ctx, o.id, { gemeld: nu });
  if (nu < was) return;
  const titel = nu === 100 ? "Je gebruikt meer opslag dan er bij je pakket zit" : "Je opslag raakt vol";
  const wat = `Je cloud gebruikt ${Math.round(gebruikt / 1e9)} van de ${gb} GB. Hij blijft gewoon werken en er gaat niets weg. ${aanbod(ctx).aan ? "Je kunt opruimen, of opslag bijkopen onder Abonnement." : "Je kunt opruimen, of je aanbieder vragen wat er kan."}`;
  createAnnouncement(ctx, null, { title: titel, body: wat, severity: "info", orderIds: [o.id], endsAt: Date.now() + 14 * 864e5 }, true);
  ctx.track(mailKlant(ctx.mail, getCustomer(ctx.db, o.customer_id)!, titel, `Hallo,\n\n${wat}\n\nGroet,\nEigen Cloud Dienst`));
}

// ───────── Beheer ─────────

export function registerRuimte(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  const beeld = () => ({ ...aanbod(ctx), stapGb: STAP, kostprijs: ctx.cfg.bundles.filter((b) => b.includes.storageGb).map((b) => ({ titel: b.title, prijs: fromCents(kostprijs(ctx, b)) })) });
  app.get("/v1/admin/extra-opslag", admin("offering", async () => beeld()));
  app.put<{ Body: any }>("/v1/admin/extra-opslag", admin<{ Body: any }>("offering", async (s, req) => {
    const b = inhoud(req), p = String(b.prijs ?? "").trim().replace(",", ".");
    if (p && (!/^\d{1,4}(\.\d{1,2})?$/.test(p) || !toCents(p))) throw new UserError(400, "Vul de prijs in als 4,50, of laat hem leeg");
    const n: OpslagAanbod = { aan: b.aan === true, prijs: p ? fromCents(toCents(p)) : null };
    setSetting(ctx.db, "extra_opslag", n); audit(ctx, s, "extra-opslag", null, { ...n });
    return beeld();
  }));
  const van = (id: string) => { const o = getOrder(ctx.db, id); if (!o) throw new UserError(404, "Deze bestelling bestaat niet"); return o; };
  const klant = (o: OrderRow) => { const r = ruimteVan(ctx, o.id); return { opslag: ruimteView(ctx, o), gratisGb: r.gratis_gb, gratisGebruikers: r.gratis_gebruikers }; };
  type Id = { Params: { id: string }; Body: any };
  app.get<Id>("/v1/admin/orders/:id/ruimte", admin<Id>("customers.read", async (_s, req) => klant(van(req.params.id))));
  // Zonder kosten voor de klant; onze kosten gaan omhoog, dus wie het aanbod beheert beslist erover.
  app.put<Id>("/v1/admin/orders/:id/ruimte", admin<Id>("offering", (s, req) => withLock(req.params.id, async () => {
    const o = van(req.params.id), b = inhoud(req), r = ruimteVan(ctx, o.id), gb = Number(b.gratisGb ?? r.gratis_gb), mensen = Number(b.gratisGebruikers ?? r.gratis_gebruikers);
    if (!Number.isInteger(gb) || gb < 0 || gb > 10_000) throw new UserError(400, "Kies 0 tot en met 10000 GB");
    if (!Number.isInteger(mensen) || mensen < 0 || mensen > 100) throw new UserError(400, "Kies 0 tot en met 100 gebruikers");
    ctx.db.transaction(() => { zet(ctx, o.id, { gratis_gb: gb, gratis_gebruikers: mensen, gemeld: 0 }); ruimteErbij(ctx, o.id, gb - r.gratis_gb); })();
    if (o.kit_enc) saveKit(ctx, o.id);
    event(ctx.db, o.id, "ruimte-gegeven", { gb, gebruikers: mensen }); audit(ctx, s, "ruimte", o.id, { gb, gebruikers: mensen });
    return klant(getOrder(ctx.db, o.id)!);
  })));
}
