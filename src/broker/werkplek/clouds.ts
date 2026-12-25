/**
 * Alle klantclouds op één scherm: per dag bijhouden hoe het ging, klantgroepen, notities, en per cloud waarom hij aandacht
 * vraagt. Alleen techniek en abonnement; van wat iemand in zijn cloud doet, weet de Dienst niets.
 */
import { metRuimte } from "../ruimte/index.js";
import crypto from "node:crypto";
import { type OrderRow, getCustomer, getOrder } from "../db.js";
import { type Ctx, bundleOf, todayNl } from "../context.js";
import { UserError, unsettled } from "../billing.js";
import { compareVersions } from "../../version.js";
import { type HealthRow } from "../support.js";
import { teLaat } from "../gereed.js";
import { wisGroepRegels } from "../regels/kern.js";
import { getStaff, type StaffRow } from "../staff.js";
import { fromCents, toCents, vatSplit } from "../invoice.js";

const DAG = 86400_000, BEWAAR_DAGEN = 400;
const dagVan = (ms: number) => todayNl(new Date(ms));
/** Zo lang mag een cloud op een oude versie staan voordat hij opvalt: een week wachten plus ruim tijd om bij te werken. */
const ACHTER_DAGEN = 21;

// ───────── Per dag bijhouden ─────────

export function telDag(ctx: Ctx, orderId: string, h: { healthy: boolean; version: string | null; storageUsedBytes: number | null }, now = Date.now()) {
  ctx.db.prepare(`INSERT INTO gezondheid_dagen (order_id, dag, meldingen, gezond, versie, opslag) VALUES (?, ?, 1, ?, ?, ?)
    ON CONFLICT(order_id, dag) DO UPDATE SET meldingen = meldingen + 1, gezond = gezond + excluded.gezond,
      versie = COALESCE(excluded.versie, versie), opslag = COALESCE(excluded.opslag, opslag)`)
    .run(orderId, dagVan(now), h.healthy ? 1 : 0, h.version, h.storageUsedBytes);
  ctx.db.prepare("DELETE FROM gezondheid_dagen WHERE order_id = ? AND dag < ?").run(orderId, dagVan(now - BEWAAR_DAGEN * DAG));
}

interface DagRow { dag: string; meldingen: number; gezond: number; versie: string | null; opslag: number | null }
export const dagen = (ctx: Ctx, orderId: string, aantal = 30, now = Date.now()) =>
  ctx.db.prepare("SELECT dag, meldingen, gezond, versie, opslag FROM gezondheid_dagen WHERE order_id = ? AND dag > ? ORDER BY dag").all(orderId, dagVan(now - aantal * DAG)) as DagRow[];

/** Welk deel van de meldingen gezond was, en op hoeveel dagen er niets kwam (sinds de eerste melding). */
function verloop(rows: DagRow[], now: number) {
  if (!rows.length) return { gezondPct: null, stilleDagen: 0 };
  const n = rows.reduce((a, r) => a + r.meldingen, 0), goed = rows.reduce((a, r) => a + r.gezond, 0);
  const span = Math.round((Date.parse(dagVan(now)) - Date.parse(rows[0].dag)) / DAG) + 1;
  // Naar beneden afgerond: 99,96% is geen 100%.
  return { gezondPct: Math.floor((goed / n) * 1000) / 10, stilleDagen: Math.max(0, span - rows.length) };
}

// ───────── Klantgroepen ─────────

export const groepen = (ctx: Ctx) => ctx.db.prepare("SELECT g.id, g.naam, COUNT(c.order_id) AS clouds FROM klantgroepen g LEFT JOIN klantgroep_clouds c ON c.groep_id = g.id GROUP BY g.id ORDER BY g.naam COLLATE NOCASE").all() as { id: string; naam: string; clouds: number }[];
export const groepVan = (ctx: Ctx, orderId: string) => (ctx.db.prepare("SELECT g.id, g.naam FROM klantgroep_clouds c JOIN klantgroepen g ON g.id = c.groep_id WHERE c.order_id = ?").get(orderId) as { id: string; naam: string } | undefined) ?? null;

export function bewaarGroep(ctx: Ctx, naamRaw: unknown, id?: string) {
  const naam = String(naamRaw ?? "").trim().slice(0, 60);
  if (!naam) throw new UserError(400, "Geef de groep een naam");
  if (ctx.db.prepare("SELECT 1 FROM klantgroepen WHERE naam = ? COLLATE NOCASE AND id <> ?").get(naam, id ?? "")) throw new UserError(409, "Er is al een groep met deze naam");
  if (id) {
    if (!ctx.db.prepare("UPDATE klantgroepen SET naam = ? WHERE id = ?").run(naam, id).changes) throw new UserError(404, "Deze groep bestaat niet");
    return id;
  }
  const nieuw = crypto.randomBytes(6).toString("hex");
  ctx.db.prepare("INSERT INTO klantgroepen (id, naam, created_at) VALUES (?, ?, ?)").run(nieuw, naam, Date.now());
  return nieuw;
}
export function wisGroep(ctx: Ctx, id: string) {
  if (!ctx.db.prepare("DELETE FROM klantgroepen WHERE id = ?").run(id).changes) throw new UserError(404, "Deze groep bestaat niet");
  wisGroepRegels(ctx.db, id);
}
/** Zet clouds in een groep (null = uit hun groep). Een cloud zit in hooguit één groep, zodat er later één stel regels geldt. */
export function zetGroep(ctx: Ctx, orderIds: unknown, groepId: string | null) {
  const ids = [...new Set((Array.isArray(orderIds) ? orderIds : []).map(String))];
  if (!ids.length) throw new UserError(400, "Kies minstens één cloud");
  if (groepId && !ctx.db.prepare("SELECT 1 FROM klantgroepen WHERE id = ?").get(groepId)) throw new UserError(404, "Deze groep bestaat niet");
  if (ids.some((id) => !getOrder(ctx.db, id))) throw new UserError(404, "Een van deze clouds bestaat niet");
  ctx.db.transaction(() => {
    for (const id of ids) {
      if (groepId) ctx.db.prepare("INSERT INTO klantgroep_clouds (order_id, groep_id) VALUES (?, ?) ON CONFLICT(order_id) DO UPDATE SET groep_id = excluded.groep_id").run(id, groepId);
      else ctx.db.prepare("DELETE FROM klantgroep_clouds WHERE order_id = ?").run(id);
    }
  })();
  return ids.length;
}
/** Een bericht aan een klantgroep: de groep wordt nu omgezet in de clouds die er op dit moment in zitten. */
export function voorGroep(ctx: Ctx, body: any) {
  if (!body?.groepId) return body;
  const ids = (ctx.db.prepare("SELECT c.order_id AS id FROM klantgroep_clouds c JOIN orders o ON o.id = c.order_id WHERE c.groep_id = ? AND o.status <> 'cancelled'").all(String(body.groepId)) as { id: string }[]).map((r) => r.id);
  if (!ids.length) throw new UserError(400, "In deze groep zitten geen lopende clouds");
  return { ...body, orderIds: ids };
}

// ───────── Notities bij een klant ─────────

export const notities = (ctx: Ctx, customerId: string) =>
  (ctx.db.prepare("SELECT id, staff_id, body, at FROM klant_notities WHERE customer_id = ? ORDER BY id DESC").all(customerId) as { id: number; staff_id: string | null; body: string; at: number }[])
    .map((n) => { const s = n.staff_id ? getStaff(ctx, n.staff_id) : undefined; return { id: n.id, door: s?.name || s?.email || null, staffId: n.staff_id, body: n.body, at: n.at }; });
export function notitieErbij(ctx: Ctx, s: StaffRow, customerId: string, body: unknown) {
  if (!getCustomer(ctx.db, customerId)) throw new UserError(404, "Deze klant bestaat niet");
  const tekst = String(body ?? "").trim().slice(0, 2000);
  if (!tekst) throw new UserError(400, "Schrijf eerst je notitie");
  ctx.db.prepare("INSERT INTO klant_notities (customer_id, staff_id, body, at) VALUES (?, ?, ?, ?)").run(customerId, s.id, tekst, Date.now());
}
export function notitieWeg(ctx: Ctx, s: StaffRow, customerId: string, id: number) {
  const n = ctx.db.prepare("SELECT staff_id FROM klant_notities WHERE id = ? AND customer_id = ?").get(id, customerId) as { staff_id: string | null } | undefined;
  if (!n) throw new UserError(404, "Deze notitie bestaat niet");
  if (n.staff_id !== s.id && s.role !== "eigenaar") throw new UserError(403, "Alleen wie de notitie schreef of de eigenaar kan hem weghalen");
  ctx.db.prepare("DELETE FROM klant_notities WHERE id = ?").run(id);
}

// ───────── Alle clouds ─────────

/** Een reden om naar deze klant te kijken. `zwaar` telt als een kans op vertrek, de rest als aandachtspunt. */
export interface Reden { id: string; uitleg: string; zwaar: boolean }

function redenen(ctx: Ctx, o: OrderRow, h: HealthRow | undefined, x: { opslagPct: number | null; stil: boolean; achter: boolean; gezondPct: number | null }, now: number): Reden[] {
  const uit: Reden[] = [], bij = (id: string, uitleg: string, zwaar = false) => { uit.push({ id, uitleg, zwaar }); };
  if (o.status === "payment_problem") {
    const n = unsettled(ctx, o.id).length;
    bij("betaling", n > 1 ? "Er zijn meer betalingen mislukt" : "De laatste betaling is mislukt", n > 1);
  }
  if (o.status === "suspended") bij("opgeschort", "De cloud is opgeschort", true);
  if (o.status === "ready" && !h) { if (o.paid_at && now - o.paid_at > 7 * DAG) bij("nooit", "Betaalt, maar heeft de cloud nog nooit gestart", true); }
  else if (x.stil) bij("stil", "De cloud meldt zich niet", true);
  else if (h && !h.healthy) bij("ongezond", "De cloud heeft nu een probleem");
  if (x.gezondPct !== null && x.gezondPct < 95) bij("vaak", "De cloud had de laatste maand vaak een probleem", true);
  const t = ctx.db.prepare("SELECT status, updated_at FROM tickets WHERE customer_id = ? AND status = 'open'").all(o.customer_id) as { status: string; updated_at: number }[];
  if (t.some((r) => teLaat(ctx, r))) bij("wacht", "Een hulpvraag wacht te lang op antwoord", true);
  const slecht = ctx.db.prepare("SELECT 1 FROM ticket_werk w JOIN tickets t ON t.id = w.ticket_id WHERE t.customer_id = ? AND w.oordeel = 'slecht' AND w.oordeel_at > ?").get(o.customer_id, now - 90 * DAG);
  if (slecht) bij("ontevreden", "Was niet tevreden over de hulp", true);
  if (x.opslagPct !== null && x.opslagPct >= 90) bij("vol", "De opslag van de bundel is bijna vol");
  if (h && h.storage_used_bytes !== null && h.storage_used_bytes < 50e6 && o.paid_at && now - o.paid_at > 30 * DAG) bij("leeg", "Er staat na een maand nog bijna niets in de cloud", true);
  if (x.achter) bij("achter", "Loopt achter met bijwerken");
  return uit;
}

/** `prijs` rekent prijs en marge uit (admin.ts); null als deze medewerker geen kosten mag zien. */
export function cloudsView(ctx: Ctx, prijs: ((o: OrderRow) => { price: { excl: string }; margin: string | null }) | null, now = Date.now(), alleen?: Set<string>) {
  const rows = ctx.db.prepare("SELECT o.*, c.email FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.status IN ('paid','provisioning','ready','payment_problem','suspended') ORDER BY o.domain").all() as (OrderRow & { email: string })[];
  const getoond = alleen ? rows.filter((o) => alleen.has(o.id)) : rows; // `nieuwste` kijkt wel naar alle clouds
  const health = new Map((ctx.db.prepare("SELECT * FROM health").all() as HealthRow[]).map((h) => [h.order_id, h]));
  let nieuwste: string | null = null;
  for (const o of rows) { const v = health.get(o.id)?.version; if (v && compareVersions(v, v) === 0 && (!nieuwste || (compareVersions(v, nieuwste) ?? 0) > 0)) nieuwste = v; }
  const clouds = getoond.map((o) => {
    const h = health.get(o.id), b = metRuimte(ctx, o.id, bundleOf(ctx, o.bundle)), rijen = dagen(ctx, o.id, 30, now);
    const limiet = (b?.includes.storageGb ?? 0) * 1e9;
    const opslagPct = h?.storage_used_bytes != null && limiet ? Math.round((h.storage_used_bytes / limiet) * 100) : null;
    const { gezondPct, stilleDagen } = verloop(rijen, now);
    const stil = !!h && now - h.reported_at >= ctx.cfg.health.silentMs;
    // Achter: niet de nieuwste onder je klanten, en al een tijd dezelfde versie.
    const eerste = h?.version ? (ctx.db.prepare("SELECT MIN(dag) AS dag FROM gezondheid_dagen WHERE order_id = ? AND versie = ?").get(o.id, h.version) as { dag: string | null }).dag : null;
    const achter = !!h?.version && !!nieuwste && (compareVersions(h.version, nieuwste) ?? 0) < 0 && !!eerste && eerste <= dagVan(now - ACHTER_DAGEN * DAG);
    const pm = prijs?.(o);
    const waarom = redenen(ctx, o, h, { opslagPct, stil, achter, gezondPct }, now);
    return {
      id: o.id, domain: o.domain, email: o.email, status: o.status, bundle: b?.title ?? o.bundle, groep: groepVan(ctx, o.id),
      gemeldAt: h?.reported_at ?? null, gezond: h ? !!h.healthy && !stil : null, versie: h?.version ?? null,
      opslag: h?.storage_used_bytes ?? null, opslagLimiet: limiet || null, opslagPct, gebruikers: h?.users ?? null, gebruikersLimiet: (b?.includes.users ?? 1) + o.extra_users,
      gezondPct, stilleDagen, ...(pm ? { prijs: pm.price.excl, marge: pm.margin } : {}),
      redenen: waarom, vertrek: waarom.filter((r) => r.zwaar).length,
    };
  });
  const versies = new Map<string, number>();
  for (const c of clouds) if (c.versie) versies.set(c.versie, (versies.get(c.versie) ?? 0) + 1);
  return {
    clouds, groepen: groepen(ctx),
    versies: [...versies].map(([versie, aantal]) => ({ versie, aantal })).sort((a, b) => compareVersions(b.versie, a.versie) ?? 0),
    samen: {
      clouds: clouds.length, aandacht: clouds.filter((c) => c.redenen.length).length, vertrek: clouds.filter((c) => c.vertrek).length,
      opslag: clouds.reduce((n, c) => n + (c.opslag ?? 0), 0), gebruikers: clouds.reduce((n, c) => n + (c.gebruikers ?? 0), 0),
      ...(prijs ? { marge: fromCents(clouds.reduce((n, c) => n + (c.marge ? toCents(c.marge) : 0), 0)) } : {}),
    },
  };
}

/** Hoe het bedrijf ervoor staat: vaste omzet per maand, nieuw en vertrokken per maand. Alleen voor wie geld mag zien. */
export function groei(ctx: Ctx, maanden = 12, now = Date.now()) {
  const lopend = ctx.db.prepare("SELECT amount FROM orders WHERE status IN ('ready','payment_problem','provisioning','paid')").all() as { amount: string }[];
  const incl = lopend.reduce((n, o) => n + toCents(o.amount), 0);
  const m = (ms: number) => dagVan(ms).slice(0, 7);
  const lijst: { maand: string; nieuw: number; weg: number }[] = [];
  const [j, mm] = m(now).split("-").map(Number);
  for (let i = 0; i < maanden; i++) lijst.push({ maand: new Date(Date.UTC(j, mm - 1 - i, 1)).toISOString().slice(0, 7), nieuw: 0, weg: 0 });
  const bij = new Map(lijst.map((r) => [r.maand, r]));
  for (const o of ctx.db.prepare("SELECT paid_at, cancelled_at, status FROM orders WHERE paid_at IS NOT NULL").all() as { paid_at: number; cancelled_at: number | null; status: string }[]) {
    const a = bij.get(m(o.paid_at)); if (a) a.nieuw++;
    if (o.status === "cancelled" && o.cancelled_at) { const b = bij.get(m(o.cancelled_at)); if (b) b.weg++; }
  }
  return { perMaand: fromCents(vatSplit(incl, ctx.cfg.vatPercent).excl), abonnementen: lopend.length, maanden: lijst };
}
