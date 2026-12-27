/** Het scherm Andere clouds: wie je kent, wat jullie delen, kennismaken en weer stoppen. */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { db } from "../db.js";
import { gast } from "../groepen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { albumRoutes } from "./albums.js";
import { misBron } from "./daar.js";
import { aantalMappen, antwoord, delingen, openUitnodigingen, stop } from "./delingen.js";
import { clouds, type Haak } from "./haak.js";
import "./lezer.js";
import { bekijk, deelMis, maakLink, neemAan, vergeet } from "./mensen.js";
import { adresVoor, neemAfscheid, voegToe } from "./nextcloud.js";
import { dicht, eisMag, mag, magNextcloud, nextcloudDicht } from "./regel.js";
import { gauw, werkMensBij } from "./ronde.js";
import { bijSchaduw, isKopie, mens, mensenVan, type Mens } from "./schaduw.js";
import { overDeel, teNieuw, type Deel } from "./uit.js";
import { eigenHost, fout } from "./vraag.js";

/** Onder welk nummer het hier bij Samen staat: aannemen en stoppen lopen via /api/sharing. */
const deelnummer = db.prepare("SELECT id FROM resource_shares WHERE kind = ? AND resource_id = ? AND owner_id = ? AND member_id = ?").pluck();
const toon = (m: Mens) => ({
  id: m.id, lid: `${m.id}@${m.host}`, naam: m.naam, host: m.host, email: m.email, gestopt: !!m.gestopt, fout: m.fout, gezien: m.gezien, sinds: m.gemaakt, nextcloud: adresVoor(m),
  deelt: (db.prepare("SELECT * FROM resource_shares WHERE member_id = ? AND status != 'declined' ORDER BY created, id").all(m.schaduw) as Deel[]).flatMap((d) => { const o = overDeel(m, d); return o ? [{ id: d.id, soort: d.kind, naam: o.naam, rol: o.rol, tot: o.tot, open: d.status === "invited", fout: teNieuw.has(d.id) ? "De andere cloud kan dit pas ontvangen na een update" : null }] : []; }),
  krijgt: delingen(m).filter((d) => d.stand === "ja" || d.stand === "open").map((d) => ({ id: d.stand === "open" || !isKopie(d.soort) ? `cloud:${d.id}` : deelnummer.get(d.soort, d.ding, m.schaduw, m.user_id) ?? "", soort: d.soort, naam: d.naam, rol: d.rol, tot: d.tot, open: d.stand === "open", gelukt: d.gelukt, fout: d.fout ?? (d.soort === "file" ? misBron(d.id) : null) })),
});
const linkVeld = object({ link: string(2000) }, ["link"]);

export async function verbondenRoutes(app: FastifyInstance) {
  await app.register(albumRoutes);
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { if (gast(uid(req))) throw fout(403, "Dit is voor de mensen van deze cloud"); });
  const eigen = (req: Parameters<typeof uid>[0]) => { const m = mens((req.params as { id: string }).id); if (!m || m.user_id !== uid(req)) throw fout(404, "Deze persoon staat hier niet meer"); return m; };

  app.get("/api/verbonden", async (req) => {
    const me = uid(req);
    return { aan: mag(me), dicht: dicht(), nextcloud: magNextcloud(me) && !nextcloudDicht(), host: eigenHost(), mensen: mensenVan(me).map(toon), links: db.prepare("SELECT id, tot FROM verbonden_uitnodigingen WHERE user_id = ? AND tot > ? ORDER BY gemaakt").all(me, Date.now()) };
  });
  app.post("/api/verbonden/link", async (req) => maakLink(req, uid(req)));
  app.delete<{ Params: { id: string } }>("/api/verbonden/link/:id", async (req) => { if (!db.prepare("DELETE FROM verbonden_uitnodigingen WHERE id = ? AND user_id = ?").run(req.params.id, uid(req)).changes) throw fout(404, "Deze link werkt al niet meer"); return { ok: true }; });
  /** Wie zit er achter deze link? Er verandert nog niets. */
  app.post<{ Body: { link: string } }>("/api/verbonden/bekijk", { schema: { body: linkVeld } }, async (req) => { checkRateLimit(`verbonden:${uid(req)}`, 30); return bekijk(uid(req), req.body.link); });
  app.post<{ Body: { link: string } }>("/api/verbonden", { schema: { body: linkVeld } }, async (req) => { checkRateLimit(`verbonden:${uid(req)}`, 30); return neemAan(req, uid(req), req.body.link); });
  /** Iemand met Nextcloud: je vult het adres van diegene in, en krijgt een eigen adres om terug te geven. */
  app.post<{ Body: { adres: string } }>("/api/verbonden/nextcloud", { schema: { body: object({ adres: string(400) }, ["adres"]) } }, async (req) => { checkRateLimit(`verbonden:${uid(req)}`, 30); return voegToe(req, uid(req), req.body.adres); });
  app.post<{ Params: { id: string } }>("/api/verbonden/:id/nu", async (req) => { const m = eigen(req); eisMag(m.user_id); checkRateLimit(`verbonden-nu:${m.id}`, 60); await werkMensBij(m.id); const na = mens(m.id); if (!na) throw fout(404, "Deze persoon staat hier niet meer"); return toon(na); });
  app.delete<{ Params: { id: string } }>("/api/verbonden/:id", async (req) => { const m = eigen(req), vertel = neemAfscheid(m); vergeet(m); vertel(); return { ok: true }; });
}
Object.assign(clouds, {
  mag, mis: deelMis, uitnodigingen: openUitnodigingen, mappen: (me) => (mag(me) ? aantalMappen(me) : 0),
  antwoord: (req, me, id, ja) => { const wie = antwoord(req, me, id, ja); if (wie) gauw(wie); return !!wie; },
  stop: (me, id) => { const wie = stop(me, id); if (wie) gauw(wie, false); return !!wie; },
  na: (schaduw) => { const m = bijSchaduw(schaduw); if (m) gauw(m.id, false); },
} satisfies Haak);
