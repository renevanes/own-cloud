/**
 * Instellingen met lagen: de Dienst (de aanbieder), de cloud (de eigenaar), een groep en jijzelf. Elke laag boven jou kan iets
 * vrij laten, vooraf invullen (je mag het wijzigen) of verplicht maken. Zo kan een bedrijf een tweede inlogstap eisen en een
 * gezin delen naar buiten uitzetten, met één manier om te vragen wat er voor iemand geldt.
 *
 *   registreerInstelling({ id: "delen-buiten", naam: "Delen met een link", uitleg: "…", soort: "aan", standaard: true, strengst: (a, b) => a && b });
 *   geldt("delen-buiten", userId).waarde
 *
 * Verplicht: de hoogste laag wint. Anders telt je eigen keuze, dan de dichtstbijzijnde laag die iets invulde, dan de standaard.
 * Zit je in meer groepen die iets anders verplichten, dan kiest `strengst`.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { db, getSetting, setSetting } from "../db.js";
import { groepenVan } from "../groepen/index.js";

export type Waarde = boolean | number | string;
export type Laag = "dienst" | "cloud" | "groep" | "persoon" | "standaard";
export type Stand = "vrij" | "voor" | "verplicht";
export interface Instelling {
  id: string; naam: string; uitleg: string; standaard: Waarde;
  soort: "aan" | "getal" | "keuze";
  /** Bij "keuze" en "getal": waaruit je kiest, met hoe het heet. */
  keuzes?: readonly (readonly [Waarde, string])[];
  /** Welke van twee strenger is, voor als groepen iets anders verplichten. */
  strengst?: (a: any, b: any) => Waarde;
  /** Iemand kan dit niet zelf kiezen; alleen de lagen erboven. */
  alleenBeheer?: boolean;
  /** Kiezen gaat op een ander scherm (Uitbreidingen); dan staat hij niet nog eens in de lijst van iemand zelf. */
  elders?: boolean;
}
export interface Regel { stand: "voor" | "verplicht"; waarde: Waarde }
export interface Geldt { waarde: Waarde; stand: Stand; laag: Laag }

const instellingen = new Map<string, Instelling>();
export function registreerInstelling(i: Instelling) {
  if (!/^[a-z][a-z-]{1,39}$/.test(i.id) || instellingen.has(i.id)) throw new Error(`Instelling ${i.id} kan niet of bestaat al`);
  if (!past(i, i.standaard)) throw new Error(`De standaard van ${i.id} past niet`);
  instellingen.set(i.id, i);
}
export const alleInstellingen = () => [...instellingen.values()];

function past(i: Instelling, w: unknown): w is Waarde {
  if (i.keuzes) return i.keuzes.some(([k]) => k === w);
  return i.soort === "aan" ? typeof w === "boolean" : typeof w === "number" && Number.isFinite(w);
}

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

/** Wat er voor deze persoon geldt, en welke laag dat bepaalt. */
export function geldt(id: string, userId: number): Geldt {
  const i = instellingen.get(id);
  if (!i) throw new Error(`Instelling ${id} is niet aangemeld`);
  const dienst = regel("dienst", i), cloud = regel("cloud", i), groepen = groepenVan(userId).flatMap((g) => regel(`groep:${g.id}`, i) ?? []);
  const samen = (l: Regel[]) => l.map((r) => r.waarde).reduce((a, b) => (i.strengst ? i.strengst(a, b) : a));
  const eis = groepen.filter((r) => r.stand === "verplicht");
  if (dienst?.stand === "verplicht") return { waarde: dienst.waarde, stand: "verplicht", laag: "dienst" };
  if (cloud?.stand === "verplicht") return { waarde: cloud.waarde, stand: "verplicht", laag: "cloud" };
  if (eis.length) return { waarde: samen(eis), stand: "verplicht", laag: "groep" };
  const mijn = i.alleenBeheer ? undefined : lees<Waarde>(`mij:${userId}`)[id], stand: Stand = groepen.length || cloud || dienst ? "voor" : "vrij";
  if (mijn !== undefined && past(i, mijn)) return { waarde: mijn, stand, laag: "persoon" };
  if (groepen.length) return { waarde: samen(groepen), stand, laag: "groep" };
  if (cloud) return { waarde: cloud.waarde, stand, laag: "cloud" };
  if (dienst) return { waarde: dienst.waarde, stand, laag: "dienst" };
  return { waarde: i.standaard, stand, laag: "standaard" };
}

const toon = (i: Instelling) => ({ id: i.id, naam: i.naam, uitleg: i.uitleg, soort: i.soort, keuzes: i.keuzes ?? null, standaard: i.standaard, alleenBeheer: !!i.alleenBeheer });
const waarde = {}; // wat kan, hangt van de instelling af: past()
export function beleidRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const mij = (id: number) => alleInstellingen().filter((i) => !i.alleenBeheer && !i.elders).map((i) => ({ ...toon(i), ...geldt(i.id, id) }));

  app.get("/api/beleid/mij", async (req) => ({ instellingen: mij(uid(req)) }));
  /** null = weer zoals het voor je ingevuld is. */
  app.put<{ Body: { id: string; waarde: Waarde | null } }>("/api/beleid/mij", { schema: { body: object({ id: string(40), waarde }, ["id", "waarde"]) } }, async (req, reply) => {
    const me = uid(req), i = instellingen.get(req.body.id);
    if (!i || i.alleenBeheer || (req.body.waarde !== null && !past(i, req.body.waarde))) return reply.code(400).send({ error: "Deze instelling bestaat niet of kan dit niet zijn" });
    if (geldt(i.id, me).stand === "verplicht") return reply.code(403).send({ error: "Dit is voor je vastgezet. Vraag het aan wie je cloud beheert." });
    zetEigen(me, i.id, req.body.waarde);
    return { instellingen: mij(me) };
  });

  const cloud = () => { const [van, dienst] = [beleidVan("cloud"), beleidVan("dienst")]; return { instellingen: alleInstellingen().sort((a, b) => Number(!!a.elders) - Number(!!b.elders)).map((i) => ({ ...toon(i), cloud: van[i.id] ?? null, dienst: dienst[i.id] ?? null })) }; };
  app.get("/api/beleid", { preHandler: requireOwner }, async () => cloud());
  app.put<{ Body: { id: string; stand: Stand; waarde?: Waarde } }>("/api/beleid", {
    preHandler: requireOwner, schema: { body: object({ id: string(40), stand: { type: "string", enum: ["vrij", "voor", "verplicht"] }, waarde }, ["id", "stand"]) },
  }, async (req, reply) => {
    const { id, stand, waarde: w } = req.body;
    if (stand !== "vrij" && w === undefined) return reply.code(400).send({ error: "Kies ook wat het moet zijn" });
    if (beleidVan("dienst")[id]?.stand === "verplicht") return reply.code(403).send({ error: "Dit heeft je aanbieder vastgezet" });
    db.transaction(() => zetBeleid("cloud", { [id]: stand === "vrij" ? null : { stand, waarde: w! } }))();
    return cloud();
  });
}
