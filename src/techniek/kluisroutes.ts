/**
 * Een code uit de cloud inwisselen voor de beperkte kluis, en later vragen of die kluis nog werkt. Zonder inloggen: Beheer heeft
 * dan nog geen sessie. De code werkt één keer, tien minuten, zoals bij de volle kluis van de eigenaar.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import type { ClusterService } from "../cluster/service.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { kluisGeldig, wisselKluisCode } from "./kluis.js";

export const TECHNIEK_OPHALEN = "/api/login/techniek";
export const TECHNIEK_STAND = "/api/login/techniek-stand";

export function techniekKluisRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  app.post<{ Body: { code: string } }>(TECHNIEK_OPHALEN, { bodyLimit: 4096, schema: { body: object({ code: string(40) }, ["code"]) } }, async (req, reply) => {
    checkRateLimit(`techniek-kluis:${visitorKey(req.ip)}`);
    const adres = `${req.protocol}://${req.headers.host ?? ""}`;
    const config = wisselKluisCode(kern(), req.body.code, adres);
    return reply.header("Cache-Control", "no-store").send({ config });
  });

  app.post<{ Body: { wie: number; token: string; gen: number } }>(TECHNIEK_STAND, {
    bodyLimit: 4096, schema: { body: object({ wie: { type: "integer", minimum: 1 }, token: string(80), gen: { type: "integer", minimum: 1 } }, ["wie", "token", "gen"]) },
  }, async (req, reply) => {
    checkRateLimit(`techniek-stand:${visitorKey(req.ip)}`);
    if (!kluisGeldig(req.body.wie, req.body.token, req.body.gen)) return reply.code(403).send({ error: "Deze kluis werkt niet meer. De eigenaar zette het uit, of je doet het technisch beheer niet meer.", weg: true });
    return { ok: true };
  });
}
