/**
 * Het collectief: een afspraak, geen rechtsvorm. Klanten worden gratis lid, stemmen mee over wat er gebouwd wordt, kunnen samen een
 * wens betalen en zien elk jaar de cijfers. Een bijdrage is een toezegging: betalen hoeft pas als de wens af is (als klus).
 */
import crypto from "node:crypto";
import { type Ctx } from "../context.js";
import { type OrderRow, event, getCustomer, getSetting, setSetting } from "../db.js";
import { bestelSlot } from "../gereed.js";
import { overVan } from "../wederverkoop/vergoeding.js";
import { nieuw } from "./klussen.js";
import { UserError } from "../fout.js";
import { todayNl } from "../dag.js";
import { euro, fromCents, toCents, vatSplit } from "../bedrag.js";
import { createAnnouncement } from "../mededeling.js";

export const STANDEN = { ingestuurd: "Nog niet bekeken", open: "Stemmen kan", gepland: "Gepland", bezig: "Wordt gebouwd", klaar: "Klaar", niet: "Gaat niet door" } as const;
type Stand = keyof typeof STANDEN;
interface Wens { id: string; titel: string; tekst: string; stand: Stand; door: string | null; doel: number | null; antwoord: string | null; begonnen_at: number | null; created_at: number; updated_at: number }

export interface Instelling { aan: boolean; uitleg: string }
export const instelling = (ctx: Ctx): Instelling => ({ aan: false, uitleg: "", ...getSetting<Partial<Instelling>>(ctx.db, "collectief") });
export function bewaarInstelling(ctx: Ctx, b: Record<string, unknown>) {
  const was = instelling(ctx), n = { aan: b.aan === undefined ? was.aan : b.aan === true, uitleg: b.uitleg === undefined ? was.uitleg : String(b.uitleg ?? "").trim().slice(0, 2000) };
  setSetting(ctx.db, "collectief", n);
  return n;
}

const wens = (ctx: Ctx, id: string) => ctx.db.prepare("SELECT * FROM wensen WHERE id = ?").get(id) as Wens | undefined;
const tel = (ctx: Ctx, sql: string, ...a: unknown[]) => (ctx.db.prepare(sql).get(...a) as { n: number }).n;
const lid = (ctx: Ctx, klant: string) => ctx.db.prepare("SELECT sinds FROM collectief_leden WHERE customer_id = ?").get(klant) as { sinds: number } | undefined;
export const leden = (ctx: Ctx) => tel(ctx, "SELECT COUNT(*) AS n FROM collectief_leden");
const bijdrage = (ctx: Ctx, id: string, klant: string) => ctx.db.prepare("SELECT cents, at FROM wens_bijdragen WHERE wens_id = ? AND customer_id = ?").get(id, klant) as { cents: number; at: number } | undefined;
/** Tot het begin van de bouw, en altijd tot en met 14 dagen na de toezegging. */
const kanTerug = (w: Wens, at: number) => ["open", "gepland"].includes(w.stand) || (w.stand === "bezig" && Date.now() - at < 15 * 864e5);

function wensView(ctx: Ctx, w: Wens, klant?: string) {
  const som = (ctx.db.prepare("SELECT COALESCE(SUM(cents), 0) AS c, COUNT(*) AS n FROM wens_bijdragen WHERE wens_id = ?").get(w.id) as { c: number; n: number }), mijn = klant ? bijdrage(ctx, w.id, klant) : undefined;
  return {
    id: w.id, titel: w.titel, tekst: w.tekst, stand: w.stand, statusLabel: STANDEN[w.stand], antwoord: w.antwoord, doel: w.doel === null ? null : fromCents(w.doel),
    toegezegd: fromCents(som.c), bijdragers: som.n, stemmen: tel(ctx, "SELECT COUNT(*) AS n FROM wens_stemmen WHERE wens_id = ?", w.id),
    ...(klant ? { gestemd: !!ctx.db.prepare("SELECT 1 FROM wens_stemmen WHERE wens_id = ? AND customer_id = ?").get(w.id, klant), mijn: mijn ? { bedrag: fromCents(mijn.cents), terug: kanTerug(w, mijn.at) } : null, vanMij: w.door === klant }
      : { van: w.door ? getCustomer(ctx.db, w.door)?.email ?? null : null, at: w.created_at }),
  };
}
const rang: Stand[] = ["ingestuurd", "bezig", "open", "gepland", "klaar", "niet"];
const wensen = (ctx: Ctx, klant?: string) => (ctx.db.prepare("SELECT * FROM wensen ORDER BY updated_at DESC LIMIT 300").all() as Wens[])
  // Wat nog niet bekeken is, zien alleen de inzender en de aanbieder.
  .filter((w) => !klant || w.stand !== "ingestuurd" || w.door === klant).map((w) => wensView(ctx, w, klant))
  .sort((a, b) => rang.indexOf(a.stand) - rang.indexOf(b.stand) || b.stemmen - a.stemmen);

export function klantView(ctx: Ctx, o: OrderRow) {
  const mijn = lid(ctx, o.customer_id);
  return { uitleg: instelling(ctx).uitleg, lid: !!mijn, sinds: mijn?.sinds ?? null, leden: leden(ctx), wensen: wensen(ctx, o.customer_id), jaren: mijn ? jaren(ctx) : [] };
}
export const beheerView = (ctx: Ctx) => ({ instelling: instelling(ctx), leden: leden(ctx), wensen: wensen(ctx), jaren: jaren(ctx), ditJaar: cijfers(ctx, Number(todayNl().slice(0, 4))) });

// ───────── Wat een lid doet ─────────

const aan = (ctx: Ctx) => { if (!instelling(ctx).aan) throw new UserError(409, "Je aanbieder heeft geen collectief"); };
const alsLid = (ctx: Ctx, o: OrderRow) => { aan(ctx); if (!lid(ctx, o.customer_id)) throw new UserError(403, "Word eerst lid van het collectief"); };
const zoek = (ctx: Ctx, o: OrderRow, id: unknown) => { const w = wens(ctx, String(id ?? "")); if (!w || (w.stand === "ingestuurd" && w.door !== o.customer_id)) throw new UserError(404, "Deze wens bestaat niet"); return w; };

export function meedoen(ctx: Ctx, o: OrderRow) {
  aan(ctx);
  if (!o.paid_at || o.status === "cancelled") throw new UserError(409, "Lid worden kan met een lopend abonnement");
  ctx.db.prepare("INSERT OR IGNORE INTO collectief_leden (customer_id, sinds) VALUES (?, ?)").run(o.customer_id, Date.now());
}
/** Weg uit het collectief: stemmen en toezeggingen vervallen, behalve wat al gebouwd wordt. */
export function weg(ctx: Ctx, klant: string) {
  ctx.db.transaction(() => {
    ctx.db.prepare("DELETE FROM wens_stemmen WHERE customer_id = ?").run(klant);
    for (const b of ctx.db.prepare("SELECT wens_id, at FROM wens_bijdragen WHERE customer_id = ?").all(klant) as { wens_id: string; at: number }[]) {
      if (kanTerug(wens(ctx, b.wens_id)!, b.at)) ctx.db.prepare("DELETE FROM wens_bijdragen WHERE wens_id = ? AND customer_id = ?").run(b.wens_id, klant);
    }
    ctx.db.prepare("DELETE FROM collectief_leden WHERE customer_id = ?").run(klant);
  })();
}
export function stuurIn(ctx: Ctx, o: OrderRow, b: Record<string, unknown>) {
  alsLid(ctx, o);
  if (tel(ctx, "SELECT COUNT(*) AS n FROM wensen WHERE door = ? AND stand = 'ingestuurd'", o.customer_id) >= 5) throw new UserError(429, "Je hebt al vijf wensen ingestuurd die nog bekeken worden");
  maakWens(ctx, b, "ingestuurd", o.customer_id);
}
export function stem(ctx: Ctx, o: OrderRow, id: unknown, ja: boolean) {
  alsLid(ctx, o);
  const w = zoek(ctx, o, id);
  if (!["open", "gepland"].includes(w.stand)) throw new UserError(409, "Op deze wens kun je nu niet stemmen");
  if (ja) ctx.db.prepare("INSERT OR IGNORE INTO wens_stemmen (wens_id, customer_id, at) VALUES (?, ?, ?)").run(w.id, o.customer_id, Date.now());
  else ctx.db.prepare("DELETE FROM wens_stemmen WHERE wens_id = ? AND customer_id = ?").run(w.id, o.customer_id);
}
export function zegToe(ctx: Ctx, o: OrderRow, id: unknown, b: Record<string, unknown>) {
  alsLid(ctx, o);
  const w = zoek(ctx, o, id), s = String(b.bedrag ?? "").trim().replace(",", "."), cents = /^\d{1,5}(\.\d{1,2})?$/.test(s) ? toCents(s) : 0;
  if (!w.doel || !["open", "gepland"].includes(w.stand)) throw new UserError(409, "Aan deze wens kun je nu niet meebetalen");
  if (cents < 100 || cents > 500_000) throw new UserError(400, "Kies een bedrag van 1 tot en met 5000 euro");
  if (b.akkoord !== true) throw new UserError(400, "Bevestig dat je betaalt als de wens af is");
  const slot = bestelSlot(ctx, getCustomer(ctx.db, o.customer_id)!.email);
  if (slot) throw new UserError(409, slot);
  ctx.db.prepare("INSERT INTO wens_bijdragen (wens_id, customer_id, order_id, cents, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(wens_id, customer_id) DO UPDATE SET cents = excluded.cents, at = excluded.at, order_id = excluded.order_id")
    .run(w.id, o.customer_id, o.id, cents, Date.now());
  event(ctx.db, o.id, "wens-toezegging", { wens: w.id, bedrag: fromCents(cents) });
}
export function neemTerug(ctx: Ctx, o: OrderRow, id: unknown) {
  const w = zoek(ctx, o, id), b = bijdrage(ctx, w.id, o.customer_id);
  if (!b) throw new UserError(409, "Je hebt hier niets toegezegd");
  if (!kanTerug(w, b.at)) throw new UserError(409, "Er wordt al aan gebouwd. Je toezegging terugnemen kan niet meer.");
  ctx.db.prepare("DELETE FROM wens_bijdragen WHERE wens_id = ? AND customer_id = ?").run(w.id, o.customer_id);
  event(ctx.db, o.id, "wens-terug", { wens: w.id });
}

// ───────── Wat de aanbieder doet ─────────

export function maakWens(ctx: Ctx, b: Record<string, unknown>, stand: Stand = "open", door: string | null = null) {
  const titel = String(b.titel ?? "").trim().replace(/\s+/g, " ").slice(0, 120), tekst = String(b.tekst ?? "").trim().slice(0, 2000);
  if (!titel || !tekst) throw new UserError(400, "Vul een titel en een uitleg in");
  const id = crypto.randomBytes(8).toString("hex"), nu = Date.now();
  ctx.db.prepare("INSERT INTO wensen (id, titel, tekst, stand, door, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, titel, tekst, stand, door, nu, nu);
  return id;
}

/** Van "klaar" of "niet" kom je niet terug: dan zijn de toezeggingen al verwerkt. */
const VOLGENDE: Record<Stand, Stand[]> = { ingestuurd: ["open", "niet"], open: ["gepland", "bezig", "niet"], gepland: ["open", "bezig", "niet"], bezig: ["klaar", "niet"], klaar: [], niet: [] };
export const magNaar = (s: string) => VOLGENDE[s as Stand] ?? [];
export function wijzigWens(ctx: Ctx, id: string, b: Record<string, unknown>) {
  const w = wens(ctx, id);
  if (!w) throw new UserError(404, "Deze wens bestaat niet");
  const titel = b.titel === undefined ? w.titel : String(b.titel).trim().slice(0, 120), tekst = b.tekst === undefined ? w.tekst : String(b.tekst).trim().slice(0, 2000);
  if (!titel || !tekst) throw new UserError(400, "Vul een titel en een uitleg in");
  const stand = (b.stand ?? w.stand) as Stand, antwoord = b.antwoord === undefined ? w.antwoord : String(b.antwoord ?? "").trim().slice(0, 2000) || null;
  if (stand !== w.stand && !magNaar(w.stand).includes(stand)) throw new UserError(409, `Van "${STANDEN[w.stand]}" kun je hier niet naartoe`);
  let doel = w.doel;
  if (b.doel !== undefined) {
    const s = String(b.doel ?? "").trim().replace(",", ".");
    if (s && (!/^\d{1,6}(\.\d{1,2})?$/.test(s) || !toCents(s))) throw new UserError(400, "Vul het bedrag in als 1500,00, of laat het leeg");
    doel = s ? toCents(s) : null;
    // Wie al iets toezegde, deed dat bij dit bedrag en deze beschrijving.
    if (doel !== w.doel && tel(ctx, "SELECT COUNT(*) AS n FROM wens_bijdragen WHERE wens_id = ?", id)) throw new UserError(409, "Er is al geld toegezegd. Het bedrag wijzigen kan niet meer.");
  }
  if (stand === "niet" && !antwoord) throw new UserError(400, "Schrijf in het antwoord waarom het niet doorgaat");
  ctx.db.transaction(() => {
    ctx.db.prepare("UPDATE wensen SET titel = ?, tekst = ?, stand = ?, doel = ?, antwoord = ?, begonnen_at = COALESCE(begonnen_at, ?), updated_at = ? WHERE id = ?")
      .run(titel, tekst, stand, doel, antwoord, stand === "bezig" ? Date.now() : null, Date.now(), id);
    if (stand === w.stand || !["klaar", "niet"].includes(stand)) return;
    const mee = ctx.db.prepare("SELECT order_id, cents FROM wens_bijdragen WHERE wens_id = ?").all(id) as { order_id: string; cents: number }[], som = mee.reduce((n, x) => n + x.cents, 0);
    for (const m of mee) {
      // Is er meer toegezegd dan nodig, dan betaalt iedereen naar verhouding minder.
      const cents = doel && som > doel ? Math.floor((m.cents * doel) / som) : m.cents;
      if (stand === "klaar" && cents) nieuw(ctx, m.order_id, { soort: "wens", titel, stand: "klaar", wens_id: id, reken: "vast", prijs: cents, te_betalen: cents, klaar_at: Date.now(), akkoord_at: Date.now(), meteen: 1 });
      createAnnouncement(ctx, null, {
        title: stand === "klaar" ? "Een wens waar je aan meebetaalt is klaar" : "Een wens waar je aan meebetaalde gaat niet door", severity: "info", orderIds: [m.order_id], endsAt: Date.now() + 30 * 864e5,
        body: stand === "klaar" ? `Jouw deel is ${euro(fromCents(cents))}, met btw. Je betaalt het in de app, onder Abonnement, bij Klussen.` : "Je betaalt niets.",
      }, true);
    }
  })();
}

// ───────── Jaarcijfers ─────────

const jaarVan = (ms: number) => Number(todayNl(new Date(ms)).slice(0, 4));
/** Wat er in een jaar binnenkwam en waar het heen ging, zonder btw. Kosten zijn geschat, zoals bij de prijs. */
export function cijfers(ctx: Ctx, jaar: number) {
  let ontvangen = 0, vergoeding = 0, klussen = 0, onbekend = 0;
  const klanten = new Set<string>(), excl = (c: number) => vatSplit(c, ctx.cfg.vatPercent).excl;
  // Ruim om het jaar heen ophalen; de dag telt in Nederlandse tijd.
  const van = Date.UTC(jaar, 0, 1) - 864e5, tot = Date.UTC(jaar + 1, 0, 1) + 864e5;
  type P = { id: string; order_id: string; amount: string | null; kind: string | null };
  const tel1 = (p: P, cents: number) => {
    if (p.kind === "klus") { klussen += excl(cents); return; }
    const alles = toCents(p.amount ?? "0"), over = overVan(ctx, p.id);
    ontvangen += excl(cents);
    if (over === null) onbekend++; else if (alles) vergoeding += Math.round((over * cents) / alles);
  };
  for (const p of ctx.db.prepare("SELECT id, order_id, amount, kind, paid_at, status FROM payments WHERE status = 'paid' AND paid_at >= ? AND paid_at < ? AND COALESCE(kind, 'first') IN ('first','recurring','settle','klus')").all(van, tot) as (P & { paid_at: number })[]) {
    if (jaarVan(p.paid_at) !== jaar) continue;
    if (p.kind !== "klus") klanten.add(p.order_id);
    tel1(p, toCents(p.amount ?? "0"));
  }
  for (const r of ctx.db.prepare(`SELECT p.id, p.order_id, p.amount, p.kind, r.amount AS terug, r.created_at FROM refunds r JOIN payments p ON p.id = r.payment_id
    WHERE p.status = 'paid' AND r.created_at >= ? AND r.created_at < ? AND COALESCE(r.status, '') NOT IN ('failed','canceled') AND COALESCE(p.kind, 'first') IN ('first','recurring','settle','klus')`).all(van, tot) as (P & { terug: string; created_at: number })[]) {
    if (jaarVan(r.created_at) === jaar) tel1(r, -toCents(r.terug));
  }
  return { jaar, klanten: klanten.size, leden: leden(ctx), ontvangen: fromCents(ontvangen), kosten: fromCents(ontvangen - vergoeding), vergoeding: fromCents(vergoeding), klussen: fromCents(klussen), onbekend };
}
type Jaar = ReturnType<typeof cijfers> & { vast: string; voordeel: string; toelichting: string };
export const jaren = (ctx: Ctx) => (ctx.db.prepare("SELECT cijfers FROM collectief_jaren ORDER BY jaar DESC").all() as { cijfers: string }[]).map((r) => JSON.parse(r.cijfers) as Jaar);

/** De aanbieder publiceert een afgelopen jaar, met zijn eigen vaste lasten en wat er aan inkoopvoordeel was. */
export function publiceerJaar(ctx: Ctx, jaar: number, b: Record<string, unknown>) {
  if (!Number.isInteger(jaar) || jaar < 2020 || jaar >= Number(todayNl().slice(0, 4))) throw new UserError(400, "Publiceren kan als het jaar voorbij is");
  const bedrag = (v: unknown, wat: string) => { const s = String(v ?? "").trim().replace(",", ".") || "0"; if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) throw new UserError(400, `${wat}: vul een bedrag in, of 0`); return fromCents(toCents(s)); };
  const c = cijfers(ctx, jaar);
  if (c.onbekend) throw new UserError(409, "Van een server is de prijs nog niet ingevuld, dus de kosten zijn niet bekend. Vul die eerst in bij Kosten.");
  const j: Jaar = { ...c, vast: bedrag(b.vast, "Vaste lasten"), voordeel: bedrag(b.voordeel, "Inkoopvoordeel"), toelichting: String(b.toelichting ?? "").trim().slice(0, 3000) };
  ctx.db.prepare("INSERT INTO collectief_jaren (jaar, cijfers, at) VALUES (?, ?, ?) ON CONFLICT(jaar) DO UPDATE SET cijfers = excluded.cijfers, at = excluded.at").run(jaar, JSON.stringify(j), Date.now());
}
