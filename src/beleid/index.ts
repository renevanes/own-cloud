/**
 * Instellingen met lagen: de Dienst (de aanbieder), de cloud (de eigenaar), een groep en jijzelf. Elke laag boven jou kan iets
 * vrij laten, vooraf invullen (je mag het wijzigen) of verplicht maken. Zo kan een bedrijf een tweede inlogstap eisen en een
 * gezin delen naar buiten uitzetten, met één manier om te vragen wat er voor iemand geldt. Een tweede inlogstap is altijd verplicht.
 *
 *   registreerInstelling({ id: "delen-buiten", naam: "Delen met een link", uitleg: "…", soort: "aan", standaard: true, strengst: (a, b) => a && b });
 *   geldt("delen-buiten", userId).waarde
 *
 * Verplicht: de hoogste laag wint. Wat de eigenaar voor iemand apart vastlegde (src/rechten) is preciezer dan een regel van de cloud: "mag niet" staat
 * vast, "mag" haalt een verbod van de cloud weg. Alleen je aanbieder gaat daarboven. Anders telt je eigen keuze, dan de dichtstbijzijnde laag die iets invulde, dan de standaard.
 * Zit je in meer groepen die iets anders verplichten, dan kiest `strengst`.
 */
import { alleInstellingen, instellingen, past, type Instelling, type Waarde } from "./lijst.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { db, getSetting, setSetting } from "../db.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { beheertGroep, groep, groepBeslist, groepenVan } from "../groepen/index.js";
import { eenmaal } from "../momentopname.js";
import { rechtVoor } from "../rechten/stand.js";

export { alleInstellingen, registreerInstelling, type Instelling, type Waarde } from "./lijst.js";
/** "recht" = de eigenaar legde het voor deze persoon vast: apart, met een rol of via een groep (src/rechten). */
export type Laag = "dienst" | "recht" | "cloud" | "groep" | "persoon" | "standaard";
export type Stand = "vrij" | "voor" | "verplicht";
export interface Regel { stand: "voor" | "verplicht"; waarde: Waarde }
export interface Geldt { waarde: Waarde; stand: Stand; laag: Laag }

/** "dienst", "cloud" of "groep:<nummer>"; bij een persoon staat er alleen de waarde. */
const sleutel = (waar: string) => `beleid:${waar}`;
const lees = <T>(waar: string): Record<string, T> => { try { return JSON.parse(getSetting(sleutel(waar)) || "{}"); } catch { return {}; } };
function regel(waar: string, i: Instelling): Regel | undefined {
  const r = lees<Regel>(waar)[i.id];
  return r && past(i, r.waarde) && (r.stand === "voor" || r.stand === "verplicht") ? r : undefined;
}
export type Waar = "dienst" | "cloud" | `groep:${number}`;
/** Wat een laag vastlegde, ook voor een scherm. */
export const beleidVan = (waar: Waar): Record<string, Regel> => Object.fromEntries(alleInstellingen().flatMap((i) => { const r = regel(waar, i); return r ? [[i.id, r]] : []; }));
/** null = deze laag laat het vrij. Een instelling die hier niet bestaat of niet past geeft een fout. */
export function zetBeleid(waar: Waar, nieuw: Record<string, Regel | null>) {
  const alles = lees<Regel>(waar);
  for (const [id, r] of Object.entries(nieuw)) {
    const i = instellingen.get(id);
    if (!i || (r && !past(i, r.waarde))) throw Object.assign(new Error("Deze instelling bestaat niet of kan dit niet zijn"), { statusCode: 400 });
    if (r) alles[id] = { stand: r.stand, waarde: r.waarde }; else delete alles[id];
  }
  setSetting(sleutel(waar), JSON.stringify(alles));
}

/** De eigen keuze van iemand; null = weer zoals het ingevuld is. Kijk zelf eerst of het niet verplicht is. */
export function zetEigen(userId: number, id: string, waarde: Waarde | null) {
  const alles = lees<Waarde>(`mij:${userId}`);
  if (waarde === null) delete alles[id]; else alles[id] = waarde;
  setSetting(sleutel(`mij:${userId}`), JSON.stringify(alles));
}

/** Wat er voor deze persoon geldt, en welke laag dat bepaalt. Voor wat van een groep zelf is, gelden de regels van die groep. */
export function geldt(id: string, userId: number): Geldt {
  const i = instellingen.get(id);
  if (!i) throw new Error(`Instelling ${id} is niet aangemeld`);
  const dienst = regel("dienst", i), cloud = regel("cloud", i), groepen = eenmaal(`groepen:${userId}`, () => (groep(userId) ? [{ id: userId }] : groepenVan(userId)).filter((g) => groepBeslist(g.id))).flatMap((g) => regel(`groep:${g.id}`, i) ?? []);
  const samen = (l: Regel[]) => l.map((r) => r.waarde).reduce((a, b) => (i.strengst ? i.strengst(a, b) : a));
  const eis = groepen.filter((r) => r.stand === "verplicht"), recht = i.recht ? rechtVoor(userId, id) : undefined;
  if (dienst?.stand === "verplicht") return { waarde: dienst.waarde, stand: "verplicht", laag: "dienst" };
  if (recht) {
    if (!recht.mag) return { waarde: false, stand: "verplicht", laag: "recht" };
    // Een beheerder van een groep mag strenger zijn dan wat de eigenaar aan de groep gaf, niet dan wat hij aan deze persoon gaf.
    if (eis.length && (recht.door === "groep" || groep(userId)) && samen(eis) === false) return { waarde: false, stand: "verplicht", laag: "groep" };
    const zelf = i.alleenBeheer ? undefined : lees<Waarde>(`mij:${userId}`)[id];
    return i.alleenBeheer ? { waarde: true, stand: "verplicht", laag: "recht" } : { waarde: zelf ?? true, stand: "voor", laag: zelf === undefined ? "recht" : "persoon" };
  }
  if (cloud?.stand === "verplicht") return { waarde: cloud.waarde, stand: "verplicht", laag: "cloud" };
  if (eis.length) return { waarde: samen(eis), stand: "verplicht", laag: "groep" };
  const mijn = i.alleenBeheer ? undefined : lees<Waarde>(`mij:${userId}`)[id], stand: Stand = groepen.length || cloud || dienst ? "voor" : "vrij";
  if (mijn !== undefined && past(i, mijn)) return { waarde: mijn, stand, laag: "persoon" };
  if (groepen.length) return { waarde: samen(groepen), stand, laag: "groep" };
  if (cloud) return { waarde: cloud.waarde, stand, laag: "cloud" };
  if (dienst) return { waarde: dienst.waarde, stand, laag: "dienst" };
  return { waarde: i.standaard, stand, laag: "standaard" };
}

/** Voor een instelling met `alleenCloud`: wat er in deze cloud geldt. */
export function cloudGeldt(id: string): Waarde {
  const i = instellingen.get(id);
  if (!i) throw new Error(`Instelling ${id} is niet aangemeld`);
  const dienst = regel("dienst", i), cloud = regel("cloud", i);
  return (dienst?.stand === "verplicht" ? dienst : cloud ?? dienst)?.waarde ?? i.standaard;
}

/** Staat deze instelling op iemands eigen scherm: hij mag kiezen, of een laag erboven regelt het voor hem. */
const geldtVoor = (i: Instelling, userId: number) => !i.elders && !i.alleenCloud && (!i.alleenBeheer || geldt(i.id, userId).stand !== "vrij");
export const heeftRegels = (userId: number) => alleInstellingen().some((i) => geldtVoor(i, userId));

/** De teksten komen uit de code, dus ze kunnen helemaal in de taal van de lezer. */
const toon = (i: Instelling, t: (s: string) => string) => ({ id: i.id, naam: t(i.naam), icoon: i.icoon ?? null, uitleg: t(i.uitleg), soort: i.soort, keuzes: i.keuzes?.map(([k, n]) => [k, t(n)]) ?? null, standaard: i.standaard, alleenBeheer: !!i.alleenBeheer, elders: !!i.elders, alleenCloud: !!i.alleenCloud, vak: i.vak ?? null, pakket: i.pakket ? t(i.pakket) : null });
const inTaal = (req: FastifyRequest) => { const taal = taalVan(req); return (s: string) => vertaalBericht(taal, s, { los: true }); };
const waarde = {}; // wat kan, hangt van de instelling af: past()
export function beleidRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Wat je zelf mag kiezen, en wat een laag boven je voor je regelt. */
  const mij = (req: FastifyRequest, id = uid(req), t = inTaal(req)) => alleInstellingen().filter((i) => geldtVoor(i, id)).map((i) => ({ ...toon(i, t), ...geldt(i.id, id) }));

  app.get("/api/beleid/mij", async (req) => ({ instellingen: mij(req) }));
  /** null = weer zoals het voor je ingevuld is. */
  app.put<{ Body: { id: string; waarde: Waarde | null } }>("/api/beleid/mij", { schema: { body: object({ id: string(40), waarde }, ["id", "waarde"]) } }, async (req, reply) => {
    const me = uid(req), i = instellingen.get(req.body.id);
    if (!i || i.alleenBeheer || i.alleenCloud || (req.body.waarde !== null && !past(i, req.body.waarde))) return reply.code(400).send({ error: "Deze instelling bestaat niet of kan dit niet zijn" });
    if (geldt(i.id, me).stand === "verplicht") return reply.code(403).send({ error: "Dit is voor je vastgezet. Vraag het aan de eigenaar." });
    zetEigen(me, i.id, req.body.waarde);
    return { instellingen: mij(req) };
  });

  const cloud = (req: FastifyRequest, t = inTaal(req)) => { const [van, dienst] = [beleidVan("cloud"), beleidVan("dienst")]; return { instellingen: alleInstellingen().sort((a, b) => Number(!!a.elders) - Number(!!b.elders)).map((i) => ({ ...toon(i, t), cloud: van[i.id] ?? null, dienst: dienst[i.id] ?? null })) }; };
  app.get("/api/beleid", { preHandler: requireOwner }, async (req) => cloud(req));
  app.put<{ Body: { id: string; stand: Stand; waarde?: Waarde } }>("/api/beleid", {
    preHandler: requireOwner, schema: { body: object({ id: string(40), stand: { type: "string", enum: ["vrij", "voor", "verplicht"] }, waarde }, ["id", "stand"]) },
  }, async (req, reply) => {
    const { id, stand, waarde: w } = req.body;
    if (stand !== "vrij" && w === undefined) return reply.code(400).send({ error: "Kies ook wat het moet zijn" });
    if (beleidVan("dienst")[id]?.stand === "verplicht") return reply.code(403).send({ error: "Dit heeft je aanbieder vastgezet" });
    if (id === "tweede-stap" && (stand === "vrij" || w !== true)) return reply.code(403).send({ error: "De tweede inlogstap is voor iedereen verplicht." });
    db.transaction(() => zetBeleid("cloud", { [id]: stand === "vrij" ? null : { stand, waarde: w! } }))();
    return cloud(req);
  });

  /** Regels voor wie in een groep zit, door een beheerder van die groep. */
  const vanGroep = (req: FastifyRequest) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || !groep(id)) throw Object.assign(new Error("Deze groep bestaat niet meer"), { statusCode: 404 });
    if (!beheertGroep(id, uid(req))) throw Object.assign(new Error("Alleen een beheerder van de groep kan dit"), { statusCode: 403 });
    if (!groepBeslist(id)) throw Object.assign(new Error("In deze groep beslist de beheerder niet over de leden. De eigenaar van de cloud zet dat aan bij Groep wijzigen."), { statusCode: 403 });
    return id;
  };
  const groepStand = (req: FastifyRequest, id: number) => { const van = beleidVan(`groep:${id}`); return { instellingen: cloud(req).instellingen.filter((i) => !i.alleenCloud).map((i) => ({ ...i, groep: van[i.id] ?? null })) }; };
  app.get("/api/groepen/:id/beleid", async (req) => groepStand(req, vanGroep(req)));
  app.put<{ Params: { id: string }; Body: { id: string; stand: Stand; waarde?: Waarde } }>("/api/groepen/:id/beleid", {
    schema: { body: object({ id: string(40), stand: { type: "string", enum: ["vrij", "voor", "verplicht"] }, waarde }, ["id", "stand"]) },
  }, async (req, reply) => {
    const groepId = vanGroep(req), { id, stand, waarde: w } = req.body;
    if (instellingen.get(id)?.alleenCloud) return reply.code(400).send({ error: "Dit geldt voor de hele cloud en niet per groep" });
    if (stand !== "vrij" && w === undefined) return reply.code(400).send({ error: "Kies ook wat het moet zijn" });
    if (beleidVan("dienst")[id]?.stand === "verplicht" || beleidVan("cloud")[id]?.stand === "verplicht") return reply.code(403).send({ error: "Dit staat al vast voor de hele cloud" });
    if (id === "tweede-stap" && (stand === "vrij" || w !== true)) return reply.code(403).send({ error: "De tweede inlogstap is voor iedereen verplicht." });
    db.transaction(() => zetBeleid(`groep:${groepId}`, { [id]: stand === "vrij" ? null : { stand, waarde: w! } }))();
    return groepStand(req, groepId);
  });
}
