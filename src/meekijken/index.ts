/** Meekijken: de routes voor wie het toestaat. De pagina's van de helper staan in paginas.ts, de regels in kern.ts. */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { list, object } from "../apiContract.js";
import { publicBase } from "../settingsRoutes.js";
import { OWNER_ID } from "../users.js";
import { DELEN, DUUR, type Deel, eis, fout, mag, nuVan, overzicht, stop, toestaan } from "./kern.js";
import { paginas } from "./paginas.js";

export async function meekijkRoutes(app: FastifyInstance) {
  await app.register(async (s) => eigen(s));
  await app.register(async (s) => paginas(s));
}

function eigen(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/meekijken", async (req) => ({ mag: mag(uid(req)), eigenaar: uid(req) === OWNER_ID, beurten: overzicht(uid(req)) }));
  /** De code staat alleen in dit antwoord. */
  app.post<{ Body: { delen: Deel[]; minuten: number } }>("/api/meekijken", {
    schema: { body: object({ delen: list({ enum: DELEN }, DELEN.length), minuten: { enum: DUUR } }, ["delen", "minuten"]) },
  }, async (req) => {
    eis();
    const { code } = toestaan(uid(req), req.body.delen, req.body.minuten);
    return { code, url: `${publicBase(req)}/d/meekijken`, beurten: overzicht(uid(req)) };
  });
  app.delete("/api/meekijken", async (req) => {
    const t = nuVan(uid(req));
    if (!t || !stop(t, "jij")) throw fout(404, "Er kijkt niemand mee");
    return { beurten: overzicht(uid(req)) };
  });
}
