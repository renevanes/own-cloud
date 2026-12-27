/** Wat de assistent voor je klaarzet: het ochtendoverzicht, mail die op je antwoord wacht en een voorstel voor een antwoord. Hij verstuurt zelf niets. */
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { openOmgeving } from "../omgevingen/index.js";
import { taalVan } from "../taal/index.js";
import { checkZone } from "../taken/store.js";
import type { Soort } from "./gegevens.js";
import { TOON, WAT } from "./klaartekst.js";
import { feiten } from "./ochtend.js";
import { hoeftNiet } from "./wachtend.js";

/** Een voorstel voor een antwoord hoort bij /vraag en /antwoord (index.ts), als `klaar`. */
export const klaarBody = object({ id: integer(1), wat: { enum: WAT }, eigen: string(500), toon: { enum: TOON }, sjabloon: string(60) }, ["id"]);

export function klaarRoutes(app: FastifyInstance, wijzigbaar: () => void, soorten: (me: number) => Soort[]) {
  app.get<{ Querystring: { tz?: string; zonder?: string } }>("/api/assistent/ochtend", { schema: { querystring: object({ tz: string(100), zonder: { ...string(3000), pattern: "^(\\d{1,15}(,\\d{1,15})*)?$" } }) } }, async (req) => {
    const me = uid(req);
    return feiten(me, { tz: checkZone(req.query.tz || "Europe/Amsterdam"), taal: taalVan(req), soorten: soorten(me), omgeving: openOmgeving(req, me), zonder: req.query.zonder?.split(",").filter(Boolean).map(Number) });
  });
  /** Hoeft niet: deze mail wacht niet op een antwoord. `weg: false` zet hem weer terug. */
  app.put<{ Params: { id: number }; Body: { weg: boolean } }>("/api/assistent/wacht/:id", { schema: { params: object({ id: integer(1) }, ["id"]), body: object({ weg: { type: "boolean" } }, ["weg"]) } }, async (req) => {
    wijzigbaar(); hoeftNiet(uid(req), req.params.id, req.body.weg); return { ok: true };
  });
}
