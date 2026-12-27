/** Wat de assistent voor je klaarzet: het ochtendoverzicht, mail die op je antwoord wacht en een voorstel voor een antwoord. Hij verstuurt zelf niets. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { openOmgeving } from "../omgevingen/index.js";
import { taalVan } from "../taal/index.js";
import { checkZone } from "../taken/store.js";
import type { Soort } from "./gegevens.js";
import { TOON, WAT } from "./klaartekst.js";
import { feiten, ochtend } from "./ochtend.js";
import { voorstel, type Wens } from "./voorstel.js";
import { hoeftNiet } from "./wachtend.js";
import { fail } from "./motor.js";

export type Klaar = { soort: "ochtend"; zonder?: number[] } | ({ soort: "antwoord" } & Wens);
export const klaarBody = object({ soort: { enum: ["ochtend", "antwoord"] }, zonder: list(integer(0), 200), id: integer(1), wat: { enum: WAT }, eigen: string(500), toon: { enum: TOON }, sjabloon: string(60) }, ["soort"]);

export const klaarTekst = async (req: FastifyRequest, k: Klaar, o: { tz?: string; ruimte: number; soorten: Soort[]; stijl: string }): Promise<{ berichten: { role: "system" | "user" | "assistant"; content: string }[]; bronnen: []; max: number; temp: number; bron: string; voor?: string; na?: string }> => {
  const me = uid(req), taal = taalVan(req);
  if (k.soort === "ochtend") return { ...await ochtend(me, { tz: checkZone(o.tz || "Europe/Amsterdam"), taal, soorten: o.soorten, omgeving: openOmgeving(req, me), zonder: k.zonder }), bronnen: [] };
  if (!k.id) throw fail(400, "Kies eerst een mail");
  return { ...await voorstel(me, k, { taal, ruimte: o.ruimte, stijl: o.stijl }), bronnen: [] };
};

export function klaarRoutes(app: FastifyInstance, wijzigbaar: () => void, soorten: (me: number) => Soort[]) {
  app.get<{ Querystring: { tz?: string; zonder?: string } }>("/api/assistent/ochtend", { schema: { querystring: object({ tz: string(100), zonder: { ...string(3000), pattern: "^(\\d{1,15}(,\\d{1,15})*)?$" } }) } }, async (req) => {
    const me = uid(req), f = await feiten(me, { tz: checkZone(req.query.tz || "Europe/Amsterdam"), taal: taalVan(req), soorten: soorten(me), omgeving: openOmgeving(req, me), zonder: req.query.zonder?.split(",").filter(Boolean).map(Number) });
    return { dag: f.dag, zinnen: f.zinnen, wacht: f.wacht };
  });
  /** Hoeft niet: deze mail wacht niet op een antwoord. `weg: false` zet hem weer terug. */
  app.put<{ Params: { id: number }; Body: { weg: boolean } }>("/api/assistent/wacht/:id", { schema: { params: object({ id: integer(1) }, ["id"]), body: object({ weg: { type: "boolean" } }, ["weg"]) } }, async (req) => {
    wijzigbaar(); hoeftNiet(uid(req), req.params.id, req.body.weg); return { ok: true };
  });
}
