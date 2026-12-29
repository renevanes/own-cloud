/**
 * Wat een jaar vast kost. De klant krijgt hooguit terug wat wij er zelf mee besparen: servers die per jaar goedkoper zijn, en elf betalingen
 * minder. Onze vergoeding is over het jaar dus nooit lager dan bij twaalf losse maanden, ook niet als de aanbieder zelf een prijs kiest.
 */
import type { Bundle } from "../config.js";
import { type Ctx, bundleOf, withLock } from "../context.js";
import { type OrderRow, event, getCustomer, getOrder } from "../db.js";
import { todayNl } from "../dag.js";
import { dateNl, euro, fromCents, toCents, vatSplit } from "../bedrag.js";
import { UserError } from "../fout.js";
import { createAnnouncement } from "../mededeling.js";
import { stuurPost, voorKlant } from "../post.js";
import { JAAR, jaarInstelling, lopendJaar, zetJaarInstelling } from "./jaarstand.js";
import { plusDagen, voorwaarden } from "./kern.js";
import { domeinApart, domeinPrijs } from "./domeinnaam.js";
import { domeinenKan } from "../eigendom.js";
import { getoond, kostenJaar, kostenVan, type Plek } from "./kosten.js";

/** De laagste prijs per maand (centen, incl. btw) bij een jaar vooruit. Null als een jaar ons niets scheelt, of als we de kosten niet kennen. */
export function laagste(ctx: Ctx, b: Plek, maandprijs: string): number | null {
  const btw = ctx.cfg.vatPercent, vol = toCents(maandprijs), maand = kostenVan(ctx, b), jaar = kostenJaar(ctx, b);
  if (maand === null || jaar === null) return null;
  const over = (vatSplit(vol, btw).excl - maand) * JAAR;
  if (over < 0) return null;
  let p = Math.max(1, Math.floor(((jaar + over) * (100 + btw)) / 100 / JAAR) - 1);
  while (vatSplit(p * JAAR, btw).excl - jaar < over) p++;
  return p < vol ? p : null;
}

/** Wat het jaar per maand kost: wat de aanbieder koos, maar nooit onder de laagste prijs. Los van of de keuze voor klanten aanstaat. */
function jaarprijs(ctx: Ctx, b: Bundle) {
  const laag = laagste(ctx, b, b.monthly.value), eigen = jaarInstelling(ctx).prijzen[b.id];
  if (laag === null) return null;
  const perMaand = Math.max(laag, eigen ? toCents(eigen) : 0);
  return perMaand < toCents(b.monthly.value) ? { laag, perMaand, totaal: perMaand * JAAR } : { laag, perMaand: null, totaal: null };
}

/** Staat een jaar vast in de voorwaarden? Pas dan mogen klanten het kiezen. */
export const jaarVoorwaarden = (ctx: Ctx) => voorwaarden(ctx, [/een jaar vast/i, /geen geld terug/i]);

/** Wat een klant bij dit pakket kan kiezen, of null. */
export function jaarAanbod(ctx: Ctx, b: Bundle): { perMaand: number; totaal: number } | null {
  if (!jaarInstelling(ctx).aan || jaarVoorwaarden(ctx) === "mist") return null;
  const j = jaarprijs(ctx, b);
  return j?.perMaand ? { perMaand: j.perMaand, totaal: j.totaal } : null;
}
/** Hetzelfde aanbod, met per maand iets erbij (centen): een domeinnaam die apart telt. */
export const jaarErbij = (j: { perMaand: number; totaal: number }, cents: number) => ({ perMaand: j.perMaand + cents, totaal: j.totaal + cents * JAAR });
/** Zoals de app het krijgt. */
export function jaarVoorApp(ctx: Ctx, b: Bundle) { const j = jaarAanbod(ctx, b); return j ? { jaar: { value: fromCents(j.perMaand), totaal: fromCents(j.totaal) } } : {}; }

/** Wat dit pakket kost voor wie zijn domeinnaam via ons neemt, als we die apart rekenen. Zo rekent de app zelf niets uit. */
export function metDomein(ctx: Ctx, b: Bundle) {
  if (!domeinenKan(ctx) || !domeinApart(ctx)) return {};
  const cents = domeinPrijs(ctx), value = fromCents(toCents(b.monthly.value) + cents), j = jaarAanbod(ctx, b), met = j && jaarErbij(j, cents);
  return { metDomein: { monthly: { ...b.monthly, value }, verdeling: getoond(ctx, value, { ...b, domein: true }), ...(met ? { jaar: { value: fromCents(met.perMaand), totaal: fromCents(met.totaal) } } : {}) } };
}

// ───────── Beheer ─────────

export const jaarBeheer = (ctx: Ctx) => ({
  aan: jaarInstelling(ctx).aan, voorwaarden: jaarVoorwaarden(ctx),
  pakketten: ctx.cfg.bundles.map((b) => {
    const j = jaarprijs(ctx, b), geld = (c: number | null | undefined) => (c ? fromCents(c) : null);
    return { id: b.id, titel: b.title, maand: b.monthly.value, laagste: geld(j?.laag), eigen: jaarInstelling(ctx).prijzen[b.id] ?? null, perMaand: geld(j?.perMaand), totaal: geld(j?.totaal) };
  }),
});

export function zetJaar(ctx: Ctx, body: { aan?: unknown; prijzen?: unknown }) {
  const nu = jaarInstelling(ctx), prijzen = { ...nu.prijzen };
  for (const [id, ruw] of Object.entries((body.prijzen ?? {}) as Record<string, unknown>)) {
    const b = bundleOf(ctx, id), t = String(ruw ?? "").trim().replace(",", ".");
    if (!b) throw new UserError(400, "Deze bundel bestaat niet");
    if (!t) { delete prijzen[id]; continue; }
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) throw new UserError(400, `${b.title}: vul een bedrag in zoals 24,50, of laat het leeg`);
    const laag = laagste(ctx, b, b.monthly.value), cents = toCents(t);
    if (laag === null) throw new UserError(409, `${b.title}: een jaar vast scheelt ons nu niets. Vul bij Kosten eerst in wat een server per jaar kost.`);
    if (cents < laag) throw new UserError(409, `${b.title}: lager dan ${euro(laag)} per maand kan niet. Dan houden we minder over dan bij losse maanden.`);
    if (cents >= toCents(b.monthly.value)) throw new UserError(400, `${b.title}: een jaar vast moet goedkoper zijn dan ${euro(b.monthly.value)} per maand`);
    prijzen[id] = fromCents(cents);
  }
  if (body.aan !== undefined && typeof body.aan !== "boolean") throw new UserError(400, "Kies aan of uit");
  zetJaarInstelling(ctx, { aan: body.aan ?? nu.aan, prijzen });
}

// ───────── Het jaar loopt af ─────────

/** Zoveel dagen vooraf hoort de klant dat zijn jaar afloopt en wat hij daarna betaalt. De voorwaarden beloven er minstens 30. */
export const HERINNER = 45;
const bericht = (tot: string, perMaand: string) => ({
  title: `Je jaar loopt af op ${dateNl(tot)}`,
  body: `Je jaar loopt af op ${dateNl(tot)}. Daarna loopt je abonnement per maand door, voor ${euro(perMaand)} per maand. Vanaf dan kun je elke maand opzeggen. Wil je niet doorgaan? Zeg dan voor die dag op in de app, onder Abonnement.`,
});
/** Eén keer per jaar vast, in de app en per mail. */
export async function jaarHerinnering(ctx: Ctx, vandaag = todayNl()) {
  const rijen = ctx.db.prepare(`SELECT o.* FROM orders o JOIN prijs_jaar j ON j.order_id = o.id WHERE j.herinnerd_at IS NULL AND o.paid_at IS NOT NULL AND o.paid_at < ?
    AND o.status IN ('ready','payment_problem','provisioning','paid','suspended') LIMIT 50`).all(Date.parse(`${plusDagen(vandaag, HERINNER - 364)}T00:00:00Z`)) as OrderRow[];
  let gemeld = 0;
  for (const { id } of rijen) await withLock(id, async () => {
    const o = getOrder(ctx.db, id)!, j = lopendJaar(ctx, o, vandaag);
    if (j && j.tot > plusDagen(vandaag, HERINNER)) return;
    ctx.db.transaction(() => {
      ctx.db.prepare("UPDATE prijs_jaar SET herinnerd_at = ? WHERE order_id = ?").run(Date.now(), id);
      if (!j || o.status === "cancelled") return;
      const t = bericht(j.tot, o.amount);
      createAnnouncement(ctx, null, { ...t, severity: "info", orderIds: [id], endsAt: Date.parse(j.tot) }, true);
      voorKlant(ctx, getCustomer(ctx.db, o.customer_id)!, t.title, `Hallo,\n\n${t.body}\n\nGroet,\nEigen Cloud Dienst`, `jaar:${id}`);
      event(ctx.db, id, "jaar-loopt-af", { tot: j.tot, amount: o.amount }); gemeld++;
    })();
  });
  if (gemeld) ctx.track(stuurPost(ctx));
}
