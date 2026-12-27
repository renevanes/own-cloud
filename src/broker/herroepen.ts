/**
 * De herroepingsknop: een consument kan een overeenkomst die op afstand is gesloten binnen 14 dagen online ontbinden, op
 * een goed zichtbare plek, in twee stappen (invullen en bevestigen), en krijgt daarvan meteen een bevestiging per mail
 * (richtlijn (EU) 2023/2673, artikel 11 bis van richtlijn 2011/83/EU; in Nederland artikel 6:230oa BW).
 *
 * Twee ingangen: ingelogd in de app (Abonnement) en de openbare pagina /herroepen, zonder account of app. Wie ingelogd is,
 * is zeker de klant: dat voert de Dienst zelf meteen uit (incasso stoppen, abonnement per direct uit, alles terugbetalen).
 * De openbare pagina kan ook iemand anders invullen die het adres en de domeinnaam kent; die legt het vast en bevestigt
 * het aan het mailadres van de klant, en een medewerker voert het uit in het beheer.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { type Db, type OrderRow, type PaymentRow, type CustomerRow, getCustomer, getOrder, event } from "./db.js";
import { type Ctx, withLock } from "./context.js";
import { bedenktijdTot } from "./bedenktijd.js";
import { cancelOrder } from "./ops.js";
import { refundLeft, refundPayment } from "./terugbetalen.js";
import { mailKlant, trySend } from "./mail.js";
import { getBrand } from "./brand.js";
import { EMAIL, RateLimit } from "./codes.js";
import { taalVan } from "../taal/index.js";
import { vertaalOm } from "../taal/berichten.js";
import { UserError } from "./fout.js";
import { todayNl } from "./dag.js";
import { dateNl, euro, fromCents } from "./bedrag.js";
import { type StaffRow, audit } from "./verslag.js";
import { isApart } from "./apart/soort.js";
import { readInput } from "./invoer.js";

/**
 * ontvangen: vastgelegd, wacht op een medewerker (openbare pagina). uitvoeren: de Dienst is ermee bezig en probeert het zo
 * nodig opnieuw. verwerkt: gestopt en terugbetaald. afgesloten: door een medewerker niet uitgevoerd, met een reden.
 */
export type HerroepStatus = "ontvangen" | "uitvoeren" | "verwerkt" | "afgesloten";
export interface HerroepRow {
  id: string; order_id: string; customer_id: string; naam: string; email: string; via: "app" | "web";
  /** 1 = binnen de bedenktijd ingediend. */
  op_tijd: number; status: HerroepStatus; received_at: number;
  ack_at: number | null; tries: number; next_at: number;
  processed_at: number | null; refunded: string | null; note: string | null; staff_id: string | null;
}

export const HERROEP_LABELS: Record<HerroepStatus, string> = { ontvangen: "Nog doen", uitvoeren: "Bezig", verwerkt: "Uitgevoerd", afgesloten: "Niet uitgevoerd" };

// ───────── Bedenktijd ─────────

const opTijd = (o: OrderRow, now = Date.now()) => todayNl(new Date(now)) <= bedenktijdTot(o);
const tijdNl = (ms: number) => new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
const kenmerk = (r: Pick<HerroepRow, "id">) => `H-${r.id.slice(0, 8).toUpperCase()}`;

// ───────── Vastleggen ─────────

/** De lopende of uitgevoerde herroeping van een bestelling (een afgesloten herroeping telt niet mee). */
export const herroepingVan = (db: Db, orderId: string) =>
  db.prepare("SELECT * FROM herroepingen WHERE order_id = ? AND status <> 'afgesloten' ORDER BY received_at DESC LIMIT 1").get(orderId) as HerroepRow | undefined;
const needRow = (db: Db, id: string) => {
  const r = db.prepare("SELECT * FROM herroepingen WHERE id = ?").get(id) as HerroepRow | undefined;
  if (!r) throw new UserError(404, "Deze herroeping bestaat niet");
  return r;
};

/** Een naam komt in een mail terecht: alleen letters, cijfers en gewone leestekens, dus geen links. */
export const schoneNaam = (s: unknown) => String(s ?? "").normalize("NFC").replace(/[^\p{L}\p{M}\p{N} .,'’&()-]/gu, " ").replace(/\.(?=\S{2})/g, ". ").replace(/\s+/g, " ").trim().slice(0, 100);

function vastleggen(ctx: Ctx, o: OrderRow, cust: CustomerRow, naam: string, via: "app" | "web"): HerroepRow {
  const status: HerroepStatus = via === "app" ? "uitvoeren" : "ontvangen";
  return ctx.db.transaction(() => {
    const al = herroepingVan(ctx.db, o.id);
    if (al) {
      // Eerst via de openbare pagina, nu ingelogd: dan is het zeker de klant en kan het meteen.
      if (via === "app" && al.status === "ontvangen") ctx.db.prepare("UPDATE herroepingen SET status = 'uitvoeren', next_at = 0, tries = 0 WHERE id = ?").run(al.id);
      return needRow(ctx.db, al.id);
    }
    const id = crypto.randomBytes(8).toString("hex");
    ctx.db.prepare("INSERT INTO herroepingen (id, order_id, customer_id, naam, email, via, op_tijd, status, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, o.id, cust.id, naam, cust.email, via, opTijd(o) ? 1 : 0, status, Date.now());
    event(ctx.db, o.id, "herroepen", { id, via });
    return needRow(ctx.db, id);
  }).immediate();
}

// ───────── Bevestigen en uitvoeren ─────────

/** De bevestiging aan de klant: wat er is verklaard, en wanneer. Mislukt de mail, dan probeert de lus het opnieuw. */
async function bevestig(ctx: Ctx, id: string) {
  const r = needRow(ctx.db, id);
  if (r.ack_at) return;
  const o = getOrder(ctx.db, r.order_id)!, cust = getCustomer(ctx.db, r.customer_id)!, b = getBrand(ctx);
  const contact = b.contact.email ?? ctx.cfg.adminEmail;
  const vervolg = r.via === "app"
    ? isApart(o) ? "We stoppen je abonnement en betalen alles terug wat je hebt betaald. Je cloud blijft draaien. Daarvan krijg je nog een mail." : "We stoppen je abonnement en je cloud, en betalen alles terug wat je hebt betaald. Daarvan krijg je nog een mail."
    : "We verwerken dit zo snel mogelijk. Je krijgt dan nog een mail. Was je op tijd, dan heb je je geld uiterlijk 14 dagen na vandaag terug.";
  const ok = await mailKlant(ctx.mail, cust, "Je hebt de overeenkomst ontbonden: ontvangstbevestiging",
    (vast) => `Hallo,\n\nWe hebben je verklaring ontvangen dat je de overeenkomst voor je Eigen Cloud ontbindt (herroept).\n\nOntvangen op: ${dateNl(todayNl(new Date(r.received_at)))} om ${tijdNl(r.received_at)} uur (Nederlandse tijd)\nNaam: ${vast(r.naam)}\nAdres van je cloud: ${vast(o.domain)}\nBestelling: ${vast(o.id)}\nKenmerk: ${vast(kenmerk(r))}\n\n${vervolg}\n\n${isApart(o) ? "" : "Wil je iets uit je cloud bewaren? Haal het er dan nu uit.\n\n"}Heb je dit niet zelf gedaan? Laat het ons dan meteen weten${contact ? ` via ${contact}` : ""}.\n\nBewaar deze mail als bewijs.\n\nGroet,\n${vast(b.name)}`);
  if (ok) ctx.db.prepare("UPDATE herroepingen SET ack_at = ? WHERE id = ?").run(Date.now(), id);
}

/** Eerste, maandelijkse en achterstallige betalingen (de cent van een nieuwe betaalmethode gaat al vanzelf terug). */
const betaald = (db: Db, orderId: string) =>
  db.prepare("SELECT * FROM payments WHERE order_id = ? AND status = 'paid' AND COALESCE(kind, 'first') IN ('first','recurring','settle') ORDER BY created_at").all(orderId) as PaymentRow[];

/**
 * Abonnement per vandaag stoppen en alles terugbetalen. Kan zonder gevolgen vaker draaien: opzeggen gebeurt één keer en
 * terugbetalen alleen wat er nog niet terug is.
 */
async function voerUit(ctx: Ctx, id: string) {
  await withLock(`herroepen:${id}`, async () => {
    const r = needRow(ctx.db, id);
    if (r.status !== "uitvoeren") return;
    await cancelOrder(ctx, r.order_id, { herroepen: true });
    await betaalTerug(ctx, r);
    const o = getOrder(ctx.db, r.order_id)!, cust = getCustomer(ctx.db, r.customer_id)!;
    const cents = (ctx.db.prepare("SELECT COALESCE(SUM(CAST(ROUND(CAST(amount AS REAL) * 100) AS INTEGER)), 0) AS c FROM refunds WHERE order_id = ?").get(o.id) as { c: number }).c;
    const bedrag = fromCents(cents);
    ctx.db.prepare("UPDATE herroepingen SET status = 'verwerkt', processed_at = ?, refunded = ? WHERE id = ?").run(Date.now(), bedrag, id);
    event(ctx.db, o.id, "herroepen-verwerkt", { id, refunded: bedrag });
    const domein = o.domain_mode === "register" || o.domain_mode === "transfer";
    await mailKlant(ctx.mail, cust, "Je abonnement is gestopt",
      (vast) => `Hallo,\n\nJe overeenkomst voor ${vast(o.domain)} is ontbonden en je abonnement is gestopt. Er wordt niets meer afgeschreven.\n\n${cents > 0 ? `We hebben ${euro(bedrag)} teruggestuurd, op dezelfde manier als je hebt betaald. Dat staat meestal binnen een paar werkdagen op je rekening.` : "Je had nog niets betaald, dus er is niets om terug te betalen."}\n\n${isApart(o) ? "Je cloud blijft gewoon draaien: de servers staan op jouw naam." : "We bewaren je gegevens nog 30 dagen, zodat je ze kunt meenemen."}${domein ? " Je domeinnaam blijft van jou: vraag in de app een verhuiscode aan." : ""}\n\nKenmerk: ${vast(kenmerk(r))}\n\nGroet,\n${vast(getBrand(ctx).name)}`);
    await trySend(ctx.mail, ctx.cfg.adminEmail, `Herroepen: ${o.domain}`,
      `Bestelling ${o.id} (${cust.email}) is ontbonden binnen de bedenktijd en ${euro(bedrag)} is terugbetaald.${isApart(o) ? "" : ` Opruimen na 30 dagen: npm run dienst:cli -- opruimen ${o.id} --zeker`}`);
  });
}

async function betaalTerug(ctx: Ctx, r: HerroepRow) {
  for (const p of betaald(ctx.db, r.order_id)) {
    if (refundLeft(ctx, p) > 0) await refundPayment(ctx, p, { description: "Terugbetaling: overeenkomst ontbonden", staffId: r.staff_id, key: `${r.id}-${p.id}` });
  }
}

/** Bevestigen en (als dat aan de beurt is) uitvoeren; lukt iets niet, dan steeds later opnieuw, hooguit elk uur. */
async function werkAf(ctx: Ctx, id: string) {
  await bevestig(ctx, id);
  try { await voerUit(ctx, id); }
  catch (e) {
    const r = needRow(ctx.db, id);
    event(ctx.db, r.order_id, "herroepen-error", (e as Error).message);
    if (r.tries === 4) await trySend(ctx.mail, ctx.cfg.adminEmail, "Een herroeping lukt niet", `Bestelling ${r.order_id}: ${(e as Error).message}\nDe Dienst blijft het proberen. Het geld moet binnen 14 dagen na de herroeping terug zijn.`);
  }
  const r = needRow(ctx.db, id);
  if (!r.ack_at || r.status === "uitvoeren") ctx.db.prepare("UPDATE herroepingen SET tries = tries + 1, next_at = ? WHERE id = ?").run(Date.now() + Math.min(60_000 * 2 ** r.tries, 3600_000), id);
}

/** Voor de achtergrondlus: wat nog bevestigd of uitgevoerd moet worden, en geld dat na de herroeping nog binnenkwam. */
export async function herroepingenBij(ctx: Ctx) {
  const rows = ctx.db.prepare("SELECT id FROM herroepingen WHERE (ack_at IS NULL OR status = 'uitvoeren') AND status <> 'afgesloten' AND next_at <= ? LIMIT 50").all(Date.now()) as { id: string }[];
  for (const { id } of rows) await withLock(`herroepen-bij:${id}`, () => werkAf(ctx, id));
  const laat = ctx.db.prepare(`SELECT DISTINCT h.* FROM herroepingen h JOIN payments p ON p.order_id = h.order_id
    WHERE h.status = 'verwerkt' AND p.status = 'paid' AND h.next_at <= ?
      AND COALESCE(p.kind, 'first') IN ('first','recurring','settle') AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.payment_id = p.id)`).all(Date.now()) as HerroepRow[];
  for (const r of laat) {
    try { await betaalTerug(ctx, r); }
    catch (e) {
      event(ctx.db, r.order_id, "herroepen-error", (e as Error).message);
      ctx.db.prepare("UPDATE herroepingen SET next_at = ? WHERE id = ?").run(Date.now() + 3600_000, r.id);
    }
  }
}

/** Meteen beginnen, maar de klant niet laten wachten op Mollie of de mailserver. */
const start = (ctx: Ctx, id: string) => ctx.track(withLock(`herroepen-bij:${id}`, () => werkAf(ctx, id)));

// ───────── In de app (ingelogd) ─────────

/** Voor het abonnementsscherm: tot wanneer het kan, of wanneer het gebeurd is. `null` = de bedenktijd is voorbij. */
export function herroepView(ctx: Ctx, o: OrderRow) {
  const r = herroepingVan(ctx.db, o.id);
  if (r) return { op: r.received_at, kenmerk: kenmerk(r), status: r.status, terug: r.refunded ? { currency: "EUR", value: r.refunded } : null };
  if (!opTijd(o) || !o.paid_at) return null;
  const reg = readInput(ctx, o).registrant;
  return { tot: bedenktijdTot(o), naam: reg ? `${reg.firstName} ${reg.lastName}`.trim() : "" };
}

export async function herroep(ctx: Ctx, o: OrderRow, body: { naam?: unknown }) {
  const naam = schoneNaam(body.naam);
  if (naam.length < 2) throw new UserError(400, "Vul je naam in");
  if (!herroepingVan(ctx.db, o.id) && !opTijd(o)) throw new UserError(409, `Je bedenktijd liep tot en met ${dateNl(bedenktijdTot(o))}. Je kunt je abonnement wel elke maand opzeggen.`);
  const r = vastleggen(ctx, o, getCustomer(ctx.db, o.customer_id)!, naam, "app");
  start(ctx, r.id);
  return { ok: true, op: r.received_at, kenmerk: kenmerk(r) };
}

// ───────── Openbare pagina ─────────

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function pagina(ctx: Ctx, req: FastifyRequest, reply: FastifyReply, status: number, inhoud: (vast: (s: unknown) => string) => string) {
  const b = getBrand(ctx);
  const accent = b.accentColor && /^#[0-9a-f]{6}$/i.test(b.accentColor) ? b.accentColor : "#0c6b4e";
  const taal = taalVan(req);
  const html = vertaalOm(taal, (v) => {
    const vast = (s: unknown) => v(esc(s));
    return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Overeenkomst ontbinden</title><style>
@font-face{font-family:"Geist";font-weight:100 900;font-display:swap;src:url("/beheer/fonts/geist-latin-wght-normal.woff2") format("woff2")}
:root{--bg:#f3f5f4;--panel:#fff;--line:#8b9692;--text:#101916;--muted:#5a6763;--accent:${accent};--fout:#a3231c}
@media (prefers-color-scheme:dark){:root{--bg:#0c1110;--panel:#141b19;--line:#66736e;--text:#e8efec;--muted:#97a7a1;--fout:#ff9d94}}
*{box-sizing:border-box}body{margin:0;font:17px/1.5 "Geist",system-ui,sans-serif;background:var(--bg);color:var(--text)}
main{max-width:34rem;margin:0 auto;padding:28px 20px 48px}h1{font-size:27px;line-height:1.2;margin:4px 0 10px}p{margin:0 0 14px}
.merk{color:var(--muted);font-size:15px;margin:0}label{display:block;font-weight:600;margin:0 0 14px}
input{display:block;width:100%;margin-top:5px;padding:12px;font:inherit;font-weight:400;color:inherit;background:var(--panel);border:1px solid var(--line);border-radius:10px}
button{font:inherit;font-weight:650;padding:14px 18px;border:0;border-radius:10px;background:${accent};color:#fff;width:100%;cursor:pointer}
button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.fout{color:var(--fout);font-weight:600}small{color:var(--muted)}dl{margin:0 0 18px}dt{color:var(--muted);font-size:15px}dd{margin:0 0 8px;font-weight:600;overflow-wrap:anywhere}a{color:inherit}
</style></head><body><main><p class="merk">${vast(b.name)}</p>
${inhoud(vast)}
</main></body></html>`;
  }, { html: true });
  return reply.code(status).type("text/html; charset=utf-8").header("content-security-policy", CSP).header("x-content-type-options", "nosniff")
    .header("referrer-policy", "no-referrer").header("cache-control", "no-store").send(html);
}

/** De bestelling bij dit mailadres én deze domeinnaam of dit bestelnummer (nieuwste eerst). */
function zoekBestelling(db: Db, email: string, wat: string): { o: OrderRow; cust: CustomerRow } | null {
  const cust = db.prepare("SELECT * FROM customers WHERE email = ?").get(email) as CustomerRow | undefined;
  if (!cust) return null;
  const domein = wat.toLowerCase().replace(/^https?:\/\//, "").replace(/^(?:www|cloud)\./, "").replace(/[/.]+$/, "");
  const o = db.prepare("SELECT * FROM orders WHERE customer_id = ? AND (domain = ? OR id = ?) ORDER BY paid_at IS NULL, status = 'cancelled', created_at DESC LIMIT 1").get(cust.id, domein, wat.toLowerCase()) as OrderRow | undefined;
  return o ? { o, cust } : null;
}

type Formulier = { naam?: string; email?: string; bestelling?: string; stap?: string };
type AdminHandler = <R extends { Params?: any; Body?: any; Querystring?: any }>(perm: "customers.read" | "refund", fn: (s: StaffRow, req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>) =>
  (req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>;

export function registerHerroepen(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  const limiet = new RateLimit(30, 60 * 60_000), limietAdres = new RateLimit(6, 60 * 60_000);
  const lees = (raw: unknown) => {
    const f = (raw ?? {}) as Record<string, unknown>;
    return { naam: schoneNaam(f.naam), email: String(f.email ?? "").trim().toLowerCase().slice(0, 200), bestelling: String(f.bestelling ?? "").trim().slice(0, 253) };
  };
  const stap1 = (req: FastifyRequest, reply: FastifyReply, f: ReturnType<typeof lees>, fout = "", status = 200) => pagina(ctx, req, reply, status, (vast) => `<h1>Overeenkomst ontbinden</h1>
<p>Heb je minder dan 14 dagen geleden besteld? Dan kun je er zonder reden van af. Je krijgt meteen een bevestiging per mail.</p>
${fout ? `<p class="fout" role="alert">${esc(fout)}</p>` : ""}<form method="post" action="/herroepen">
<label>Je naam<input name="naam" autocomplete="name" required maxlength="100" value="${vast(f.naam)}"></label>
<label>E-mailadres van je abonnement<input name="email" type="email" autocomplete="email" required maxlength="200" value="${vast(f.email)}"></label>
<label>Domeinnaam of bestelnummer<input name="bestelling" autocapitalize="none" spellcheck="false" required maxlength="253" value="${vast(f.bestelling)}"></label>
<button name="stap" value="1">Hier de overeenkomst ontbinden</button></form>
<p style="margin-top:14px"><small>Je bevestigt het op de volgende pagina.</small></p>`);

  app.get<{ Querystring: Formulier }>("/herroepen", async (req, reply) => stap1(req, reply, lees(req.query)));
  app.post<{ Body: Formulier }>("/herroepen", async (req, reply) => {
    const f = lees(req.body);
    const contact = getBrand(ctx).contact.email ?? ctx.cfg.adminEmail;
    if (!limiet.ok(req.ip)) return stap1(req, reply, f, `Je hebt dit net al een paar keer geprobeerd. Probeer het later opnieuw${contact ? ` of mail ons: ${contact}` : ""}.`, 429);
    if (f.naam.length < 2 || !EMAIL.test(f.email) || !f.bestelling) return stap1(req, reply, f, "Vul je naam, je e-mailadres en je domeinnaam of bestelnummer in.", 400);
    const gevonden = zoekBestelling(ctx.db, f.email, f.bestelling);
    if (!gevonden) return stap1(req, reply, f, `We vinden geen bestelling met dit e-mailadres en deze domeinnaam of dit nummer. Kijk het na${contact ? `, of mail ons: ${contact}` : ""}.`, 404);
    if ((req.body as Formulier)?.stap !== "2") {
      return pagina(ctx, req, reply, 200, (vast) => `<h1>Klopt dit?</h1>
<dl><dt>Naam</dt><dd>${vast(f.naam)}</dd><dt>Bevestiging naar</dt><dd>${vast(f.email)}</dd><dt>Je ontbindt de overeenkomst voor</dt><dd>${vast(f.bestelling)}</dd></dl>
<p>Je cloud stopt en je krijgt terug wat je hebt betaald. Haal eerst uit je cloud wat je wilt bewaren.</p>
<form method="post" action="/herroepen"><input type="hidden" name="naam" value="${vast(f.naam)}"><input type="hidden" name="email" value="${vast(f.email)}"><input type="hidden" name="bestelling" value="${vast(f.bestelling)}">
<button name="stap" value="2">Ontbinding bevestigen</button></form>
<p style="margin-top:14px"><a href="/herroepen">Terug</a></p>`);
    }
    const al = herroepingVan(ctx.db, gevonden.o.id);
    if (!al && !limietAdres.ok(gevonden.cust.id)) return stap1(req, reply, f, "Je hebt dit net al een paar keer gedaan. Probeer het later opnieuw.", 429);
    const r = vastleggen(ctx, gevonden.o, gevonden.cust, f.naam, "web");
    if (!al) {
      start(ctx, r.id);
      ctx.track(trySend(ctx.mail, ctx.cfg.adminEmail, `Herroeping ontvangen: ${gevonden.o.domain}`,
        `Er is een herroeping ingediend via de openbare pagina voor bestelling ${gevonden.o.id}${r.op_tijd ? "" : " (na de bedenktijd)"}.\nVoer hem uit in het beheer, bij Herroepingen. Het geld moet binnen 14 dagen terug zijn.`));
    }
    return pagina(ctx, req, reply, 200, (vast) => `<h1>We hebben het ontvangen</h1>
<p>Je verklaring is binnen op ${dateNl(todayNl(new Date(r.received_at)))} om ${tijdNl(r.received_at)} uur. We sturen de bevestiging naar je e-mailadres.</p>
<dl><dt>Kenmerk</dt><dd>${vast(kenmerk(r))}</dd></dl>
<p>Geen mail gekregen? Kijk bij je spam${contact ? `, of mail ons: ${vast(contact)}` : ""}.</p>`);
  });

  // ── Beheer ──
  const view = (r: HerroepRow & { domain: string }) => ({
    id: r.id, orderId: r.order_id, domain: r.domain, naam: r.naam, email: r.email, via: r.via, opTijd: !!r.op_tijd, status: r.status, statusLabel: HERROEP_LABELS[r.status],
    kenmerk: kenmerk(r), receivedAt: r.received_at, bevestigdAt: r.ack_at, uiterlijk: r.received_at + 14 * 86400_000, processedAt: r.processed_at, refunded: r.refunded, note: r.note,
  });
  const lijst = () => (ctx.db.prepare("SELECT h.*, o.domain FROM herroepingen h JOIN orders o ON o.id = h.order_id ORDER BY h.status NOT IN ('ontvangen','uitvoeren'), h.received_at DESC LIMIT 500").all() as (HerroepRow & { domain: string })[]).map(view);
  app.get("/v1/admin/herroepingen", admin("customers.read", async () => ({ herroepingen: lijst() })));
  app.post<{ Params: { id: string } }>("/v1/admin/herroepingen/:id/uitvoeren", admin("refund", async (s, req) => {
    const r = needRow(ctx.db, req.params.id);
    if (r.status === "verwerkt") throw new UserError(409, "Deze herroeping is al uitgevoerd");
    if (r.status === "afgesloten" && herroepingVan(ctx.db, r.order_id)) throw new UserError(409, "Er is al een nieuwere herroeping voor deze bestelling");
    ctx.db.prepare("UPDATE herroepingen SET status = 'uitvoeren', staff_id = ?, note = NULL, tries = 0, next_at = 0 WHERE id = ?").run(s.id, r.id);
    audit(ctx, s, "herroepen-uitvoeren", r.order_id, { id: r.id });
    await withLock(`herroepen-bij:${r.id}`, () => werkAf(ctx, r.id));
    const na = needRow(ctx.db, r.id);
    return { ok: true, status: na.status, refunded: na.refunded };
  }));
  app.post<{ Params: { id: string }; Body: { note?: string } }>("/v1/admin/herroepingen/:id/afsluiten", admin("refund", async (s, req) => {
    const r = needRow(ctx.db, req.params.id);
    if (r.status !== "ontvangen") throw new UserError(409, "Alleen een herroeping die nog moet gebeuren, kun je afsluiten");
    const note = String(req.body?.note ?? "").trim().slice(0, 500);
    if (note.length < 5) throw new UserError(400, "Vul in waarom je deze herroeping niet uitvoert");
    ctx.db.prepare("UPDATE herroepingen SET status = 'afgesloten', staff_id = ?, note = ?, processed_at = ? WHERE id = ?").run(s.id, note, Date.now(), r.id);
    event(ctx.db, r.order_id, "herroepen-afgesloten", { id: r.id });
    audit(ctx, s, "herroepen-afsluiten", r.order_id, { id: r.id, note });
    return { ok: true };
  }));
}

/** Hoeveel er nog op een medewerker wachten (voor het overzicht en de telling in het menu). */
export const openHerroepingen = (db: Db) => (db.prepare("SELECT COUNT(*) AS n FROM herroepingen WHERE status IN ('ontvangen','uitvoeren')").get() as { n: number }).n;
