/** Het scherm "Agenda's, contacten en taken bijhouden": per account kiezen wat er meekomt, en zien hoe het ervoor staat. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { opnieuw, standVanBron } from "../contacten/bijhouden.js";
import { db } from "../db.js";
import { pauze } from "../druk.js";
import { lezer as bestanden } from "../gdrive/lezer.js";
import { fout } from "../koppelingen/basis.js";
import { omgevingen } from "../omgevingen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { blocked, OVERNEMEN, bron, bronnenVan, gauw, kies, kijkNu, neemAgendaOver, ontdubbel, plek, plekkenVan, terughalen, toestel, zorg, type Bron, type PlekRij } from "./index.js";
import { lezer } from "./lezer.js";

/** Taken die hier weg zijn, of in de prullenbak liggen. */
const TAAK_WEG = "hier IS NOT NULL AND weg = 0 AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = CAST(bijhouden_ding.hier AS INTEGER) AND t.deleted_at IS NULL)";

export function bijhoudenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { if (req.method === "GET") return; const why = blocked(); if (why) throw fout(why, 409); checkRateLimit(`bijhouden:${uid(req)}`, 60); });
  const zeg = (req: FastifyRequest, s: string | null) => s && vertaalBericht(taalVan(req), s, { los: true });

  function toonPlek(req: FastifyRequest, p: PlekRij) {
    const tel = (sql: string, ...w: unknown[]) => db.prepare(sql).pluck().get(...w) as number, bij = p.aan && p.soort === "contacten" ? standVanBron(p.user_id, toestel(p)) : null;
    return { id: p.id, soort: p.soort, naam: p.naam, kleur: p.kleur, eigen: !!p.eigen, voorstel: !!p.voorstel, aan: !!p.aan, doel: p.aan ? p.doel : null, weg: !!p.weg, wacht: !!p.aan && !p.gelukt && !p.fout, over: p.merk === OVERNEMEN, gelukt: p.gelukt, fout: zeg(req, p.fout), mis: p.mis,
      aantal: !p.aan ? 0 : bij ? bij.rijen.length : p.soort === "agenda" ? tel("SELECT COUNT(*) FROM events WHERE calendar_id = ?", p.doel) : tel("SELECT COUNT(*) FROM bijhouden_ding WHERE plek_id = ? AND hier IS NOT NULL", p.id),
      hierWeg: !p.aan ? 0 : bij ? bij.hierWeg : p.soort === "taken" ? tel(`SELECT COUNT(*) FROM bijhouden_ding WHERE plek_id = ? AND ${TAAK_WEG}`, p.id) : 0,
      dubbel: p.aan && p.dubbel ? (db.prepare("SELECT name FROM calendars WHERE id = ?").pluck().get(p.dubbel) as string | undefined) ?? null : null };
  }
  function toon(req: FastifyRequest, b: Bron) {
    const stuurt = !!lezer(b.dienst)?.stuurt;
    // Een telefoon meldt zich elk kwartier. Drie dagen niets: dan staat hij uit, of de app mag niet meer.
    const stilte = stuurt && b.gekozen && Date.now() - (b.gekeken ?? 0) > 3 * 864e5 ? "Je telefoon stuurde al een paar dagen niets. Open daar de app van Eigen Cloud." : null;
    return { id: b.koppeling_id, naam: b.naam, dienst: lezer(b.dienst)?.naam ?? b.dienst, telefoon: stuurt, bestanden: !!bestanden(b.dienst), gekozen: !!b.gekozen, lezen: !b.gekeken && !b.fout && !b.kfout, stil: !!pauze("bijhouden"),
      opnieuwAanmelden: !!b.kfout, fout: zeg(req, b.kfout ?? b.fout ?? stilte), wissen: !!b.wissen, omgeving: b.omgeving, plekken: plekkenVan(b.koppeling_id).map((p) => toonPlek(req, p)) };
  }
  const eigen = (req: FastifyRequest<{ Params: { id: string } }>) => { const b = bron(req.params.id); if (!b || b.user_id !== uid(req)) throw fout("Deze koppeling bestaat niet meer", 404); return b; };
  const eigenPlek = (req: FastifyRequest<{ Params: { id: number } }>) => { const p = plek(req.params.id); if (!p || p.user_id !== uid(req) || !p.aan) throw fout("Dit wordt niet meer bijgehouden", 404); return p; };
  const alles = (req: FastifyRequest) => ({ reden: zeg(req, blocked()), omgevingen: omgevingen(uid(req)).map(({ id, naam }) => ({ id, naam })), bronnen: bronnenVan(uid(req)).filter((b) => lezer(b.dienst)).map((b) => toon(req, b)) });

  app.get("/api/bijhouden", async (req) => { if (!blocked() && zorg(uid(req))) gauw(); return alles(req); });
  app.put<{ Params: { id: string }; Body: { aan?: number[]; wissen?: boolean; omgeving?: number } }>("/api/bijhouden/:id", { schema: { body: object({ aan: list(integer(1), 500), wissen: { type: "boolean" }, omgeving: integer(1) }) } }, async (req) => {
    const b = eigen(req), { omgeving } = req.body;
    if (omgeving !== undefined && !omgevingen(uid(req)).some((o) => o.id === omgeving)) throw fout("Deze omgeving bestaat niet meer", 404);
    kies(b, req.body); gauw(); return alles(req);
  });
  /** Meteen kijken, ook of er een agenda of lijst bij kwam. */
  app.post<{ Params: { id: string } }>("/api/bijhouden/:id/nu", async (req) => { kijkNu(eigen(req).koppeling_id); return alles(req); });

  const nummer = { params: object({ id: integer(1) }, ["id"]) };
  /** Wat iemand hier weggooide toch weer ophalen. */
  app.post<{ Params: { id: number } }>("/api/bijhouden/plek/:id/terughalen", { schema: nummer }, async (req) => { const p = eigenPlek(req); if (p.soort === "contacten") opnieuw(p.user_id, toestel(p)); terughalen(p, TAAK_WEG); gauw(); return alles(req); });
  /** Voortaan hier bijhouden: het wordt een gewone agenda, en wat er daar nog verandert komt niet meer. */
  app.post<{ Params: { id: number } }>("/api/bijhouden/plek/:id/overnemen", { schema: nummer }, async (req) => { const p = eigenPlek(req); if (p.soort !== "agenda") throw fout("Dit kan alleen met een agenda"); 
    // Een 401 van die dienst is geen 401 van ons: dan zou de app denken dat je hier niet meer bent ingelogd.
    try { await neemAgendaOver(p); } catch (e) { if ((e as { statusCode?: number }).statusCode === 401) throw fout((e as Error).message); throw e; }
    return alles(req);
  });
  app.post<{ Params: { id: number } }>("/api/bijhouden/plek/:id/ontdubbel", { schema: nummer }, async (req) => { const weg = ontdubbel(eigenPlek(req)); return { ...alles(req), opgeruimd: weg }; });
}
