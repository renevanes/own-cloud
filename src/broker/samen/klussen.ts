/**
 * Klussen: meedenken, overzetten of iets laten bouwen, los van het maandbedrag. De klant vraagt, de aanbieder doet een voorstel
 * (een schatting in kwartieren tegen een uurtarief, of een vaste prijs), en pas na akkoord van de klant begint het werk. De klant
 * ziet elk kwartier, betaalt nooit meer dan waar hij ja op zei, en betaalt pas als het klaar is.
 */
import crypto from "node:crypto";
import { type Ctx, withLock } from "../context.js";
import { type OrderRow, type PaymentRow, event, getCustomer, getOrder, getSetting, setSetting } from "../db.js";
import { vrijeDag } from "../bedenktijd.js";
import { bestelSlot } from "../gereed.js";
import { mailKlant, trySend } from "../mail.js";
import { type TicketRow, createTicket } from "../support.js";
import { UserError } from "../fout.js";
import { todayNl } from "../dag.js";
import { dateNl, euro, fromCents, toCents } from "../bedrag.js";
import { type StaffRow, getStaff } from "../verslag.js";
import { createAnnouncement, endAnnouncement } from "../mededeling.js";
import { recordPayment } from "../abonnement.js";

export const SOORTEN = { meedenken: "Meedenken", overzetten: "Overzetten", bouwen: "Laten bouwen", wens: "Samen betaald" } as const;
export type Soort = keyof typeof SOORTEN;
export const STANDEN = { gevraagd: "Wacht op een voorstel", aangeboden: "Wacht op akkoord", akkoord: "Loopt", klaar: "Te betalen", betaald: "Betaald", vervallen: "Vervallen" } as const;
export type Stand = keyof typeof STANDEN;
export interface Klus {
  id: string; order_id: string; soort: Soort; titel: string; stand: Stand; ticket_id: string | null; wens_id: string | null; reken: "uur" | "vast" | null; voorstel: string | null;
  tarief: number | null; kwartieren: number | null; meer: number | null; meer_reden: string | null; prijs: number | null; geldig_tot: string | null; akkoord_at: number | null; meteen: number;
  gestopt_at: number | null; te_betalen: number | null; klaar_at: number | null; betaald_at: number | null; payment_id: string | null; bericht_id: string | null; created_at: number; updated_at: number;
}
const GELDIG = 30;

// ───────── Instelling ─────────

/** `tarief`: per uur, zonder btw. Staat uit tot de aanbieder het aanzet. */
export interface KlusInstelling { aan: boolean; tarief: string }
export const instelling = (ctx: Ctx): KlusInstelling => ({ aan: false, tarief: "100.00", ...getSetting<Partial<KlusInstelling>>(ctx.db, "klussen") });
const bedragUit = (v: unknown, wat: string, max = 1_000_000) => {
  const s = String(v ?? "").trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s) || !toCents(s) || toCents(s) > max * 100) throw new UserError(400, `${wat}: vul een bedrag in, bijvoorbeeld 100,00`);
  return toCents(s);
};
export function bewaarInstelling(ctx: Ctx, b: Record<string, unknown>) {
  const was = instelling(ctx);
  const nieuw = { aan: b.aan === undefined ? was.aan : b.aan === true, tarief: b.tarief === undefined ? was.tarief : fromCents(bedragUit(b.tarief, "Tarief per uur", 1000)) };
  setSetting(ctx.db, "klussen", nieuw);
  return nieuw;
}
/** Kwartieren tegen een uurtarief zonder btw: het bedrag met btw. */
export const metBtw = (ctx: Ctx, tarief: number, kwartieren: number) => Math.round((tarief * kwartieren * (100 + ctx.cfg.vatPercent)) / 400);

// ───────── Lezen ─────────

export const klus = (ctx: Ctx, id: string) => ctx.db.prepare("SELECT * FROM klussen WHERE id = ?").get(id) as Klus | undefined;
export function nodig(ctx: Ctx, id: string) { const k = klus(ctx, id); if (!k) throw new UserError(404, "Deze klus bestaat niet"); return k; }
interface UurRij { id: number; staff_id: string | null; dag: string; kwartieren: number; wat: string }
const uren = (ctx: Ctx, id: string) => ctx.db.prepare("SELECT * FROM klus_uren WHERE klus_id = ? ORDER BY dag, id").all(id) as UurRij[];
const gewerkt = (ctx: Ctx, id: string) => uren(ctx, id).reduce((n, u) => n + u.kwartieren, 0);
const plusDagen = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** De laatste dag waarop de klant zich kan bedenken. */
function bedenkTot(k: Klus) {
  let d = plusDagen(todayNl(new Date(k.akkoord_at!)), 14);
  while (vrijeDag(d)) d = plusDagen(d, 1);
  return d;
}
/** Mag er al gewerkt worden? Zonder "begin meteen" pas na de bedenktijd. */
const vanaf = (k: Klus) => (k.akkoord_at && !k.meteen ? plusDagen(bedenkTot(k), 1) : null);

export function klusView(ctx: Ctx, k: Klus, voorStaf = false) {
  const n = gewerkt(ctx, k.id), o = voorStaf ? getOrder(ctx.db, k.order_id) : undefined;
  return {
    id: k.id, soort: k.soort, soortLabel: SOORTEN[k.soort], titel: k.titel, stand: k.stand, statusLabel: k.gestopt_at && k.stand === "akkoord" ? "Gestopt, wordt afgerond" : STANDEN[k.stand],
    reken: k.reken, voorstel: k.voorstel, geldigTot: k.geldig_tot, gewerkt: n, gestopt: !!k.gestopt_at, ticketId: k.ticket_id, at: k.created_at,
    kwartieren: k.kwartieren, perKwartier: k.tarief ? fromCents(metBtw(ctx, k.tarief, 1)) : null,
    hooguit: k.reken === "vast" ? fromCents(k.prijs!) : k.kwartieren ? fromCents(metBtw(ctx, k.tarief!, k.kwartieren)) : null,
    totNu: k.reken === "uur" ? fromCents(metBtw(ctx, k.tarief!, n)) : null,
    meer: k.meer ? { kwartieren: k.meer, reden: k.meer_reden, hooguit: fromCents(metBtw(ctx, k.tarief!, k.meer)) } : null,
    vanaf: k.stand === "akkoord" ? vanaf(k) : null, teBetalen: k.te_betalen === null ? null : fromCents(k.te_betalen),
    uren: uren(ctx, k.id).map((u) => ({ id: u.id, dag: u.dag, kwartieren: u.kwartieren, wat: u.wat, ...(voorStaf ? { door: (u.staff_id && getStaff(ctx, u.staff_id)?.name) || null } : {}) })),
    ...(voorStaf ? { orderId: k.order_id, domein: o?.domain ?? "", email: o ? getCustomer(ctx.db, o.customer_id)?.email ?? "" : "" } : {}),
  };
}
export const vanOrder = (ctx: Ctx, orderId: string) => ctx.db.prepare("SELECT * FROM klussen WHERE order_id = ? ORDER BY created_at DESC").all(orderId) as Klus[];
export const alle = (ctx: Ctx) => ctx.db.prepare("SELECT * FROM klussen ORDER BY CASE stand WHEN 'gevraagd' THEN 0 WHEN 'akkoord' THEN 1 WHEN 'klaar' THEN 2 WHEN 'aangeboden' THEN 3 ELSE 4 END, updated_at DESC LIMIT 500").all() as Klus[];

// ───────── Veranderen ─────────

type Velden = Partial<Omit<Klus, "id" | "created_at">>;
function zet(ctx: Ctx, k: Klus, v: Velden) {
  const namen = Object.keys(v) as (keyof Velden)[];
  ctx.db.prepare(`UPDATE klussen SET ${namen.map((n) => `${n} = ?, `).join("")}updated_at = ? WHERE id = ?`).run(...namen.map((n) => v[n] ?? null), Date.now(), k.id);
  return nodig(ctx, k.id);
}
const tekst = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const magNu = (k: Klus, ...standen: Stand[]) => { if (!standen.includes(k.stand)) throw new UserError(409, "Dit kan nu niet meer. Kijk hoe het ervoor staat."); };

/** Zegt het de klant in de app, en per mail als dat kan. Een vorig bericht over deze klus verdwijnt. */
async function meldKlant(ctx: Ctx, k: Klus, titel: string, wat: string) {
  if (k.bericht_id) endAnnouncement(ctx, k.bericht_id);
  const a = createAnnouncement(ctx, null, { title: titel, body: wat, severity: "info", orderIds: [k.order_id], endsAt: Date.now() + GELDIG * 864e5 }, true);
  const na = zet(ctx, k, { bericht_id: a.id });
  await mailKlant(ctx.mail, getCustomer(ctx.db, getOrder(ctx.db, k.order_id)!.customer_id)!, titel, `Hallo,\n\n${wat}\n\nGroet,\nEigen Cloud Dienst`);
  return na;
}
const stil = (ctx: Ctx, k: Klus) => { if (k.bericht_id) endAnnouncement(ctx, k.bericht_id); return zet(ctx, k, { bericht_id: null }); };
const WAAR = "Je vindt het in de app, onder Abonnement, bij Klussen.";

export function nieuw(ctx: Ctx, orderId: string, v: Velden & { soort: Soort; titel: string; stand: Stand }) {
  const id = crypto.randomBytes(8).toString("hex"), nu = Date.now();
  ctx.db.prepare("INSERT INTO klussen (id, order_id, soort, titel, stand, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, orderId, v.soort, v.titel, v.stand, nu, nu);
  const { soort: _s, titel: _t, stand: _st, ...rest } = v;
  return Object.keys(rest).length ? zet(ctx, nodig(ctx, id), rest) : nodig(ctx, id);
}

/** De klant vraagt iets. Het gesprek erover loopt als gewone hulpvraag bij de aanbieder. */
export async function vraag(ctx: Ctx, o: OrderRow, b: Record<string, unknown>) {
  if (!instelling(ctx).aan) throw new UserError(409, "Je aanbieder neemt nu geen klussen aan");
  const soort = String(b.soort ?? "") as Soort, titel = tekst(b.titel, 120).replace(/\s+/g, " ");
  if (!["meedenken", "overzetten", "bouwen"].includes(soort)) throw new UserError(400, "Kies waar je hulp bij wilt");
  if (!titel || !tekst(b.tekst, 5000)) throw new UserError(400, "Schrijf kort op wat je wilt");
  if (vanOrder(ctx, o.id).filter((k) => k.stand === "gevraagd").length >= 5) throw new UserError(429, "Je hebt al vijf aanvragen openstaan. Wacht even op antwoord.");
  const t = await createTicket(ctx, getCustomer(ctx.db, o.customer_id)!, { subject: titel, message: b.tekst, orderId: o.id }, true);
  return nieuw(ctx, o.id, { soort, titel, stand: "gevraagd", ticket_id: t.id });
}
/** Een medewerker maakt van een hulpvraag een klus. */
export function vanHulpvraag(ctx: Ctx, t: TicketRow, soort: Soort) {
  if (!t.order_id) throw new UserError(409, "Deze vraag hoort niet bij een cloud, dus er kan geen klus van gemaakt worden");
  if (!["meedenken", "overzetten", "bouwen"].includes(soort)) throw new UserError(400, "Kies het soort klus");
  const al = ctx.db.prepare("SELECT id FROM klussen WHERE ticket_id = ? AND stand <> 'vervallen'").get(t.id) as { id: string } | undefined;
  return al ? nodig(ctx, al.id) : nieuw(ctx, t.order_id, { soort, titel: t.subject.slice(0, 120), stand: "gevraagd", ticket_id: t.id });
}

const aantal = (v: unknown, min: number, max: number) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new UserError(400, `Kies een heel aantal kwartieren van ${min} tot en met ${max}`); return n; };

/** Het voorstel: een schatting in kwartieren, of een vaste prijs met btw. */
export async function bied(ctx: Ctx, k: Klus, b: Record<string, unknown>) {
  magNu(k, "gevraagd", "aangeboden");
  const voorstel = tekst(b.voorstel, 5000), reken = b.reken === "vast" ? "vast" as const : "uur" as const;
  if (!voorstel) throw new UserError(400, "Schrijf op wat je gaat doen");
  const tarief = reken === "uur" ? toCents(instelling(ctx).tarief) : null, kwartieren = reken === "uur" ? aantal(b.kwartieren, 1, 400) : null;
  const prijs = reken === "vast" ? bedragUit(b.prijs, "Vaste prijs", 100_000) : null;
  const na = zet(ctx, k, { stand: "aangeboden", voorstel, reken, tarief, kwartieren, prijs, geldig_tot: plusDagen(todayNl(), GELDIG) });
  return meldKlant(ctx, na, "Er ligt een voorstel voor je klaar", `Voor je aanvraag is er een voorstel van hooguit ${euro(klusView(ctx, na).hooguit!)}, met btw. Er begint niets voordat jij akkoord geeft. ${WAAR}`);
}

export async function akkoord(ctx: Ctx, k: Klus, b: Record<string, unknown>) {
  magNu(k, "aangeboden");
  if (k.geldig_tot! < todayNl()) throw new UserError(409, "Dit voorstel is verlopen. Vraag om een nieuw voorstel.");
  const slot = bestelSlot(ctx, getCustomer(ctx.db, getOrder(ctx.db, k.order_id)!.customer_id)!.email);
  if (slot) throw new UserError(409, slot);
  // Wie akkoord geeft, moet het bedrag hebben gezien dat er nu staat.
  if (String(b.hooguit ?? "") !== klusView(ctx, k).hooguit) throw new UserError(409, "Het voorstel is intussen veranderd. Lees het opnieuw.");
  const na = stil(ctx, zet(ctx, k, { stand: "akkoord", akkoord_at: Date.now(), meteen: b.meteen === true ? 1 : 0 }));
  event(ctx.db, k.order_id, "klus-akkoord", { klus: k.id, hooguit: klusView(ctx, na).hooguit, meteen: b.meteen === true });
  await trySend(ctx.mail, ctx.cfg.adminEmail, "Akkoord op een klus", `De klant gaf akkoord op een klus.\n\n${ctx.cfg.publicUrl}/beheer/#/klus/${k.id}`);
  return na;
}

/** Meer tijd nodig dan geschat: dat kan alleen als de klant er opnieuw ja op zegt. */
export async function vraagMeer(ctx: Ctx, k: Klus, b: Record<string, unknown>) {
  magNu(k, "akkoord");
  if (k.reken !== "uur" || k.gestopt_at) throw new UserError(409, "Bij deze klus kan er geen tijd bij");
  const meer = aantal(b.kwartieren, k.kwartieren! + 1, 400), reden = tekst(b.reden, 1000);
  if (!reden) throw new UserError(400, "Schrijf op waarom het meer tijd kost");
  const na = zet(ctx, k, { meer, meer_reden: reden });
  return meldKlant(ctx, na, "Je klus kost meer tijd dan geschat", `Het wordt hooguit ${euro(klusView(ctx, na).meer!.hooguit)}, met btw. Zeg je nee, dan stopt het bij het bedrag waar je al akkoord op gaf. ${WAAR}`);
}
export function antwoordMeer(ctx: Ctx, k: Klus, ja: boolean) {
  magNu(k, "akkoord");
  if (!k.meer) throw new UserError(409, "Er is niet om meer tijd gevraagd");
  event(ctx.db, k.order_id, ja ? "klus-meer" : "klus-niet-meer", { klus: k.id, kwartieren: k.meer });
  return stil(ctx, zet(ctx, k, { ...(ja ? { kwartieren: k.meer } : {}), meer: null, meer_reden: null }));
}

export function schrijfUren(ctx: Ctx, k: Klus, door: StaffRow, b: Record<string, unknown>) {
  magNu(k, "akkoord");
  if (k.gestopt_at) throw new UserError(409, "De klant heeft deze klus gestopt");
  const van = vanaf(k), vandaag = todayNl(), dag = String(b.dag || vandaag), n = aantal(b.kwartieren, 1, 96), wat = tekst(b.wat, 300);
  if (van && vandaag < van) throw new UserError(409, `De klant wil eerst de bedenktijd afwachten. Je kunt beginnen op ${dateNl(van)}.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dag) || Number.isNaN(Date.parse(dag)) || dag > vandaag || dag < todayNl(new Date(k.akkoord_at!)) || (van && dag < van)) throw new UserError(400, "Kies een dag vanaf het akkoord tot en met vandaag");
  if (!wat) throw new UserError(400, "Schrijf op wat je hebt gedaan; de klant leest dit");
  if (k.reken === "uur" && gewerkt(ctx, k.id) + n > k.kwartieren!) throw new UserError(409, "Dit is meer dan de schatting. Vraag de klant eerst om meer tijd.");
  ctx.db.prepare("INSERT INTO klus_uren (klus_id, staff_id, dag, kwartieren, wat, at) VALUES (?, ?, ?, ?, ?, ?)").run(k.id, door.id, dag, n, wat, Date.now());
  return zet(ctx, k, {});
}
export function wisUren(ctx: Ctx, k: Klus, nr: number) {
  magNu(k, "akkoord");
  if (!ctx.db.prepare("DELETE FROM klus_uren WHERE klus_id = ? AND id = ?").run(k.id, nr).changes) throw new UserError(404, "Deze regel bestaat niet");
  return nodig(ctx, k.id);
}

/** Klaar: wat de klant betaalt. Bij uren is dat wat er gewerkt is; bij een vaste prijs hooguit die prijs. */
export async function rondAf(ctx: Ctx, k: Klus, bedrag?: unknown) {
  magNu(k, "akkoord");
  const vol = k.reken === "vast" ? k.prijs! : metBtw(ctx, k.tarief!, gewerkt(ctx, k.id));
  const cents = bedrag === undefined || bedrag === "" ? vol : String(bedrag).trim().replace(",", ".").match(/^0+(\.0+)?$/) ? 0 : bedragUit(bedrag, "Te betalen");
  if (cents > vol) throw new UserError(400, "Je kunt niet meer rekenen dan is afgesproken");
  if (k.gestopt_at && k.reken === "vast" && bedrag === undefined) throw new UserError(400, "De klant is gestopt. Vul in wat er al gedaan is, naar verhouding.");
  event(ctx.db, k.order_id, "klus-klaar", { klus: k.id, bedrag: fromCents(cents) });
  if (!cents) return stil(ctx, zet(ctx, k, { stand: k.gestopt_at ? "vervallen" : "betaald", te_betalen: 0, meer: null, klaar_at: Date.now(), ...(k.gestopt_at ? {} : { betaald_at: Date.now() }) }));
  return meldKlant(ctx, zet(ctx, k, { stand: "klaar", te_betalen: cents, meer: null, klaar_at: Date.now() }), "Je klus is klaar", `Je betaalt ${euro(fromCents(cents))}, met btw. ${WAAR}`);
}

/** De klant ziet ervan af of stopt. Is er al gewerkt, dan betaalt hij alleen dat. */
export async function stop(ctx: Ctx, k: Klus) {
  magNu(k, "gevraagd", "aangeboden", "akkoord");
  event(ctx.db, k.order_id, "klus-gestopt", { klus: k.id });
  if (k.stand !== "akkoord" || !uren(ctx, k.id).length) return stil(ctx, zet(ctx, k, { stand: "vervallen", gestopt_at: Date.now(), meer: null }));
  const na = zet(ctx, k, { gestopt_at: Date.now(), meer: null });
  if (k.reken === "uur") return rondAf(ctx, na);
  await trySend(ctx.mail, ctx.cfg.adminEmail, "Een klant stopt met een klus", `Vul in wat er al gedaan is.\n\n${ctx.cfg.publicUrl}/beheer/#/klus/${k.id}`);
  return na;
}
/** De aanbieder doet het niet, of trekt zijn voorstel in. */
export async function wijsAf(ctx: Ctx, k: Klus) {
  magNu(k, "gevraagd", "aangeboden");
  return meldKlant(ctx, zet(ctx, k, { stand: "vervallen" }), "Je aanvraag gaat niet door", `Je aanbieder kan deze klus niet doen. Je betaalt niets. Vragen? Stel ze in de app, onder Hulp vragen.`);
}

// ───────── Betalen ─────────

export async function betaal(ctx: Ctx, k0: Klus) {
  return withLock(k0.order_id, async () => {
    const k = nodig(ctx, k0.id), o = getOrder(ctx.db, k.order_id)!, cust = getCustomer(ctx.db, o.customer_id)!;
    magNu(k, "klaar");
    const p = await ctx.apis.mollie.createPayment({
      amount: { currency: "EUR", value: fromCents(k.te_betalen!) }, description: `Klus bij ${o.domain} (${k.id.slice(0, 8)})`,
      redirectUrl: `${ctx.cfg.publicUrl}/betaald?order=${o.id}`, webhookUrl: `${ctx.cfg.publicUrl}/v1/mollie/webhook`,
      ...(cust.mollie_customer_id ? { customerId: cust.mollie_customer_id } : {}), sequenceType: "oneoff", locale: "nl_NL",
      metadata: { orderId: o.id, purpose: "klus", klusId: k.id },
    });
    const checkoutUrl = p?._links?.checkout?.href as string | undefined;
    if (!p?.id || !checkoutUrl) throw new Error("Mollie gaf geen betaallink terug");
    recordPayment(ctx, o, p, "klus");
    zet(ctx, k, { payment_id: p.id });
    return checkoutUrl;
  });
}
/** Uit de webhook. Geeft false als deze betaling dubbel is: dan krijgt de klant hem terug. */
export function verwerkBetaling(ctx: Ctx, o: OrderRow, p: { id: string; status: string; metadata?: { klusId?: string } }): "betaald" | "dubbel" | "niets" {
  const k = klus(ctx, String(p.metadata?.klusId ?? "")) ?? (ctx.db.prepare("SELECT * FROM klussen WHERE payment_id = ?").get(p.id) as Klus | undefined);
  if (!k || k.order_id !== o.id) return "niets";
  if (p.status === "paid") {
    if (k.stand === "betaald") return k.payment_id === p.id ? "betaald" : "dubbel";
    stil(ctx, zet(ctx, k, { stand: "betaald", betaald_at: Date.now(), payment_id: p.id }));
    event(ctx.db, o.id, "klus-betaald", { klus: k.id, id: p.id });
    return "betaald";
  }
  if (p.status === "charged_back" && k.payment_id === p.id && k.stand === "betaald") { zet(ctx, k, { stand: "klaar", betaald_at: null }); event(ctx.db, o.id, "chargeback", { id: p.id }); }
  return "niets";
}
/** De regel op de factuur. */
export function factuurRegel(ctx: Ctx, pay: Pick<PaymentRow, "id">) {
  const k = ctx.db.prepare("SELECT * FROM klussen WHERE payment_id = ?").get(pay.id) as Klus | undefined;
  if (!k) return null;
  const n = gewerkt(ctx, k.id);
  return { titel: `${SOORTEN[k.soort]}: ${k.titel}`, detail: k.reken === "uur" ? (n === 1 ? "1 kwartier" : `${n} kwartieren`) : null };
}
