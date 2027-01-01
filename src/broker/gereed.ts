/**
 * Klaar voor klanten: het slot op bestellen, de acht punten die eerst bewezen moeten zijn, en de afspraken over hulp en
 * vervanging. Zolang het slot dicht is, kan alleen een medewerker van de Dienst zelf bestellen, om de weg van een klant na
 * te lopen. Wat de Dienst zelf kan zien, rekent hij uit (`feiten`); de rest tekent de eigenaar af met hoe het is bewezen.
 * Opengaan kan alleen de eigenaar, en pas als alle punten af zijn. Zie BROKER.md, "Klaar voor klanten".
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "./context.js";
import { event, getSetting, setSetting } from "./db.js";
import { currentDoc, SOORTEN } from "./juridisch.js";
import { getBrand } from "./brand.js";
import { issueCode } from "./codes.js";
import { vrijeDag } from "./bedenktijd.js";
import { domeinenKan } from "./eigendom.js";
import { geoefend } from "./incidenten.js";
import type { DienstBackup } from "./backup.js";
import { UserError } from "./fout.js";
import { kostenVan } from "./prijs/kosten.js";
import { toCents, vatSplit } from "./bedrag.js";
import { todayNl } from "./dag.js";
import { type StaffRow, audit } from "./verslag.js";
import { type Afspraken, getAfspraken } from "./afspraken.js";
import { type Wie, echtGeld, inschrijvenOpen, isWie, standVan, wachtlijstUrl, wieMagBestellen } from "./wachtlijst/stand.js";

// ───────── Afspraken over hulp en vervanging ─────────

export function saveAfspraken(ctx: Ctx, body: any): Afspraken {
  const getal = (v: unknown, min: number, max: number, wat: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new UserError(400, `${wat}: kies een heel getal van ${min} tot en met ${max}`);
    return n;
  };
  const next: Afspraken = {
    antwoordDagen: getal(body?.antwoordDagen, 1, 10, "Werkdagen tot antwoord"),
    storingDagen: getal(body?.storingDagen, 1, 5, "Werkdagen bij een storing"),
    stopDagen: getal(body?.stopDagen, 30, 365, "Dagen vooraf als je stopt"),
    vervanger: String(body?.vervanger ?? "").trim().slice(0, 100),
  };
  setSetting(ctx.db, "afspraken", next);
  return next;
}

/** De laatste dag (JJJJ-MM-DD) waarop een vraag van `sinds` nog op tijd antwoord krijgt: n werkdagen later. */
export function antwoordVoor(sinds: number, dagen: number): string {
  let d = todayNl(new Date(sinds));
  for (let n = 0; n < dagen;) {
    d = new Date(Date.parse(`${d}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
    if (!vrijeDag(d)) n++;
  }
  return d;
}
export const teLaat = (ctx: Ctx, t: { status: string; updated_at: number }, vandaag = todayNl()) =>
  t.status === "open" && vandaag > antwoordVoor(t.updated_at, getAfspraken(ctx).antwoordDagen);
/** Vragen die te lang wachten (voor het overzicht). */
export const vragenTeLaat = (ctx: Ctx) =>
  (ctx.db.prepare("SELECT status, updated_at FROM tickets WHERE status = 'open'").all() as { status: string; updated_at: number }[]).filter((t) => teLaat(ctx, t)).length;

// ───────── De acht punten ─────────

export interface Feit { ok: boolean; tekst: string }
interface Akkoord { by: string; at: number; bewijs: string }
interface Punt { id: string; titel: string; uitleg: string; feiten?: (ctx: Ctx, backup: DienstBackup | null) => Feit[] }

const telt = (ctx: Ctx, sql: string) => (ctx.db.prepare(sql).get() as { n: number }).n > 0;
/** Pakketten waar geld bij moet: de geschatte kosten zijn hoger dan de prijs zonder btw. */
const metVerlies = (ctx: Ctx) => ctx.cfg.bundles.filter((b) => (kostenVan(ctx, b) ?? 0) > vatSplit(toCents(b.monthly.value), ctx.cfg.vatPercent).excl).map((b) => b.title);
/** Proefbestellingen: besteld door een medewerker van de Dienst zelf. */
const PROEF = "o.customer_id IN (SELECT c.id FROM customers c JOIN staff s ON s.email = c.email)";

export const PUNTEN: Punt[] = [
  { id: "klantweg", titel: "De hele weg van een klant", uitleg: "Bestel zelf een cloud met het adres waarmee je in het beheer inlogt. Betaal, wacht tot hij klaar is, zeg op en betaal terug. Doe dit eerst met proefbetalingen en daarna één keer met echt geld.",
    feiten: (ctx) => [
      ...metVerlies(ctx).map((titel) => ({ ok: true, tekst: `Let op: het pakket ${titel} kost je meer dan het opbrengt. Kijk bij Aanbod naar de prijs, of zet de servers bij een goedkopere aanbieder` })),
      ...(ctx.cfg.adresUrl || ctx.cfg.freeZone || domeinenKan(ctx) ? [] : [{ ok: true, tekst: "Let op: je geeft nog geen adressen uit. Een klant heeft dan een eigen domeinnaam nodig en moet die zelf instellen" }]),
      { ok: echtGeld(ctx), tekst: "Mollie staat op echte betalingen" },
      { ok: telt(ctx, `SELECT COUNT(*) AS n FROM orders o JOIN steps t ON t.order_id = o.id AND t.id = 'ready' AND t.state = 'done' WHERE o.paid_at IS NOT NULL AND ${PROEF}`), tekst: "Een proefbestelling is betaald en de cloud was klaar" },
      { ok: telt(ctx, `SELECT COUNT(*) AS n FROM orders o WHERE o.paid_at IS NOT NULL AND o.status = 'cancelled' AND ${PROEF}`), tekst: "Een proefbestelling is opgezegd" },
      { ok: telt(ctx, `SELECT COUNT(*) AS n FROM orders o
          JOIN steps t ON t.order_id = o.id AND t.id = 'ready' AND t.state = 'done'
          JOIN payments p ON p.order_id = o.id AND p.id = o.mollie_payment_id AND p.status = 'paid'
          WHERE ${PROEF} AND o.status = 'cancelled' AND o.paid_at IS NOT NULL AND CAST(p.amount AS REAL) > 0
            AND CAST(ROUND(CAST(p.amount AS REAL) * 100) AS INTEGER) = (
              SELECT SUM(CAST(ROUND(CAST(r.amount AS REAL) * 100) AS INTEGER)) FROM refunds r
              WHERE r.order_id = o.id AND r.payment_id = p.id AND r.status = 'refunded')`), tekst: "Dezelfde proefbestelling is volledig terugbetaald" },
    ] },
  { id: "mail", titel: "Mail komt aan", uitleg: "Stuur vanuit een klantcloud een mail naar Gmail en naar Outlook. Kijk of hij in het gewone postvak staat, en antwoord terug.",
    feiten: (ctx) => [{ ok: !!ctx.cfg.smtpUrl, tekst: "De Dienst kan zelf mail versturen" }] },
  { id: "terugzetten", titel: "Terugzetten werkt", uitleg: "Zet een cloud terug op een andere telefoon, met alleen de herstelsleutel." },
  { id: "rustig", titel: "Rustige updates", uitleg: "Klanten krijgen een versie pas als hij een week goed draait. Kijk of een klantcloud dat echt zo doet." },
  { id: "archief", titel: "Veel gegevens en vier weken gebruik", uitleg: "Gebruik zelf vier weken een cloud met een groot archief aan mail en foto's, zonder iets kwijt te raken." },
  { id: "verkoop", titel: "De regels voor verkoop", uitleg: "Publiceer je voorwaarden, je privacyverklaring en je verwerkersovereenkomst, en laat een jurist ze nakijken. Zet hieronder wie dat deed.",
    feiten: (ctx) => {
      const co = ctx.cfg.company, docs = SOORTEN.map((k) => currentDoc(ctx, k));
      return [
        { ok: !!co.name && co.address.length > 0 && !!co.kvk, tekst: "Je bedrijfsnaam, adres en KvK-nummer zijn ingevuld" },
        { ok: docs.every(Boolean), tekst: "De drie teksten zijn gepubliceerd" },
        { ok: docs.every((d) => !!d && !/\[vul in/i.test(d.body)), tekst: "Er staan geen lege plekken meer in de teksten" },
      ];
    } },
  { id: "cyber", titel: "De Cyberbeveiligingswet", uitleg: "Een klein bedrijf valt meestal buiten deze wet. Dat geldt niet als je domeinnamen registreert of zelf DNS aanbiedt. Laat nakijken wat voor jou geldt en zet het antwoord hieronder.",
    feiten: (ctx) => [...(ctx.cfg.openprovider.username ? [{ ok: true, tekst: "Let op: je verkoopt domeinnamen. Dan is aanmelden bij het NCSC waarschijnlijk verplicht, hoe klein je ook bent" }] : []),
      { ok: true, tekst: "Let op: breng je de software zelf uit, dan geldt ook de Cyber Resilience Act. Het dossier daarvoor staat bij elke versie op GitHub, en de verklaring moet getekend zijn voor 11 december 2027" }] },
  { id: "hulp", titel: "Hulp, vervanging en datalekken", uitleg: "Leg vast hoe snel je antwoordt en wie je vervangt, en oefen één keer een datalek.",
    feiten: (ctx, backup) => {
      const a = getSetting<Afspraken>(ctx.db, "afspraken");
      const beheerders = (ctx.db.prepare("SELECT COUNT(*) AS n FROM staff s WHERE s.role IN ('eigenaar','beheer') AND (s.totp_enc IS NOT NULL OR EXISTS (SELECT 1 FROM staff_keys k WHERE k.staff_id = s.id))").get() as { n: number }).n;
      return [
        { ok: !!a?.vervanger, tekst: "De afspraken zijn ingevuld, met een vervanger" },
        { ok: beheerders >= 2, tekst: "Je vervanger kan zelf inloggen als eigenaar of beheerder van de Dienst" },
        { ok: !!backup?.lastBackupAt, tekst: "De Dienst heeft een eigen back-up" },
        { ok: geoefend(ctx), tekst: "Een datalek is één keer geoefend" },
      ];
    } },
];

const akkoorden = (ctx: Ctx) => getSetting<Record<string, Akkoord>>(ctx.db, "gereed") ?? {};

export function gereedView(ctx: Ctx, backup: DienstBackup | null) {
  const ja = akkoorden(ctx);
  const punten = PUNTEN.map((p) => {
    const feiten = p.feiten?.(ctx, backup) ?? [], akkoord = ja[p.id] ?? null;
    return { id: p.id, titel: p.titel, uitleg: p.uitleg, feiten, akkoord, klaar: !!akkoord && feiten.every((f) => f.ok) };
  });
  const s = getSetting<{ open: boolean; by: string; at: number }>(ctx.db, "bestellen");
  return { open: bestellenOpen(ctx), wie: wieMagBestellen(ctx), sinds: s?.at ?? null, door: s?.by ?? null, echtGeld: echtGeld(ctx), klaar: punten.filter((p) => p.klaar).length, punten, afspraken: getAfspraken(ctx) };
}

// ───────── Het slot ─────────

/** Mag iedereen bestellen? */
export const bestellenOpen = (ctx: Ctx) => wieMagBestellen(ctx) === "iedereen";

/** Mag deze klant nu bestellen? Null = ja; anders de melding. Een medewerker mag altijd, om te proberen. */
export function bestelSlot(ctx: Ctx, email: string): string | null {
  const wie = wieMagBestellen(ctx), adres = email.toLowerCase(), naam = getBrand(ctx).name;
  if (wie === "iedereen" || ctx.db.prepare("SELECT 1 FROM staff WHERE email = ?").get(adres)) return null;
  const stand = standVan(ctx, adres);
  // Wie van de lijst klant is geworden, blijft dat: ook als zijn inschrijving na de bewaartijd is gewist.
  if (wie === "wachtlijst" && (stand === "toegelaten" || isKlant(ctx, adres))) return null;
  if (stand === "toegelaten") return `Je bent aan de beurt bij ${naam}, maar bestellen is nog niet open. Je krijgt bericht zodra het kan.`;
  if (stand === "wacht") return `Je staat op de wachtlijst van ${naam}. Je krijgt bericht als je aan de beurt bent.`;
  if (inschrijvenOpen(ctx) && !stand) return `Je kunt nog niet bestellen bij ${naam}. Zet jezelf op de wachtlijst: ${wachtlijstUrl(ctx)}`;
  return `Je kunt nog niet bestellen bij ${naam}. We maken eerst alles goed af.`;
}
const isKlant = (ctx: Ctx, email: string) => !!ctx.db.prepare("SELECT 1 FROM orders o JOIN customers c ON c.id = o.customer_id WHERE c.email = ? AND o.paid_at IS NOT NULL AND o.status <> 'cancelled'").get(email);

type AdminHandler = <R extends { Params?: any; Body?: any; Querystring?: any }>(perm: "staff", fn: (s: StaffRow, req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>) =>
  (req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>;

/** Beheer; het recht "staff" heeft alleen de eigenaar. */
export function registerGereed(app: FastifyInstance, ctx: Ctx, admin: AdminHandler, backup: DienstBackup | null) {
  const view = () => gereedView(ctx, backup);
  app.get("/v1/admin/gereed", admin("staff", async () => view()));
  app.put<{ Body: any }>("/v1/admin/gereed/afspraken", admin("staff", async (s, req) => {
    const a = saveAfspraken(ctx, req.body);
    audit(ctx, s, "afspraken-change", null, { antwoordDagen: a.antwoordDagen, storingDagen: a.storingDagen, stopDagen: a.stopDagen });
    return view();
  }));
  /**
   * Een inlogcode voor een proefbestelling, op het scherm in plaats van per mail: zo kun je de klantweg nalopen zolang de Dienst
   * nog geen mail verstuurt. Alleen voor het eigen adres van de eigenaar, die hier al met een tweede stap is ingelogd.
   */
  app.post("/v1/admin/gereed/code", admin("staff", async (s) => {
    audit(ctx, s, "proef-code");
    return { email: s.email, code: issueCode(ctx.db, ctx.secrets, s.email) };
  }));
  app.post<{ Params: { id: string }; Body: { klaar?: boolean; bewijs?: string } }>("/v1/admin/gereed/punt/:id", admin("staff", async (s, req) => {
    const p = view().punten.find((x) => x.id === req.params.id);
    if (!p) throw new UserError(404, "Dit punt bestaat niet");
    const ja = akkoorden(ctx);
    if (req.body?.klaar === true) {
      const mist = p.feiten.filter((f) => !f.ok);
      if (mist.length) throw new UserError(409, `Dit klopt nog niet: ${mist.map((f) => f.tekst).join("; ")}`);
      const bewijs = String(req.body.bewijs ?? "").trim().slice(0, 500);
      if (bewijs.length < 10) throw new UserError(400, "Schrijf in een zin op hoe dit is bewezen");
      ja[p.id] = { by: s.email, at: Date.now(), bewijs };
    } else delete ja[p.id];
    setSetting(ctx.db, "gereed", ja);
    audit(ctx, s, ja[p.id] ? "gereed-akkoord" : "gereed-terug", p.id, ja[p.id] ? { bewijs: ja[p.id].bewijs } : undefined);
    return view();
  }));
  /** `wie`: niemand, wie is toegelaten van de wachtlijst, of iedereen. Voor klanten van de wachtlijst geldt alles wat voor elke klant geldt. */
  app.post<{ Body: { open?: boolean; wie?: Wie; sure?: boolean } }>("/v1/admin/gereed/bestellen", admin("staff", async (s, req) => {
    const wie: Wie = isWie(req.body?.wie) ? req.body.wie : req.body?.open === true ? "iedereen" : "niemand";
    if (wie !== "niemand") {
      const v = view(), over = v.punten.filter((p) => !p.klaar);
      if (over.length) throw new UserError(409, `Nog niet af: ${over.map((p) => p.titel).join("; ")}`);
      if (req.body?.sure !== true) throw new UserError(400, wie === "iedereen" ? "Bevestig dat iedereen mag bestellen" : "Bevestig dat wie is toegelaten mag bestellen");
    }
    const wat = { iedereen: "bestellen-open", wachtlijst: "bestellen-wachtlijst", niemand: "bestellen-dicht" }[wie];
    setSetting(ctx.db, "bestellen", { open: wie === "iedereen", wie, by: s.email, at: Date.now() });
    event(ctx.db, null, wat, { by: s.email });
    audit(ctx, s, wat);
    return view();
  }));
}
