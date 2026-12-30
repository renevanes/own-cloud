/**
 * Register van datalekken en beveiligingsproblemen. De AVG (artikel 33 lid 5) vraagt om álle datalekken vast te leggen, ook als
 * je ze niet meldt. Bij elk incident staat tot wanneer je wat moet melden:
 * - klanten: binnen 48 uur, zo staat het in de verwerkersovereenkomst (juridisch.ts);
 * - Autoriteit Persoonsgegevens: binnen 72 uur, als het om gegevens gaat waar de aanbieder zelf verantwoordelijk voor is;
 * - fout in de app of de software die wordt misbruikt, of een ernstig voorval bij het maken of uitgeven ervan (Cyber Resilience Act, artikel 14,
 *   sinds 11-09-2026): binnen 24 uur een eerste melding, binnen 72 uur een aanvulling, en een eindverslag. In Nederland gaat dat via het NCSC. Dat
 *   geldt voor wie de software uitbrengt. Het eindverslag moet er zijn binnen 14 dagen nadat het herstel uit is, of bij een voorval binnen een
 *   maand na de aanvulling. Is de eerste melding niet nodig, dan vervalt de rest.
 * De Dienst meldt niets vanzelf bij een ander. Een oefening gaat nooit naar klanten.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "./context.js";
import { type CustomerRow, getOrder } from "./db.js";
import { getBrand } from "./brand.js";
import { stuurPost, voorKlant } from "./post.js";
import { UserError } from "./fout.js";
import { type StaffRow, audit, getStaff } from "./verslag.js";
import { createAnnouncement } from "./mededeling.js";

const UUR = 60 * 60_000;
/** `enisa` is de eerste melding: zo heette hij al toen het er nog één was. */
export type Melding = "klanten" | "ap" | "enisa" | "aanvulling" | "herstel" | "eindverslag";
const LABEL: Record<Melding, string> = { klanten: "Klanten inlichten", ap: "Melden bij de Autoriteit Persoonsgegevens", enisa: "Eerste melding bij het NCSC",
  aanvulling: "Aanvulling bij het NCSC", herstel: "De herstelde versie is uit", eindverslag: "Eindverslag bij het NCSC" };
/** In de kolom `software`: 0 is geen van beide. */
const SOORT = { lek: 1, voorval: 2 } as const;

interface Gedaan { at: number; by: string; note: string; nodig: boolean; /** Wanneer het echt gebeurde, als dat eerder was dan het vastleggen. */ op?: number }
interface IncidentRow {
  id: string; titel: string; wat: string; ontdekt_at: number; oefening: number; software: number; order_ids: string | null;
  meldingen: string; maatregelen: string | null; status: "open" | "afgerond"; created_by: string | null; created_at: number; closed_at: number | null;
}

export const openIncidenten = (ctx: Ctx) => (ctx.db.prepare("SELECT COUNT(*) AS n FROM incidenten WHERE status = 'open'").get() as { n: number }).n;
export const geoefend = (ctx: Ctx) => !!ctx.db.prepare("SELECT 1 FROM incidenten WHERE status = 'afgerond'").get();

const tekst = (v: unknown, max: number) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);
type Meldingen = Partial<Record<Melding, Gedaan>>;
function soorten(i: IncidentRow, m: Meldingen): Melding[] {
  const alle: Melding[] = !i.software ? ["klanten", "ap"] : m.enisa && !m.enisa.nodig ? ["enisa", "klanten", "ap"]
    : ["enisa", "klanten", "ap", "aanvulling", ...(i.software === SOORT.lek ? ["herstel" as const] : []), "eindverslag"];
  return i.status === "afgerond" ? alle.filter((k) => m[k]) : alle; // een oud datalek krijgt er later geen stappen bij
}
/** Dezelfde dag een maand later, of de laatste dag van die maand als hij korter is. */
export function maandLater(at: number) {
  const d = new Date(at), dag = d.getUTCDate(); d.setUTCMonth(d.getUTCMonth() + 1);
  if (d.getUTCDate() !== dag) d.setUTCDate(0);
  return d.getTime();
}
/** Waar de termijn van het eindverslag vanaf telt. */
const begin = (i: IncidentRow, m: Meldingen) => (i.software === SOORT.lek ? m.herstel : m.aanvulling);
/** Tot wanneer iets kan. Het herstel zelf heeft geen termijn, en het eindverslag pas als het moment waarop hij begint te lopen er is. */
function uiterlijk(i: IncidentRow, k: Melding, m: Meldingen): number | null {
  if (k === "herstel") return null;
  if (k !== "eindverslag") return i.ontdekt_at + { klanten: 48, ap: 72, enisa: 24, aanvulling: 72 }[k] * UUR;
  const vanaf = begin(i, m);
  return !vanaf?.nodig ? null : i.software === SOORT.lek ? (vanaf.op ?? vanaf.at) + 14 * 24 * UUR : maandLater(vanaf.op ?? vanaf.at);
}

function view(ctx: Ctx, i: IncidentRow) {
  const m = JSON.parse(i.meldingen) as Meldingen;
  return {
    id: i.id, titel: i.titel, wat: i.wat, ontdektAt: i.ontdekt_at, oefening: !!i.oefening, software: i.software === SOORT.voorval ? "voorval" : i.software ? "lek" : null,
    orderIds: i.order_ids ? (JSON.parse(i.order_ids) as string[]) : null, maatregelen: i.maatregelen, status: i.status, closedAt: i.closed_at,
    door: i.created_by ? getStaff(ctx, i.created_by)?.email ?? null : null,
    meldingen: soorten(i, m).map((k) => { const voor = uiterlijk(i, k, m); return { soort: k, soortLabel: LABEL[k], voor, gedaan: m[k] ?? null, teLaat: !m[k] && i.status === "open" && voor !== null && Date.now() > voor }; }),
  };
}

export function maakIncident(ctx: Ctx, s: StaffRow, body: any): IncidentRow {
  const titel = tekst(body?.titel, 140), wat = tekst(body?.wat, 5000);
  if (!titel || wat.length < 10) throw new UserError(400, "Vul een titel in en schrijf op wat er is gebeurd");
  const ontdekt = body?.ontdektAt ? Number(body.ontdektAt) : Date.now();
  if (!Number.isFinite(ontdekt) || ontdekt <= 0 || ontdekt > Date.now() + 60_000) throw new UserError(400, "Het moment van ontdekken klopt niet");
  let orderIds: string[] | null = null;
  if (Array.isArray(body?.orderIds)) {
    orderIds = [...new Set(body.orderIds.map(String))] as string[];
    if (!orderIds.length || orderIds.some((id) => !getOrder(ctx.db, id))) throw new UserError(400, "Kies voor welke klanten dit geldt");
  }
  const id = crypto.randomBytes(8).toString("hex");
  ctx.db.prepare("INSERT INTO incidenten (id, titel, wat, ontdekt_at, oefening, software, order_ids, meldingen, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', 'open', ?, ?)")
    .run(id, titel, wat, Math.floor(ontdekt), body?.oefening === true ? 1 : 0, body?.software === "voorval" ? SOORT.voorval : body?.software === "lek" || body?.software === true ? SOORT.lek : 0, orderIds ? JSON.stringify(orderIds) : null, s.id, Date.now());
  return need(ctx, id);
}
const need = (ctx: Ctx, id: string) => {
  const i = ctx.db.prepare("SELECT * FROM incidenten WHERE id = ?").get(id) as IncidentRow | undefined;
  if (!i) throw new UserError(404, "Dit incident bestaat niet");
  return i;
};

/** Bericht in de app en een mail aan iedereen die het raakt. Geeft hoeveel mails er gaan. */
function lichtKlantenIn(ctx: Ctx, s: StaffRow, i: IncidentRow, bericht: string) {
  const ids = i.order_ids ? (JSON.parse(i.order_ids) as string[]) : null;
  createAnnouncement(ctx, s, { title: i.titel, body: bericht, severity: "storing", ...(ids ? { orderIds: ids } : {}) });
  const klanten = ctx.db.prepare(`SELECT DISTINCT c.* FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.paid_at IS NOT NULL ${ids ? `AND o.id IN (${ids.map(() => "?").join(",")})` : ""}`).all(...(ids ?? [])) as CustomerRow[];
  const brand = getBrand(ctx), contact = brand.contact.email ?? ctx.cfg.adminEmail;
  // Ze gaan allemaal in de rij: met honderden klanten hoeft de medewerker hier niet op te wachten, en er raakt er geen een kwijt.
  for (const k of klanten) {
    voorKlant(ctx, k, (vast) => `Belangrijk bericht over je gegevens: ${vast(i.titel)}`,
      (vast) => `Hallo,\n\n${vast(bericht)}\n\nHeb je vragen? Stel ze in de Eigen Cloud-app onder Hulp${contact ? `, of mail ${vast(contact)}` : ""}.\n\nGroet,\n${vast(brand.name)}`);
  }
  ctx.track(stuurPost(ctx));
  return { klanten: klanten.length, verstuurd: klanten.length };
}

type AdminHandler = <R extends { Params?: any; Body?: any; Querystring?: any }>(perm: "announcements", fn: (s: StaffRow, req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>) =>
  (req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>;

export function registerIncidenten(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  app.get("/v1/admin/incidenten", admin("announcements", async () => ({
    incidenten: (ctx.db.prepare("SELECT * FROM incidenten ORDER BY status = 'afgerond', ontdekt_at DESC LIMIT 200").all() as IncidentRow[]).map((i) => view(ctx, i)),
  })));
  app.get<{ Params: { id: string } }>("/v1/admin/incidenten/:id", admin("announcements", async (_s, req) => view(ctx, need(ctx, req.params.id))));
  app.post<{ Body: any }>("/v1/admin/incidenten", admin("announcements", async (s, req) => {
    const i = maakIncident(ctx, s, req.body);
    audit(ctx, s, "incident-nieuw", i.id, { titel: i.titel, oefening: !!i.oefening });
    return view(ctx, i);
  }));
  app.post<{ Params: { id: string }; Body: { soort?: string; nodig?: boolean; note?: string; op?: number } }>("/v1/admin/incidenten/:id/melding", admin("announcements", async (s, req) => {
    const i = need(ctx, req.params.id), soort = req.body?.soort as Melding;
    if (i.status !== "open") throw new UserError(409, "Dit incident is al afgerond");
    const m = JSON.parse(i.meldingen) as Meldingen;
    if (!soorten(i, m).includes(soort)) throw new UserError(400, "Deze melding hoort niet bij dit incident");
    if (m[soort]) throw new UserError(409, "Dit is al gedaan");
    const nodig = req.body?.nodig !== false, note = tekst(req.body?.note, 5000);
    if (note.length < 10) throw new UserError(400, !nodig ? "Schrijf op waarom melden niet nodig is" : soort === "klanten" ? "Schrijf het bericht voor je klanten" : soort === "herstel" ? "Schrijf op in welke versie het is opgelost" : "Schrijf op wanneer en hoe je het hebt gemeld");
    const op = req.body?.op === undefined ? undefined : Math.floor(Number(req.body.op));
    if (op !== undefined && !(op >= i.ontdekt_at && op <= Date.now() + 60_000)) throw new UserError(400, "Dat moment klopt niet");
    if (soort === "eindverslag" && nodig && !begin(i, m)) throw new UserError(409, i.software === SOORT.lek ? "Leg eerst vast dat de herstelde versie uit is" : "Doe eerst de aanvulling");
    // Eerst vastleggen, dan pas versturen: twee keer tikken stuurt dan geen twee mails.
    m[soort] = { at: Date.now(), by: s.email, note, nodig, ...(op !== undefined ? { op } : {}) };
    ctx.db.prepare("UPDATE incidenten SET meldingen = ? WHERE id = ?").run(JSON.stringify(m), i.id);
    const verstuurd = soort === "klanten" && nodig && !i.oefening ? lichtKlantenIn(ctx, s, i, note) : null;
    audit(ctx, s, `incident-${soort}`, i.id, { nodig, ...verstuurd });
    return { ...view(ctx, need(ctx, i.id)), verstuurd };
  }));
  app.post<{ Params: { id: string }; Body: { maatregelen?: string } }>("/v1/admin/incidenten/:id/afronden", admin("announcements", async (s, req) => {
    const i = need(ctx, req.params.id);
    if (i.status !== "open") throw new UserError(409, "Dit incident is al afgerond");
    const over = view(ctx, i).meldingen.filter((x) => !x.gedaan);
    if (over.length) throw new UserError(409, `Nog te doen: ${over.map((x) => x.soortLabel).join("; ")}`);
    const maatregelen = tekst(req.body?.maatregelen, 5000);
    if (maatregelen.length < 10) throw new UserError(400, "Schrijf op wat je hebt gedaan om het op te lossen");
    ctx.db.prepare("UPDATE incidenten SET status = 'afgerond', maatregelen = ?, closed_at = ? WHERE id = ?").run(maatregelen, Date.now(), i.id);
    audit(ctx, s, "incident-afgerond", i.id);
    return view(ctx, need(ctx, i.id));
  }));
}
