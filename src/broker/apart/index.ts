/**
 * Alleen hulp: de tussenvorm. De servers, opslag en domeinnaam staan op naam van de klant en hij betaalt die zelf aan zijn hostingbedrijf.
 * De aanbieder krijgt een vaste vergoeding voor hulp en meekijken naar de techniek, en krijgt geen enkele sleutel van de cloud.
 * Stopt het abonnement, dan blijft de cloud gewoon draaien.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Bundle } from "../config.js";
import { type Ctx, DOMAIN, normDomain, setStep, todayNl } from "../context.js";
import { type CustomerRow, type OrderRow, event, getCustomer, getOrder, getSetting, orderState, patchState, setSetting, setStatus, sha256 } from "../db.js";
import { UserError } from "../billing.js";
import { bestelSlot } from "../gereed.js";
import { fromCents, toCents } from "../invoice.js";
import { mailKlant } from "../mail.js";
import { zetBasis } from "../prijs/kern.js";
import { readSecrets, writeSecrets } from "../provision.js";
import { audit } from "../staff.js";
import { type AdminHandler, inhoud } from "../werkplek/index.js";

/** Het "pakket" van zo'n bestelling. Staat niet in het aanbod: je bestelt het vanuit een cloud die je al hebt. */
export const APART = "alleen-hulp";
export const isApart = (o: Pick<OrderRow, "bundle">) => o.bundle === APART;

/** `prijs`: per maand, met btw. Staat uit tot de aanbieder het aanzet. */
export interface Aanbod { aan: boolean; prijs: string }
export const aanbod = (ctx: Ctx): Aanbod => ({ aan: false, prijs: "7.50", ...getSetting<Partial<Aanbod>>(ctx.db, "alleen_hulp") });
export const apartBundel = (ctx: Ctx): Bundle => ({
  id: APART, title: "Alleen hulp", description: "", monthly: { currency: "EUR", value: aanbod(ctx).prijs }, extraUserMonthly: null, placement: [], storage: [],
  includes: { dataServers: 0, witnesses: 0, storageGb: 0, mail: false, domain: false, users: 0 },
});
/** Voor de app: wat het kost, of niets als deze aanbieder het niet doet. */
export const apartInfo = (ctx: Ctx) => (aanbod(ctx).aan ? { monthly: apartBundel(ctx).monthly } : null);
/** De hulp is afgelopen: dan neemt de Dienst ook geen meldingen van die cloud meer aan. */
export const apartVoorbij = (o: OrderRow) => isApart(o) && o.status === "cancelled" && (!o.ends_at || o.ends_at <= todayNl());
/** Dingen die alleen kunnen als wij de servers regelen. */
export function nietApart(o: OrderRow) { if (isApart(o)) throw new UserError(409, "Dit regel je zelf: de servers en het adres staan op jouw naam"); }

export async function bestelApart(ctx: Ctx, klant: CustomerRow, b: Record<string, unknown>) {
  const slot = bestelSlot(ctx, klant.email);
  if (slot) throw new UserError(403, slot);
  if (!aanbod(ctx).aan) throw new UserError(409, "Deze aanbieder geeft geen hulp bij een cloud die je zelf regelt");
  if (b.acceptTerms !== true) throw new UserError(400, "Ga akkoord met de voorwaarden om te bestellen");
  const domein = normDomain(b.domain as string);
  if (!DOMAIN.test(domein)) throw new UserError(400, "Dat is geen geldige domeinnaam (bijvoorbeeld: jouwnaam.nl)");
  if (ctx.db.prepare("SELECT 1 FROM orders WHERE domain = ? AND customer_id = ? AND status NOT IN ('awaiting_payment','cancelled','failed')").get(domein, klant.id)) throw new UserError(409, "Voor dit domein loopt al een abonnement");
  // Nog niet betaald? Dan dezelfde betaling opnieuw openen, zodat niemand twee keer betaalt.
  const open = ctx.db.prepare("SELECT id, mollie_payment_id AS p FROM orders WHERE domain = ? AND customer_id = ? AND bundle = ? AND status = 'awaiting_payment' ORDER BY created_at DESC").get(domein, klant.id, APART) as { id: string; p: string | null } | undefined;
  if (open?.p) {
    const p = await ctx.apis.mollie.getPayment(open.p).catch(() => null), link = p?.status === "open" ? p._links?.checkout?.href as string | undefined : undefined;
    if (link) return { orderId: open.id, checkoutUrl: link };
  }
  const id = crypto.randomBytes(8).toString("hex"), bundel = apartBundel(ctx);
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO orders (id, customer_id, bundle, domain, domain_mode, status, amount, state, created_at) VALUES (?, ?, ?, ?, 'own', 'awaiting_payment', ?, '{}', ?)").run(id, klant.id, APART, domein, bundel.monthly.value, Date.now());
    const stap = ctx.db.prepare("INSERT INTO steps (order_id, id, pos, label, state, detail, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    stap.run(id, "payment", 0, "Betaling", "busy", "Wacht op je betaling", Date.now()); stap.run(id, "koppelen", 1, "Je cloud koppelen", "wait", null, Date.now());
  })();
  try {
    let mcid = klant.mollie_customer_id;
    if (!mcid) {
      mcid = (await ctx.apis.mollie.createCustomer(klant.email, klant.email)).id as string;
      ctx.db.prepare("UPDATE customers SET mollie_customer_id = ? WHERE id = ?").run(mcid, klant.id);
    }
    const p = await ctx.apis.mollie.createPayment({
      amount: bundel.monthly, description: `Eigen Cloud ${bundel.title} — ${domein}`, redirectUrl: `${ctx.cfg.publicUrl}/betaald?order=${id}`, webhookUrl: `${ctx.cfg.publicUrl}/v1/mollie/webhook`,
      customerId: mcid, sequenceType: "first", locale: "nl_NL", metadata: { orderId: id },
    });
    const checkoutUrl = p?._links?.checkout?.href as string | undefined;
    if (!p?.id || !checkoutUrl) throw new Error("Mollie gaf geen betaallink terug");
    ctx.db.prepare("UPDATE orders SET mollie_payment_id = ? WHERE id = ?").run(p.id, id);
    event(ctx.db, id, "order-created", { bundle: APART });
    return { orderId: id, checkoutUrl };
  } catch (e) {
    ctx.db.prepare("DELETE FROM steps WHERE order_id = ?").run(id); ctx.db.prepare("DELETE FROM events WHERE order_id = ?").run(id); ctx.db.prepare("DELETE FROM orders WHERE id = ?").run(id);
    console.error(`[dienst] betaling alleen hulp: ${(e as Error).message}`);
    throw new UserError(502, "Betalen lukt nu even niet. Probeer het zo opnieuw.");
  }
}

/** Na de betaling: een code waarmee de cloud meldt hoe het gaat. Hij opent niets. Kan zonder gevolgen vaker draaien. */
export async function apartKlaar(ctx: Ctx, o: OrderRow) {
  const eerste = !readSecrets(ctx, o).dnsToken;
  if (eerste) {
    const token = crypto.randomBytes(32).toString("hex");
    writeSecrets(ctx, o.id, { dnsToken: token });
    ctx.db.prepare("UPDATE orders SET dns_token_hash = ? WHERE id = ?").run(sha256(token), o.id);
    zetBasis(ctx, o.id);
  }
  setStep(ctx.db, o.id, "koppelen", "done");
  setStatus(ctx.db, o.id, "ready");
  if (!eerste) return "ready" as const;
  event(ctx.db, o.id, "ready");
  await mailKlant(ctx.mail, getCustomer(ctx.db, o.customer_id)!, "Je kunt nu om hulp vragen",
    `Hallo,\n\nJe abonnement voor hulp bij ${o.domain} loopt. Je servers, opslag en adres blijven op jouw naam staan, en die betaal je zelf aan je hostingbedrijf.\n\nJe cloud meldt ons vanaf nu of de techniek goed werkt. Wat erin staat, zien we niet. Een vraag stel je in de app, onder Abonnement.\n\nGroet,\nEigen Cloud Dienst`);
  return "ready" as const;
}
export function koppeling(ctx: Ctx, o: OrderRow) {
  const token = isApart(o) && ["ready", "payment_problem"].includes(o.status) ? readSecrets(ctx, o).dnsToken : undefined;
  if (!token) throw new UserError(409, "Je abonnement is nog niet klaar. Even geduld.");
  return { orderId: o.id, token };
}

export function registerApart(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  const beeld = () => ({ ...aanbod(ctx), klanten: (ctx.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE bundle = ? AND status IN ('ready','payment_problem')").get(APART) as { n: number }).n });
  app.get("/v1/admin/alleen-hulp", admin("offering", async () => beeld()));
  app.put<{ Body: any }>("/v1/admin/alleen-hulp", admin<{ Body: any }>("offering", async (s, req) => {
    const b = inhoud(req), p = String(b.prijs ?? "").trim().replace(",", ".");
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(p) || toCents(p) < 100) throw new UserError(400, "Vul een prijs in van minstens 1 euro, bijvoorbeeld 7,50");
    const n: Aanbod = { aan: b.aan === true, prijs: fromCents(toCents(p)) };
    setSetting(ctx.db, "alleen_hulp", n); audit(ctx, s, "alleen-hulp", null, { ...n });
    return beeld();
  }));
}
