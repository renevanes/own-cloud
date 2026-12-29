/** Extra ruimte: hoeveel een cloud heeft, wat het kost en of het vol raakt. */
import { type Ctx, bundleOf } from "../context.js";
import type { Bundle } from "../config.js";
import { fromCents, toCents } from "../bedrag.js";
import { amountFor } from "../abonnement.js";
import { perGb } from "../prijs/tarief.js";
import { getSetting, type OrderRow, getCustomer, getOrder } from "../db.js";
import { domeinCents, viaOns } from "../prijs/domeinnaam.js";
import { createAnnouncement } from "../mededeling.js";
import { mailKlant } from "../mail.js";

export const STAP = 100;
export interface Rij { stappen: number; cents: number; gratis_gb: number; gratis_gebruikers: number; gemeld: number }
export const ruimteVan = (ctx: Ctx, orderId: string): Rij =>
  (ctx.db.prepare("SELECT stappen, cents, gratis_gb, gratis_gebruikers, gemeld FROM ruimte WHERE order_id = ?").get(orderId) as Rij | undefined) ?? { stappen: 0, cents: 0, gratis_gb: 0, gratis_gebruikers: 0, gemeld: 0 };
export function zet(ctx: Ctx, orderId: string, v: Partial<Rij>) {
  const n = { ...ruimteVan(ctx, orderId), ...v };
  ctx.db.prepare(`INSERT INTO ruimte (order_id, stappen, cents, gratis_gb, gratis_gebruikers, gemeld) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET stappen = excluded.stappen, cents = excluded.cents, gratis_gb = excluded.gratis_gb, gratis_gebruikers = excluded.gratis_gebruikers, gemeld = excluded.gemeld`)
    .run(orderId, n.stappen, n.cents, n.gratis_gb, n.gratis_gebruikers, n.gemeld);
}
/** De bundel zoals deze klant hem heeft: met de opslag en gebruikers die er voor hem bij zitten, en of zijn domeinnaam via ons loopt. */
export function metRuimte(ctx: Ctx, orderId: string, b: Bundle): Bundle;
export function metRuimte(ctx: Ctx, orderId: string, b: Bundle | undefined): Bundle | undefined;
export function metRuimte(ctx: Ctx, orderId: string, b: Bundle | undefined) {
  if (!b) return b;
  const r = ruimteVan(ctx, orderId), o = getOrder(ctx.db, orderId);
  return { ...b, ...(o && viaOns(o.domain_mode) ? { domein: true as const } : {}), includes: { ...b.includes, storageGb: b.includes.storageGb + r.stappen * STAP + r.gratis_gb, users: b.includes.users + r.gratis_gebruikers } };
}
/** Maandbedrag van deze klant bij een bundel: de bundel, extra gebruikers, de opslag die hij bijkocht en zijn domeinnaam als die apart telt. */
export const bedragVoor = (ctx: Ctx, orderId: string, b: Bundle, extraGebruikers: number, opslagCents = ruimteVan(ctx, orderId).cents) => fromCents(toCents(amountFor(b, extraGebruikers)) + opslagCents + domeinCents(ctx, getOrder(ctx.db, orderId)?.domain_mode ?? "own"));
/** `prijs`: per 100 GB per maand, met btw; null = de geschatte kosten met btw. Staat uit tot de aanbieder het aanzet. */
export interface OpslagAanbod { aan: boolean; prijs: string | null }
export const aanbod = (ctx: Ctx): OpslagAanbod => ({ aan: false, prijs: null, ...getSetting<Partial<OpslagAanbod>>(ctx.db, "extra_opslag") });
export const kostprijs = (ctx: Ctx, b: Bundle) => Math.ceil(Number((STAP * perGb(ctx.cfg.costs, b.storage) * (100 + ctx.cfg.vatPercent)).toFixed(6)));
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
