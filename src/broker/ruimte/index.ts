/**
 * Ruimte per klant: opslag bijkopen in stappen van 100 GB, en wat de aanbieder één klant zonder kosten geeft. De prijs volgt de
 * geschatte kosten van de opslag, tenzij de aanbieder zelf een prijs kiest. Raakt de ruimte vol, dan hoort de klant dat; er wordt
 * nooit iets geblokkeerd en nooit vanzelf iets bijgekocht.
 */
import type { FastifyInstance } from "fastify";
import { type Ctx, bundleOf, withLock } from "../context.js";
import { type OrderRow, event, getCustomer, getOrder, setSetting } from "../db.js";
import { bestelSlot } from "../gereed.js";
import { mailKlant } from "../mail.js";
import { ruimteErbij, zelfGekozen } from "../prijs/kern.js";
import { betaaldTot, nietInJaar } from "../prijs/jaarstand.js";
import { saveKit } from "../provision.js";
import { UserError } from "../fout.js";
import { dateNl, euro, fromCents, toCents } from "../bedrag.js";
import { audit } from "../verslag.js";
import { nietApart } from "../apart/soort.js";
import { type AdminHandler, inhoud } from "../werkplek/vraag.js";
import { subscriptionDescription } from "../abonnement.js";
import { STAP, ruimteVan, zet, metRuimte, bedragVoor, type OpslagAanbod, aanbod, kostprijs, stapPrijs, ruimteView } from "./stand.js";

const MAX_STAPPEN = 100;

// ───────── Aanbod ─────────

// ───────── De klant kiest ─────────

/** `gb` is het totaal dat hij bijkoopt. Net als bij gebruikers geldt het nieuwe bedrag vanaf de volgende betaling. */
export async function zetOpslag(ctx: Ctx, orderId: string, ruw: unknown) {
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!, b = bundleOf(ctx, o.bundle), r = ruimteVan(ctx, orderId), gb = Number(ruw), stappen = gb / STAP;
    if (!Number.isInteger(stappen) || stappen < 0 || stappen > MAX_STAPPEN) throw new UserError(400, `Kies extra opslag in stappen van ${STAP} GB`);
    if (!b) throw new UserError(409, "Je bundel wordt niet meer aangeboden. Kies eerst een andere bundel.");
    nietApart(o); nietInJaar(ctx, o);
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
    const effective: string = sub?.nextPaymentDate ?? betaaldTot(ctx, o);
    ctx.db.transaction(() => { zet(ctx, orderId, { stappen, cents, gemeld: 0 }); ctx.db.prepare("UPDATE orders SET amount = ? WHERE id = ?").run(amount, orderId); zelfGekozen(ctx, orderId); })();
    event(ctx.db, orderId, "storage-changed", { from: r.stappen * STAP, to: gb, amount, effective });
    const nu = metRuimte(ctx, orderId, b).includes.storageGb;
    await mailKlant(ctx.mail, klant, "De opslag van je cloud is gewijzigd",
      `Hallo,\n\nJe cloud voor ${o.domain} heeft nu ${nu} GB opslag.\n\nVanaf ${dateNl(effective)} betaal je ${euro(amount)} per maand. Er wordt niets extra of terug verrekend voor de lopende maand.\n\nGroet,\nEigen Cloud Dienst`);
    return { ok: true, opslag: ruimteView(ctx, getOrder(ctx.db, orderId)!), amount: { currency: "EUR" as const, value: amount }, effective };
  });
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
