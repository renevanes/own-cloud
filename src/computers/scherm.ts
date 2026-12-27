/** Het scherm "Op je computer" in de app: welke computers er gekoppeld zijn, en loskoppelen. */
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { noteer } from "../security/logboek.js";
import { computersDicht, computersVan, koppelLos, levend, type Stand } from "./basis.js";
import { koppelRoutes } from "./koppelen.js";
import { PAKKETTEN, programmaAdres, type Pakket } from "./programma.js";

/** Voor het scherm in de app. Onder /api/security/, omdat het over toegang tot je cloud gaat. */
export function computerRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/security/computers", async (req) => ({
    dicht: computersDicht(),
    computers: computersVan(uid(req)).map((c) => {
      const nu = levend.get(c.id), stand = nu?.stand ?? JSON.parse(c.stand) as Partial<Stand>;
      return { id: c.id, naam: c.naam, systeem: c.systeem, versie: nu?.versie ?? c.versie, sinds: c.created, gezien: Math.max(nu?.op ?? 0, c.gezien), fase: stand.fase ?? null, bestanden: stand.bestanden ?? 0, bezig: stand.bezig ?? 0, mislukt: stand.mislukt ?? 0, mappen: stand.mappen ?? [] };
    }),
  }));
  app.get<{ Querystring: { soort: Pakket } }>("/api/security/computers/programma", { schema: { querystring: object({ soort: { enum: [...PAKKETTEN] } }, ["soort"]) } }, async (req, reply) => reply.redirect(await programmaAdres(req.query.soort)));
  app.delete<{ Params: { id: string } }>("/api/security/computers/:id", async (req, reply) => {
    const c = computersVan(uid(req)).find((x) => x.id === req.params.id);
    if (!c) return reply.code(404).send({ error: "Deze computer is al losgekoppeld" });
    koppelLos(c); noteer(uid(req), "app-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: c.naam });
    return { ok: true };
  });
  koppelRoutes(app);
}
