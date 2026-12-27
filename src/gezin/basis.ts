/**
 * Gezin: boodschappen, weekmenu, klusjes, zakgeld en het prikbord van een groep van soort "gezin" (src/groepen). Alles is van de
 * groep: user_id in de tabellen van src/gezin is het nummer van de groep. Wie lid is, doet mee; een beheerder van de groep is hier
 * een ouder, en alleen die gaat over geld en over wat goedgekeurd moet worden.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { groepenVan, ledenVan } from "../groepen/index.js";
import { registreerSoort } from "../meldingen/index.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";

export const GEZIN_FEATURE = "gezin-v1";
export const fout = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
export const gezinDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(GEZIN_FEATURE) ? "Je servers worden nog bijgewerkt. Gezin kan daarna." : null);

registreerOnderdeel({ id: "thuis", naam: "Gezin", icoon: "huis", uitleg: "Samen boodschappen, een weekmenu, klusjes, zakgeld en een prikbord.", voor: ["gezin"],
  kan: ["Samen boodschappen en een weekmenu", "Klusjes en zakgeld bijhouden", "Briefjes op het prikbord"],
  gegevens: "Alles blijft in je eigen cloud.",
});
registreerVertrek({
  id: "gezin", naam: "Gezin", eigen: true, tabellen: ["boodschappen", "boodschap_eerder", "recepten", "weekmenu", "klusjes", "klus_gedaan", "zakgeld", "zakgeld_vast", "prikbord", "gezin_gegevens"],
  // Is het een persoon die weggaat, dan verdwijnt alleen wat over die persoon gaat. Zijn beurt bij klusjes vervalt vanzelf.
  wissen: (wie) => { for (const t of ["klus_gedaan", "zakgeld", "zakgeld_vast"]) db.prepare(`DELETE FROM ${t} WHERE wie=?`).run(wie); db.prepare("DELETE FROM settings WHERE key=?").run(`gezin:${wie}`); },
});
registreerSoort({ id: "gezin.prikbord", onderdeel: "gezin", naam: "Nieuw op het prikbord", uitleg: "Iemand in je gezin hing een briefje op.", direct: true });
registreerSoort({ id: "gezin.klus", onderdeel: "gezin", naam: "Klusje klaar", uitleg: "Een klusje met een beloning is klaar en wacht op je goedkeuring.", direct: true });
registreerSoort({ id: "gezin.zakgeld", onderdeel: "gezin", naam: "Zakgeld erbij", uitleg: "Je kreeg zakgeld of een beloning.", direct: true });

export interface Lid { id: number; naam: string; ouder: boolean }
export interface Thuis { id: number; naam: string; ik: number; ouder: boolean; leden: Lid[] }
export const gezinnenVan = (wie: number) => groepenVan(wie).filter((g) => g.soort === "gezin");
export const ledenLijst = (groep: number): Lid[] => ledenVan(groep).flatMap((l) => { const u = getUser(l.id); return u && u.status === "active" ? [{ id: l.id, naam: u.name, ouder: l.beheer }] : []; });
/** Het gezin van wie het vraagt; met ?gezin= kiest iemand die in twee gezinnen zit. */
export function thuisVan(req: FastifyRequest): Thuis | null {
  const ik = uid(req), mijn = gezinnenVan(ik), wil = Number((req.query as { gezin?: string } | undefined)?.gezin), g = wil ? mijn.find((x) => x.id === wil) : mijn[0];
  if (!g) return null;
  const leden = ledenLijst(g.id);
  return { id: g.id, naam: g.naam, ik, ouder: !!leden.find((l) => l.id === ik)?.ouder, leden };
}
export function thuis(req: FastifyRequest): Thuis {
  const t = thuisVan(req);
  if (!t) throw fout(404, "Je zit nog niet in een gezin");
  return t;
}
export function ouder(req: FastifyRequest): Thuis {
  const t = thuis(req);
  if (!t.ouder) throw fout(403, "Dit kan alleen een ouder");
  return t;
}
export function gezinSetup(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel("thuis"));
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : gezinDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
}

/** Keuzes van het hele gezin, zoals de volgorde van de winkel. */
export interface GezinKeuzes { gangen?: string[]; personen?: number }
export const keuzesVan = (groep: number): GezinKeuzes => { try { return JSON.parse(getSetting(`gezin:${groep}`) ?? "{}"); } catch { return {}; } };
export const zetKeuzes = (groep: number, k: GezinKeuzes) => setSetting(`gezin:${groep}`, JSON.stringify({ ...keuzesVan(groep), ...k }));

// ───────── Dagen: overal een kalenderdag als JJJJ-MM-DD ─────────

export const DAG_PATROON = { type: "string", pattern: "^20\\d\\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$" };
export const dagVan = (ms = Date.now()) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
export const plus = (dag: string, n: number) => new Date(Date.parse(`${dag}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** 0 is maandag. */
export const weekdag = (dag: string) => (new Date(`${dag}T00:00:00Z`).getUTCDay() + 6) % 7;
export const maandag = (dag: string) => plus(dag, -weekdag(dag));
export const netjes = (s: string, max: number) => s.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, max);
export const id = { type: "string", pattern: "^[0-9a-f-]{36}$" };
