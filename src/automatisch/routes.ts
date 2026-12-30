import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { db } from "../db.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { alsSchema, bewaar, controleer, controleerAls, danSchema, dicht, fout, regelMet, regelsVan, verwijder, zet, type Als, type Invoer, type Regel } from "./regels.js";
import { beslis, proef, terBeslissing } from "./uitvoeren.js";

const regel = { body: object({ naam: { ...string(100), minLength: 1 }, als: alsSchema, dan: danSchema }, ["naam", "als", "dan"]) };
const zeg = (req: FastifyRequest, tekst: string | null) => tekst && vertaalBericht(taalVan(req), tekst, { los: true });
const toon = (req: FastifyRequest, r: Regel) => ({ id: r.id, naam: r.naam, als: r.als, dan: r.dan, aan: r.aan, fout: zeg(req, r.fout),
  ...(r.als.soort === "mail" && r.als.akkoord ? { wacht: terBeslissing(r) } : {}),
  laatst: db.prepare("SELECT MAX(op) FROM automatisch_gedaan WHERE regel_id = ? AND fout IS NULL").pluck().get(r.id) as number | null });

/** Je eigen regels van het soort "als dit gebeurt, doe dan dat". */
export async function automatischRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { if (req.method !== "GET") checkRateLimit(`automatisch:${uid(req)}`, 120); });
  const eigen = (req: FastifyRequest) => { const r = regelMet((req.params as { id: string }).id); if (!r || r.user_id !== uid(req)) throw fout("Deze regel bestaat niet meer", 404); return r; };

  app.get("/api/automatisch", async (req) => ({ reden: dicht(), regels: regelsVan(uid(req)).map((r) => toon(req, r)) }));
  app.post<{ Body: Invoer }>("/api/automatisch/nakijken", { schema: regel }, async (req) => { controleer(uid(req), req.body); return { ok: true }; });
  app.post<{ Body: Invoer }>("/api/automatisch", { schema: regel }, async (req) => toon(req, bewaar(uid(req), req.body)));
  app.put<{ Body: Invoer }>("/api/automatisch/:id", { schema: regel }, async (req) => toon(req, bewaar(uid(req), req.body, eigen(req).id)));
  app.patch<{ Body: { aan: boolean } }>("/api/automatisch/:id", { schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req) => {
    const r = eigen(req), why = dicht(); if (why) throw fout(why, 409);
    if (r.aan !== req.body.aan) zet(r.id, req.body.aan);
    return toon(req, regelMet(r.id)!);
  });
  app.delete("/api/automatisch/:id", async (req) => { verwijder(eigen(req).id); return { ok: true }; });
  app.post<{ Params: { id: string }; Body: { aanvraag: string; ja: boolean } }>("/api/automatisch/:id/akkoord", { schema: { body: object({ aanvraag: string(160), ja: { type: "boolean" } }, ["aanvraag", "ja"]) } }, async (req) => {
    const r = eigen(req); beslis(r, req.body.aanvraag, req.body.ja); return toon(req, r);
  });
  /** Wat de regel deed, het laatste eerst. */
  app.get("/api/automatisch/:id/gedaan", async (req) => (db.prepare("SELECT op, naam, gemaakt, fout FROM automatisch_gedaan WHERE regel_id = ? ORDER BY op DESC, rowid DESC LIMIT 20").all(eigen(req).id) as { op: number; naam: string; gemaakt: string; fout: string | null }[])
    .map((g) => ({ ...g, gemaakt: JSON.parse(g.gemaakt), fout: zeg(req, g.fout) })));
  /** Vooraf kijken wat een regel zou pakken. Verandert niets. */
  app.post<{ Body: { als: Als } }>("/api/automatisch/proef", { schema: { body: object({ als: alsSchema }, ["als"]) } }, async (req) => { controleerAls(uid(req), req.body.als); return proef(uid(req), req.body.als); });
}
