/** De eerste betaling van een bestelling: aanmaken bij Mollie, en later alsnog als de klant hem niet had afgemaakt. */
import { betaaldUrl } from "./abonnement.js";
import { APART } from "./apart/soort.js";
import { type Ctx, bundleOf, setStep, withLock } from "./context.js";
import { event, getCustomer, getOrder } from "./db.js";
import { UserError } from "./fout.js";
import { bestelSlot } from "./gereed.js";
import { fromCents } from "./bedrag.js";
import { jaarVan } from "./prijs/jaarstand.js";

/** Een nieuwe betaallink voor deze bestelling. `naam`: hoe de klant bij Mollie komt te heten. */
export async function eersteBetaling(ctx: Ctx, orderId: string, naam?: string): Promise<string> {
  const o = getOrder(ctx.db, orderId)!, klant = getCustomer(ctx.db, o.customer_id)!;
  let mcid = klant.mollie_customer_id;
  if (!mcid) {
    mcid = (await ctx.apis.mollie.createCustomer(naam ?? klant.email, klant.email)).id as string;
    ctx.db.prepare("UPDATE customers SET mollie_customer_id = ? WHERE id = ?").run(mcid, klant.id);
  }
  const jaar = jaarVan(ctx, o.id);
  const p = await ctx.apis.mollie.createPayment({
    amount: { currency: "EUR", value: jaar ? fromCents(jaar.cents) : o.amount }, description: `Eigen Cloud ${bundleOf(ctx, o.bundle)?.title ?? o.bundle}${jaar ? ", een jaar" : ""} — ${o.domain}`,
    redirectUrl: betaaldUrl(ctx, o.id, "first"), webhookUrl: `${ctx.cfg.publicUrl}/v1/mollie/webhook`,
    customerId: mcid, sequenceType: "first", locale: "nl_NL", metadata: { orderId: o.id },
  });
  const link = p?._links?.checkout?.href as string | undefined;
  if (!p?.id || !link) throw new Error("Mollie gaf geen betaallink terug");
  ctx.db.prepare("UPDATE orders SET mollie_payment_id = ? WHERE id = ?").run(p.id, o.id);
  setStep(ctx.db, o.id, "payment", "busy", "Wacht op je betaling");
  return link;
}

/**
 * Bestellen is niet afgemaakt: de betaling afgebroken, mislukt of verlopen, of de betaalpagina gesloten. Loopt de betaling nog, dan
 * is het dezelfde link (zo betaalt niemand twee keer); anders een nieuwe voor dezelfde bestelling.
 */
export async function betaalAlsnog(ctx: Ctx, orderId: string) {
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!;
    if (o.status !== "awaiting_payment") throw new UserError(409, o.status === "cancelled" ? "Deze bestelling loopt niet meer. Bestel opnieuw." : "Deze bestelling is al betaald");
    const dicht = bestelSlot(ctx, getCustomer(ctx.db, o.customer_id)!.email);
    if (dicht) throw new UserError(403, dicht);
    if (o.bundle !== APART && ctx.db.prepare("SELECT 1 FROM orders WHERE domain = ? AND id <> ? AND bundle <> ? AND status NOT IN ('awaiting_payment','cancelled','failed')").get(o.domain, o.id, APART)) throw new UserError(409, "Voor dit domein loopt al een abonnement");
    const p = o.mollie_payment_id ? await ctx.apis.mollie.getPayment(o.mollie_payment_id).catch(() => null) : null;
    if (["paid", "pending", "authorized"].includes(p?.status)) throw new UserError(409, "Je betaling wordt nu verwerkt. Even geduld.");
    const link = p?.status === "open" ? p._links?.checkout?.href as string | undefined : undefined;
    if (link) return { orderId: o.id, checkoutUrl: link };
    const checkoutUrl = await eersteBetaling(ctx, o.id);
    event(ctx.db, o.id, "opnieuw-betalen");
    return { orderId: o.id, checkoutUrl };
  });
}
