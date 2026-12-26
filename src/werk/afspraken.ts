/**
 * Vaste afspraken met een klant: een vast bedrag per maand, of een strippenkaart met uren die je vooraf verkoopt.
 *
 * Uren die eronder vallen, staan in uren_dekking en komen niet meer los op een factuur. Wat meetelt rekenen we na elke wijziging opnieuw
 * uit, op volgorde van dag. Een regel telt altijd in zijn geheel: paste hij er half op, dan gaat de kaart iets over nul heen.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { bedrijfVan, klantKeuzes, maakConcept, makerBij } from "../facturen/index.js";
import { herhaal } from "../facturen/herhalen.js";
import { HEEL, type Regel } from "../facturen/rekenen.js";
import { parseDay } from "../taken/store.js";
import { fail, werkSetup } from "./basis.js";
import { klantVan, projectVan } from "./klanten.js";

export const AFSPRAKEN_FEATURE = "offertes-v1";
export interface Afspraak { id: string; user_id: number; klant_id: string; project_id: string | null; soort: "maand" | "kaart"; naam: string; minuten: number | null; bedrag: number; begin: string; eind: string | null; gemaakt: number }
const vanKlant = (me: number, klant: string) => db.prepare("SELECT * FROM klant_afspraken WHERE user_id = ? AND klant_id = ? ORDER BY project_id IS NULL, begin, gemaakt").all(me, klant) as Afspraak[];
/** De bak waarin een uur telt: een kaart heeft er één, een maandbedrag elke maand een nieuwe. */
const bak = (a: Afspraak, dag: string) => (a.soort === "kaart" ? a.id : `${a.id}:${dag.slice(0, 7)}`);

/** Opnieuw bepalen welke uren van deze klant inbegrepen zijn. Uren die al op een factuur staan, blijven waar ze zijn. */
export function dek(me: number, klant: string) {
  const afspraken = vanKlant(me, klant); db.prepare("DELETE FROM uren_dekking WHERE user_id = ? AND klant_id = ?").run(me, klant); if (!afspraken.length) return;
  const op = new Map<string, number>(), zet = db.prepare("INSERT INTO uren_dekking (uren_id,user_id,klant_id,afspraak_id) VALUES (?,?,?,?)");
  for (const u of db.prepare("SELECT id, dag, minuten, project_id FROM uren WHERE user_id = ? AND klant_id = ? AND declarabel = 1 AND gefactureerd IS NULL ORDER BY dag, gemaakt, id").all(me, klant) as { id: string; dag: string; minuten: number; project_id: string | null }[]) {
    const a = afspraken.find((x) => u.dag >= x.begin && (!x.eind || u.dag <= x.eind) && (!x.project_id || x.project_id === u.project_id) && (x.minuten === null || (op.get(bak(x, u.dag)) ?? 0) < x.minuten));
    if (a) { op.set(bak(a, u.dag), (op.get(bak(a, u.dag)) ?? 0) + u.minuten); zet.run(u.id, me, klant, a.id); }
  }
}
export function afsprakenVan(me: number, klant: string, dag: string) {
  return vanKlant(me, klant).map((a) => {
    const gebruikt = db.prepare(`SELECT COALESCE(SUM(u.minuten),0) FROM uren_dekking d JOIN uren u ON u.id = d.uren_id WHERE d.afspraak_id = ?${a.soort === "maand" ? " AND u.dag LIKE ?" : ""}`).pluck().get(...[a.id, ...(a.soort === "maand" ? [`${dag.slice(0, 7)}-%`] : [])]) as number;
    return { id: a.id, project: a.project_id, soort: a.soort, naam: a.naam, minuten: a.minuten, bedrag: a.bedrag, begin: a.begin, eind: a.eind, gebruikt };
  });
}

const dagSchema = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, uuid = { type: "string", pattern: "^[0-9a-f-]{36}$" }, minuten = { type: ["integer", "null"], minimum: 1, maximum: 600_000 };
type Id = { Params: { id: string } };
type Invoer = { project?: string | null; soort: Afspraak["soort"]; naam: string; minuten?: number | null; bedrag: number; begin: string; factuur?: boolean };
export function afsprakenRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => { if (!["GET", "HEAD"].includes(req.method) && (runtime.featuresBlocked() || runtime.featureMissing(AFSPRAKEN_FEATURE))) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." }); });
  const mijn = (me: number, id: string) => { const a = db.prepare("SELECT * FROM klant_afspraken WHERE id = ? AND user_id = ?").get(id, me) as Afspraak | undefined; if (!a) throw fail(404, "Deze afspraak bestaat niet meer"); return a; };
  app.get<Id & { Querystring: { dag?: string } }>("/api/klanten/:id/afspraken", { schema: { querystring: object({ dag: dagSchema }) } }, async (req) => { const me = uid(req); return { items: afsprakenVan(me, klantVan(me, req.params.id).id, req.query.dag ?? new Date().toISOString().slice(0, 10)) }; });
  /** Met `factuur`: de kaart meteen op een conceptfactuur, of het maandbedrag elke maand vanzelf klaarzetten. */
  app.post<Id & { Body: Invoer }>("/api/klanten/:id/afspraken", { schema: { body: object({ project: { ...uuid, type: ["string", "null"] }, soort: { enum: ["maand", "kaart"] }, naam: string(200), minuten, bedrag: integer(0, 1e9), begin: dagSchema, factuur: { type: "boolean" } }, ["soort", "naam", "bedrag", "begin"]) } }, async (req) => {
    const me = uid(req), k = klantVan(me, req.params.id), b = req.body, naam = b.naam.trim(), id = crypto.randomUUID(); parseDay(b.begin); if (!naam) throw fail(400, "Geef de afspraak een naam");
    if (b.soort === "kaart" && !b.minuten) throw fail(400, "Vul in hoeveel uur er op de kaart staat"); if (b.project && projectVan(me, b.project).klant_id !== k.id) throw fail(400, "Dit project hoort bij een andere klant");
    return db.transaction(() => {
      db.prepare("INSERT INTO klant_afspraken (id,user_id,klant_id,project_id,soort,naam,minuten,bedrag,begin,gemaakt) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id, me, k.id, b.project ?? null, b.soort, naam, b.minuten ?? null, b.bedrag, b.begin, Date.now()); dek(me, k.id);
      if (!b.factuur || !b.bedrag) return { id, factuur: null, herhaal: null };
      const x = klantKeuzes(k), regel: Regel = { tekst: b.soort === "maand" ? `${naam} {${x.taal === "en" ? "month" : "maand"}}` : naam, aantal: HEEL, eenheid: b.soort === "maand" ? "maand" : "stuk", prijs: b.bedrag, btw: x.btwSoort ?? bedrijfVan(me, makerBij(me, k.id)).standaardBtw };
      return b.soort === "kaart" ? { id, factuur: maakConcept(me, k.id, { regels: [regel] }), herhaal: null } : { id, factuur: null, herhaal: herhaal(me, { klant: k.id, regels: [regel], elke: "maand", volgende: b.begin, uren: true }) };
    })();
  });
  app.patch<Id & { Body: { naam?: string; minuten?: number | null; eind?: string | null } }>("/api/afspraken/:id", { schema: { body: object({ naam: string(200), minuten, eind: { ...dagSchema, type: ["string", "null"] } }) } }, async (req) => {
    const me = uid(req), a = mijn(me, req.params.id), b = req.body; if (b.eind) parseDay(b.eind); if (a.soort === "kaart" && b.minuten === null) throw fail(400, "Vul in hoeveel uur er op de kaart staat");
    db.transaction(() => { db.prepare("UPDATE klant_afspraken SET naam=?, minuten=?, eind=? WHERE id=?").run(b.naam?.trim() || a.naam, b.minuten === undefined ? a.minuten : b.minuten, b.eind === undefined ? a.eind : b.eind, a.id); dek(me, a.klant_id); })(); return { ok: true };
  });
  app.delete<Id>("/api/afspraken/:id", async (req) => { const me = uid(req), a = mijn(me, req.params.id); db.transaction(() => { db.prepare("DELETE FROM klant_afspraken WHERE id = ?").run(a.id); dek(me, a.klant_id); })(); return { ok: true }; });
}
