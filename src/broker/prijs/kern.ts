/**
 * De jaarlijkse prijsherziening. Een lopend abonnement gaat omhoog of omlaag met de geschatte kosten; onze vergoeding blijft gelijk.
 *
 * Per cloud onthouden we bij welke servers en welke kosten zijn bedrag hoort (`prijs_basis`). Een herziening rekent het verschil met
 * de kosten van nu. Er wordt nooit vanzelf iets duurder: een eigenaar ziet de lijst en bevestigt hem, klanten horen het 60 dagen
 * vooraf, en pas de eerste betaling op of na de ingangsdatum heeft het nieuwe bedrag.
 */
import crypto from "node:crypto";
import { type Ctx, bundleOf, todayNl, withLock } from "../context.js";
import { type Db, type OrderRow, event, getCustomer, getOrder, getSetting } from "../db.js";
import { UserError } from "../billing.js";
import { getBrand, hostedDoc } from "../brand.js";
import { dateNl, euro, fromCents, toCents } from "../invoice.js";
import { currentDoc } from "../juridisch.js";
import { mailKlant } from "../mail.js";
import type { StaffRow } from "../staff.js";
import { createAnnouncement, endAnnouncement } from "../support.js";
import { metRuimte } from "../ruimte/index.js";
import { type Plek, kostenVan, zetTonen } from "./kosten.js";

export const VOORAF = 60;

export const prijsTabellen = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS prijs_basis (order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, bundel TEXT NOT NULL, plek TEXT NOT NULL, kosten INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS prijs_herzieningen (id TEXT PRIMARY KEY, ingang TEXT NOT NULL, door TEXT, at INTEGER NOT NULL, ingetrokken_at INTEGER);
  CREATE TABLE IF NOT EXISTS prijs_wijzigingen (
    herziening_id TEXT NOT NULL REFERENCES prijs_herzieningen(id), order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    oud TEXT NOT NULL, nieuw TEXT NOT NULL, kosten_oud INTEGER NOT NULL, kosten_nieuw INTEGER NOT NULL, stand TEXT NOT NULL,
    bericht_id TEXT, gemaild INTEGER NOT NULL DEFAULT 0, volgende_at INTEGER NOT NULL DEFAULT 0, klaar_at INTEGER, PRIMARY KEY (herziening_id, order_id));
`);

export const plusDagen = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const jaarLater = (d: string) => `${Number(d.slice(0, 4)) + 1}${d.slice(4).replace("-02-29", "-03-01")}`;

// ───────── Waar een bedrag bij hoort ─────────

interface Basis { bundel: string; plek: Plek; kosten: number }
function lees(ctx: Ctx, o: OrderRow): Basis | null {
  const r = ctx.db.prepare("SELECT bundel, plek, kosten FROM prijs_basis WHERE order_id = ?").get(o.id) as { bundel: string; plek: string; kosten: number } | undefined;
  return r && r.bundel === o.bundle ? { ...r, plek: JSON.parse(r.plek) as Plek } : null;
}
/** Het bedrag is nu gekozen (besteld, van bundel gewisseld, gebruikers erbij): vanaf hier tellen verschillen in kosten. */
export function zetBasis(ctx: Ctx, orderId: string) {
  const o = getOrder(ctx.db, orderId)!, b = metRuimte(ctx, o.id, bundleOf(ctx, o.bundle)), kosten = kostenVan(ctx, b);
  ctx.db.prepare("DELETE FROM prijs_basis WHERE order_id = ?").run(o.id);
  if (b && kosten !== null) ctx.db.prepare("INSERT INTO prijs_basis (order_id, bundel, plek, kosten, at) VALUES (?, ?, ?, ?, ?)")
    .run(o.id, o.bundle, JSON.stringify({ placement: b.placement, storage: b.storage, includes: b.includes }), kosten, Date.now());
}
/** De aanbieder geeft opslag weg of neemt die terug: de kosten schuiven mee, zonder dat een herziening dat aan de klant rekent. */
export function ruimteErbij(ctx: Ctx, orderId: string, gb: number) {
  const b = lees(ctx, getOrder(ctx.db, orderId)!);
  if (!b) return zetBasis(ctx, orderId);
  const plek = { ...b.plek, includes: { ...b.plek.includes, storageGb: b.plek.includes.storageGb + gb } }, was = kostenVan(ctx, b.plek), nu = kostenVan(ctx, plek);
  ctx.db.prepare("UPDATE prijs_basis SET plek = ?, kosten = ? WHERE order_id = ?").run(JSON.stringify(plek), was === null || nu === null ? b.kosten : b.kosten + nu - was, orderId);
}
const LOPEND = "o.paid_at IS NOT NULL AND o.status IN ('ready','payment_problem','paid','provisioning','suspended')";
const lopend = (ctx: Ctx) => ctx.db.prepare(`SELECT o.* FROM orders o WHERE ${LOPEND} ORDER BY o.domain`).all() as OrderRow[];
/** Voor elke cloud die nog niets heeft. Draait ook vlak voordat de kosten of een bundel wijzigen, zodat dat verschil meetelt. */
export function legVast(ctx: Ctx) { for (const o of lopend(ctx)) if (!lees(ctx, o)) zetBasis(ctx, o.id); }
/** De servers en opslag waar deze klant voor betaalt; ook als de bundel intussen anders is samengesteld. */
export const plekVan = (ctx: Ctx, o: OrderRow): Plek | undefined => lees(ctx, o)?.plek ?? bundleOf(ctx, o.bundle);

/** Bij het starten. Een Dienst zonder klanten laat de verdeling zien; een bestaande aanbieder zet dat zelf aan. */
export function startPrijs(ctx: Ctx) {
  if (getSetting<boolean>(ctx.db, "prijs_tonen") === null) zetTonen(ctx, !ctx.db.prepare("SELECT 1 FROM orders LIMIT 1").get());
  legVast(ctx);
}

// ───────── Het voorstel ─────────

export interface Regel { orderId: string; domein: string; bundel: string; oud: string; nieuw: string; kostenOud: string; kostenNieuw: string }

/** Wie wat gaat betalen. `kenmerk` hoort bij precies deze lijst: verandert er iets, dan moet de eigenaar opnieuw kijken. */
export function voorstel(ctx: Ctx) {
  legVast(ctx);
  const regels: Regel[] = [], onbekend: string[] = [];
  let gelijk = 0;
  for (const o of lopend(ctx)) {
    const b = lees(ctx, o), nu = b && kostenVan(ctx, b.plek);
    if (!b || nu === null) { onbekend.push(o.domain); continue; }
    const oud = toCents(o.amount), nieuw = oud + Math.round((nu - b.kosten) * (100 + ctx.cfg.vatPercent) / 100);
    if (nieuw <= 0) { onbekend.push(o.domain); continue; }
    if (nieuw === oud) { gelijk++; continue; }
    regels.push({ orderId: o.id, domein: o.domain, bundel: bundleOf(ctx, o.bundle)?.title ?? o.bundle, oud: fromCents(oud), nieuw: fromCents(nieuw), kostenOud: fromCents(b.kosten), kostenNieuw: fromCents(nu) });
  }
  return { regels, gelijk, onbekend, kenmerk: crypto.createHash("sha256").update(JSON.stringify(regels)).digest("hex").slice(0, 32) };
}

/** Staat de afspraak over herzien in de voorwaarden? "eigen" = de aanbieder heeft een eigen pagina, die kunnen we niet nakijken. */
export function voorwaarden(ctx: Ctx): "goed" | "mist" | "eigen" {
  const doc = currentDoc(ctx, "voorwaarden"), link = getBrand(ctx).termsUrl;
  if (link && link !== hostedDoc(ctx, "voorwaarden")) return "eigen";
  return doc && /één keer per jaar/i.test(doc.body) && /60 dagen/.test(doc.body) ? "goed" : "mist";
}

export interface Herziening { id: string; ingang: string; door: string | null; at: number; ingetrokken_at: number | null }
const alle = (ctx: Ctx) => ctx.db.prepare("SELECT * FROM prijs_herzieningen ORDER BY at DESC").all() as Herziening[];

/** De vroegste dag waarop een nieuwe herziening mag ingaan: 60 dagen vooraf gemeld, en een jaar na de vorige. */
export function vroegste(ctx: Ctx, vandaag = todayNl()) {
  const vorige = alle(ctx).find((h) => !h.ingetrokken_at), eerst = plusDagen(vandaag, VOORAF);
  const jaar = vorige ? jaarLater(vorige.ingang) : "";
  return jaar > eerst ? jaar : eerst;
}

export const herzieningen = (ctx: Ctx) => alle(ctx).map((h) => {
  const w = ctx.db.prepare("SELECT stand, gemaild FROM prijs_wijzigingen WHERE herziening_id = ?").all(h.id) as { stand: string; gemaild: number }[];
  const n = (s: string) => w.filter((x) => x.stand === s).length;
  return { id: h.id, ingang: h.ingang, at: h.at, ingetrokken: !!h.ingetrokken_at, klanten: w.length, gemaild: w.filter((x) => x.gemaild).length, gepland: n("gepland"), klaar: n("klaar"), vervallen: n("vervallen") };
});

// ───────── Bevestigen en intrekken ─────────

const bericht = (ingang: string, r: Regel) => ({
  title: `Je prijs verandert op ${dateNl(ingang)}`,
  body: `Vanaf je eerste betaling op of na ${dateNl(ingang)} betaal je ${euro(r.nieuw)} per maand. Nu is dat ${euro(r.oud)}. De geschatte kosten voor je servers, opslag, betalingen en domeinnaam gaan van ${euro(r.kostenOud)} naar ${euro(r.kostenNieuw)} per maand, zonder btw. Onze eigen vergoeding blijft gelijk. Wil je dit niet? Dan kun je tot die tijd kosteloos opzeggen in de app, onder Abonnement.`,
});
const ingetrokken = (oud: string) => ({ title: "Je prijs verandert toch niet", body: `De aangekondigde prijswijziging gaat niet door. Je blijft ${euro(oud)} per maand betalen.` });

export async function bevestig(ctx: Ctx, door: StaffRow, body: { ingang?: unknown; kenmerk?: unknown; akkoord?: unknown }) {
  const ingang = String(body.ingang ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ingang) || Number.isNaN(Date.parse(ingang)) || plusDagen(ingang, 0) !== ingang) throw new UserError(400, "Kies een ingangsdatum");
  const eerst = vroegste(ctx);
  if (ingang < eerst) throw new UserError(400, `De nieuwe prijs kan op zijn vroegst ingaan op ${dateNl(eerst)}`);
  if (ingang > plusDagen(eerst, 366)) throw new UserError(400, "Kies een datum binnen een jaar");
  if (voorwaarden(ctx) === "mist") throw new UserError(409, "In je voorwaarden staat nog niet dat je de prijs één keer per jaar herziet. Publiceer eerst de nieuwe tekst.");
  if (body.akkoord !== true) throw new UserError(400, "Bevestig dat je voorwaarden dit toestaan en dat een jurist ze heeft nagekeken");
  const v = voorstel(ctx);
  if (!v.regels.length) throw new UserError(409, "Er verandert voor niemand iets");
  if (body.kenmerk !== v.kenmerk) throw new UserError(409, "De bedragen zijn intussen veranderd. Kijk de lijst opnieuw na.");
  const id = crypto.randomBytes(8).toString("hex");
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO prijs_herzieningen (id, ingang, door, at) VALUES (?, ?, ?, ?)").run(id, ingang, door.id, Date.now());
    for (const r of v.regels) {
      const a = createAnnouncement(ctx, door, { ...bericht(ingang, r), severity: "info", orderIds: [r.orderId], endsAt: Date.parse(plusDagen(ingang, 31)) }, true);
      ctx.db.prepare("INSERT INTO prijs_wijzigingen (herziening_id, order_id, oud, nieuw, kosten_oud, kosten_nieuw, stand, bericht_id) VALUES (?, ?, ?, ?, ?, ?, 'gepland', ?)")
        .run(id, r.orderId, r.oud, r.nieuw, toCents(r.kostenOud), toCents(r.kostenNieuw), a.id);
      event(ctx.db, r.orderId, "price-announced", { from: r.oud, to: r.nieuw, date: ingang });
    }
  })();
  // De app is al bijgewerkt; mail gaat erachteraan, zodat een trage mailserver niets tegenhoudt.
  ctx.track((async () => {
    for (const r of v.regels) {
      const t = bericht(ingang, r);
      if (await mailKlant(ctx.mail, getCustomer(ctx.db, getOrder(ctx.db, r.orderId)!.customer_id)!, t.title, `Hallo,\n\n${t.body}\n\nGroet,\nEigen Cloud Dienst`))
        ctx.db.prepare("UPDATE prijs_wijzigingen SET gemaild = 1 WHERE herziening_id = ? AND order_id = ?").run(id, r.orderId);
    }
  })());
  return { id, klanten: v.regels.length };
}

type Wijziging = { herziening_id: string; order_id: string; oud: string; nieuw: string; kosten_nieuw: number; bericht_id: string | null; ingang: string };
const GEPLAND = "SELECT w.*, h.ingang FROM prijs_wijzigingen w JOIN prijs_herzieningen h ON h.id = w.herziening_id WHERE w.stand = 'gepland' AND h.ingetrokken_at IS NULL";
export const geplandVoor = (ctx: Ctx, orderId: string) => ctx.db.prepare(`${GEPLAND} AND w.order_id = ?`).get(orderId) as Wijziging | undefined;
const zetStand = (ctx: Ctx, w: Wijziging, stand: string) => ctx.db.prepare("UPDATE prijs_wijzigingen SET stand = ?, klaar_at = ? WHERE herziening_id = ? AND order_id = ?").run(stand, Date.now(), w.herziening_id, w.order_id);

export function trekIn(ctx: Ctx, door: StaffRow, id: string) {
  const h = alle(ctx).find((x) => x.id === id);
  if (!h || h.ingetrokken_at) throw new UserError(404, "Deze herziening bestaat niet of is al ingetrokken");
  if (ctx.db.prepare("SELECT 1 FROM prijs_wijzigingen WHERE herziening_id = ? AND stand = 'klaar'").get(id)) throw new UserError(409, "Voor een deel van je klanten is het nieuwe bedrag al ingesteld. Intrekken kan niet meer.");
  const rijen = ctx.db.prepare(`${GEPLAND} AND h.id = ?`).all(id) as Wijziging[];
  ctx.db.transaction(() => {
    ctx.db.prepare("UPDATE prijs_herzieningen SET ingetrokken_at = ? WHERE id = ?").run(Date.now(), id);
    for (const w of rijen) {
      if (w.bericht_id) endAnnouncement(ctx, w.bericht_id);
      createAnnouncement(ctx, door, { ...ingetrokken(w.oud), severity: "info", orderIds: [w.order_id], endsAt: Date.now() + 30 * 864e5 }, true);
      event(ctx.db, w.order_id, "price-withdrawn", { date: h.ingang });
    }
  })();
  ctx.track((async () => {
    for (const w of rijen) { const t = ingetrokken(w.oud); await mailKlant(ctx.mail, getCustomer(ctx.db, getOrder(ctx.db, w.order_id)!.customer_id)!, t.title, `Hallo,\n\n${t.body}\n\nGroet,\nEigen Cloud Dienst`); }
  })());
}

/** De klant koos zelf een ander bedrag (andere bundel, gebruikers erbij of eraf): dat gaat voor, en vanaf hier tellen we opnieuw. */
export function zelfGekozen(ctx: Ctx, orderId: string) {
  const w = geplandVoor(ctx, orderId);
  if (w) { zetStand(ctx, w, "vervallen"); if (w.bericht_id) endAnnouncement(ctx, w.bericht_id); }
  zetBasis(ctx, orderId);
}

// ───────── Doorvoeren ─────────

/**
 * Zet het nieuwe bedrag in het abonnement bij Mollie. Dat geldt dan voor alle betalingen die nog komen, dus het mag pas als de
 * volgende betaling op of na de ingangsdatum valt: de laatste betaling met het oude bedrag is dan al gemaakt.
 */
export async function voerDoor(ctx: Ctx, vandaag = todayNl()) {
  const rijen = (ctx.db.prepare(`${GEPLAND} AND w.volgende_at <= ? AND h.ingang <= ? LIMIT 50`).all(Date.now(), plusDagen(vandaag, 31)) as Wijziging[]);
  for (const w of rijen) await eenCloud(ctx, w);
}
async function eenCloud(ctx: Ctx, w: Wijziging) {
  const later = () => ctx.db.prepare("UPDATE prijs_wijzigingen SET volgende_at = ? WHERE herziening_id = ? AND order_id = ?").run(Date.now() + 6 * 3600e3, w.herziening_id, w.order_id);
  await withLock(w.order_id, async () => {
    const o = getOrder(ctx.db, w.order_id)!, klant = getCustomer(ctx.db, o.customer_id)!;
    if (!geplandVoor(ctx, o.id)) return;
    if (o.status === "cancelled" || !o.mollie_subscription_id || !klant.mollie_customer_id) { later(); return; }
    try {
      const sub = await ctx.apis.mollie.getSubscription(klant.mollie_customer_id, o.mollie_subscription_id);
      if (sub?.status !== "active" || !sub.nextPaymentDate || sub.nextPaymentDate < w.ingang) { later(); return; }
      await ctx.apis.mollie.updateSubscription(klant.mollie_customer_id, o.mollie_subscription_id, { amount: { currency: "EUR", value: w.nieuw } });
    } catch (e) { event(ctx.db, o.id, "price-error", (e as Error).message); later(); return; }
    ctx.db.transaction(() => {
      ctx.db.prepare("UPDATE orders SET amount = ? WHERE id = ?").run(w.nieuw, o.id);
      ctx.db.prepare("UPDATE prijs_basis SET kosten = ? WHERE order_id = ?").run(w.kosten_nieuw, o.id);
      zetStand(ctx, w, "klaar");
      event(ctx.db, o.id, "price-changed", { from: w.oud, to: w.nieuw });
    })();
  });
}
