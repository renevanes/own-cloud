/** Een functie in het bestuur overdragen (/api/vereniging/overdracht). Wat er gebeurt staat in overdracht.ts. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { ledenVan } from "../groepen/index.js";
import { welkom } from "../groepen/routes.js";
import { eis, fout, regelt, uitgebreid, vereniging } from "./basis.js";
import { functie, functies, mijnFuncties } from "./bestuur.js";
import { begin, eisOverdracht, feiten, gaatNietDoor, HAND, magTip, om, punten, rol, rondAf, schrijfTip, tip, vinkAf, wisselDicht, type Begin } from "./overdracht.js";

const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, ja = { type: "boolean" }, params = { type: "object", properties: { id: integer(1) }, required: ["id"] };
type Id = { Params: { id: number } };

export async function wisselRoutes(app: FastifyInstance) {
  const open = () => { const why = wisselDicht(); if (why) throw fout(503, why); }, eis_ = (req: FastifyRequest) => { open(); const ik = uid(req); return { ik, o: eisOverdracht(ik, (req.params as { id: number }).id) }; };
  app.post<{ Body: Begin & { v: number } }>("/api/vereniging/overdracht", { schema: { body: object({ v: integer(1), functie: integer(1), naar: integer(1), van: integer(1), dag, tot: { ...dag, nullable: true }, meteen: ja, bewaar: ja }, ["v", "functie", "naar", "van"]) } }, async (req) => {
    open(); const ik = uid(req), { v, ...w } = req.body, er = eis(ik, v), had = ledenVan(er.id).map((l) => l.id), id = begin(ik, er, w); welkom(er.id, had, ik); return { id };
  });
  app.get<Id>("/api/vereniging/overdracht/:id", { schema: { params } }, async (req) => {
    const { ik, o } = eis_(req), v = vereniging(o.groep_id)!, { van, naar, f } = om(o), r = rol(ik, o), regel = regelt(ik, v.id), [p, stand] = await Promise.all([o.stand === "bezig" ? punten(ik, o) : [], feiten(ik, v)]);
    return { id: o.id, v: v.id, rol: r, functie: { id: f.id, naam: f.naam, mag: f.mag }, van: { naam: van.naam, van: van.van, einde: van.einde }, naar: { naam: naar.naam, van: naar.van, einde: naar.einde }, dag: o.dag, stand: o.stand, klaar: o.klaar,
      punten: p, feiten: stand, afronden: o.stand === "bezig" && !naar.einde && (regel || r === "oud" || !!van.einde), terug: o.stand === "bezig" && regel && (!van.einde || !!naar.einde) };
  });
  app.patch<Id & { Body: { punt: (typeof HAND)[number]; stand: "gedaan" | "nvt" | "open" } }>("/api/vereniging/overdracht/:id", { schema: { params, body: object({ punt: { enum: [...HAND] }, stand: { enum: ["gedaan", "nvt", "open"] } }, ["punt", "stand"]) } }, async (req) => {
    const { ik, o } = eis_(req), b = req.body; vinkAf(ik, o, b.punt, b.stand === "open" ? null : b.stand); return { ok: true };
  });
  app.post<Id & { Body: { bewaar?: boolean } }>("/api/vereniging/overdracht/:id/klaar", { schema: { params, body: object({ bewaar: ja }) } }, async (req) => { const { ik, o } = eis_(req); rondAf(ik, o, req.body.bewaar !== false); return { ok: true }; });
  app.post<Id>("/api/vereniging/overdracht/:id/terug", { schema: { params } }, async (req) => { const { ik, o } = eis_(req); gaatNietDoor(ik, o); return { ok: true }; });

  // ───────── Zo doe je het ─────────
  /** Van een functie: wat wie hem had opschreef, en wat je ermee mag (het scherm maakt daar de stappen bij). Zonder `functie` je eigen eerste. */
  app.get<{ Querystring: { v: number; functie?: number } }>("/api/vereniging/zo", { schema: { querystring: object({ v: integer(1), functie: integer(1) }, ["v"]) } }, async (req) => {
    open(); const ik = uid(req), er = eis(ik, req.query.v), kan = functies(er.id).filter((f) => magTip(ik, f)), eigen = mijnFuncties(ik, er.id), f = req.query.functie ? kan.find((x) => x.id === req.query.functie) : (eigen[0] ?? kan[0]); if (!f) throw fout(404, "Deze functie is er niet meer");
    return { functie: { id: f.id, naam: f.naam, mag: [...uitgebreid(f.mag)] }, eigen: eigen.some((x) => x.id === f.id), tip: tip(f.id) ?? null, lijst: kan.map((x) => ({ id: x.id, naam: x.naam })) };
  });
  app.put<{ Body: { v: number; functie: number; tekst: string } }>("/api/vereniging/zo", { schema: { body: object({ v: integer(1), functie: integer(1), tekst: string(20_000) }, ["v", "functie", "tekst"]) } }, async (req) => {
    open(); const ik = uid(req), er = eis(ik, req.body.v), f = functie(req.body.functie); if (!f || f.weg || f.groep_id !== er.id) throw fout(404, "Deze functie is er niet meer"); schrijfTip(ik, f, req.body.tekst); return { ok: true };
  });
}
