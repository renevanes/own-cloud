/** Het scherm Andere clouds: wie je kent, wat jullie delen, kennismaken en weer stoppen. */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { db } from "../db.js";
import { gast } from "../groepen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { antwoord, delingen, openUitnodigingen } from "./delingen.js";
import { clouds, type Haak } from "./haak.js";
import { bekijk, deelMis, dicht, eisMag, mag, maakLink, neemAan, vergeet } from "./mensen.js";
import { gauw, werkMensBij } from "./ronde.js";
import { bijSchaduw, mens, mensenVan, type Mens } from "./schaduw.js";
import { overDeel, type Deel } from "./uit.js";
import { eigenHost, fout } from "./vraag.js";

/** Onder welk nummer het hier bij Samen staat: aannemen en stoppen lopen via /api/sharing. */
const deelnummer = db.prepare("SELECT id FROM resource_shares WHERE kind = ? AND resource_id = ? AND owner_id = ? AND member_id = ?").pluck();
const toon = (m: Mens) => ({
  id: m.id, lid: `${m.id}@${m.host}`, naam: m.naam, host: m.host, email: m.email, gestopt: !!m.gestopt, fout: m.fout, gezien: m.gezien, sinds: m.gemaakt,
  deelt: (db.prepare("SELECT * FROM resource_shares WHERE member_id = ? AND status != 'declined' ORDER BY created, id").all(m.schaduw) as Deel[]).flatMap((d) => { const o = overDeel(m, d); return o ? [{ id: d.id, soort: d.kind, naam: o.naam, rol: o.rol, tot: o.tot, open: d.status === "invited" }] : []; }),
  krijgt: delingen(m).filter((d) => d.stand === "ja" || d.stand === "open").map((d) => ({ id: d.stand === "open" ? `cloud:${d.id}` : deelnummer.get(d.soort, d.ding, m.schaduw, m.user_id) ?? "", soort: d.soort, naam: d.naam, rol: d.rol, tot: d.tot, open: d.stand === "open", gelukt: d.gelukt, fout: d.fout })),
});
const linkVeld = object({ link: string(2000) }, ["link"]);

export async function verbondenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { if (gast(uid(req))) throw fout(403, "Dit is voor de mensen van deze cloud"); });
  const eigen = (req: Parameters<typeof uid>[0]) => { const m = mens((req.params as { id: string }).id); if (!m || m.user_id !== uid(req)) throw fout(404, "Deze persoon staat hier niet meer"); return m; };

  app.get("/api/verbonden", async (req) => {
    const me = uid(req);
    return { aan: mag(me), dicht: dicht(), host: eigenHost(), mensen: mensenVan(me).map(toon), links: db.prepare("SELECT id, tot FROM verbonden_uitnodigingen WHERE user_id = ? AND tot > ? ORDER BY gemaakt").all(me, Date.now()) };
  });
  app.post("/api/verbonden/link", async (req) => maakLink(req, uid(req)));
  app.delete<{ Params: { id: string } }>("/api/verbonden/link/:id", async (req) => { if (!db.prepare("DELETE FROM verbonden_uitnodigingen WHERE id = ? AND user_id = ?").run(req.params.id, uid(req)).changes) throw fout(404, "Deze link werkt al niet meer"); return { ok: true }; });
  /** Wie zit er achter deze link? Er verandert nog niets. */
  app.post<{ Body: { link: string } }>("/api/verbonden/bekijk", { schema: { body: linkVeld } }, async (req) => { checkRateLimit(`verbonden:${uid(req)}`, 30); return bekijk(uid(req), req.body.link); });
  app.post<{ Body: { link: string } }>("/api/verbonden", { schema: { body: linkVeld } }, async (req) => { checkRateLimit(`verbonden:${uid(req)}`, 30); return neemAan(req, uid(req), req.body.link); });
  app.post<{ Params: { id: string } }>("/api/verbonden/:id/nu", async (req) => { const m = eigen(req); eisMag(m.user_id); checkRateLimit(`verbonden-nu:${m.id}`, 60); await werkMensBij(m.id); const na = mens(m.id); if (!na) throw fout(404, "Deze persoon staat hier niet meer"); return toon(na); });
  app.delete<{ Params: { id: string } }>("/api/verbonden/:id", async (req) => { vergeet(eigen(req)); return { ok: true }; });
}
Object.assign(clouds, {
  mag, mis: deelMis, uitnodigingen: openUitnodigingen,
  antwoord: (req, me, id, ja) => { const wie = antwoord(req, me, id, ja); if (wie) gauw(wie); return !!wie; },
  na: (schaduw) => { const m = bijSchaduw(schaduw); if (m) gauw(m.id, false); },
} satisfies Haak);
