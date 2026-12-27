/**
 * De app haalt contacten op uit de accounts op je telefoon die je kiest, ook Google (TelefoonContacten.java). De app vraagt eerst wat we al
 * hebben, stuurt in stapels wat nieuw of anders is, en zegt aan het eind wat er allemaal staat. Wat ermee gebeurt staat in bijhouden.ts.
 */
import type { FastifyInstance } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { detailsVelden } from "../dav.js";
import { omgevingen } from "../omgevingen/index.js";
import { neemOver, opnieuw, rondAf, standVanBron, type VanBuiten } from "./bijhouden.js";
import { MAX_FOTO } from "./foto.js";

export const TELEFOONCONTACTEN_FEATURE = "telefooncontacten-v1";
const kan = () => {
  const why = runtime.featuresBlocked() ?? (runtime.featureMissing(TELEFOONCONTACTEN_FEATURE) ? "Je servers worden nog bijgewerkt. Contacten van je telefoon ophalen kan daarna." : null);
  if (why) throw Object.assign(new Error(why), { statusCode: 503 });
};
const toestel = { type: "string", pattern: "^[0-9a-f]{16}$" }, sleutel = { ...string(300), minLength: 1 }, rekening = { ...string(400), minLength: 1 };
const contact = object({ sleutel, eerder: sleutel, hash: { type: "string", pattern: "^[0-9a-f]{16}$" }, naam: { ...string(1000), minLength: 1 }, details: detailsVelden, foto: string(MAX_FOTO) }, ["sleutel", "hash", "naam", "details"]);

export function telefoonContactRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get<{ Params: { toestel: string } }>("/api/contacts/telefoon/:toestel", { schema: { params: object({ toestel }) } }, async (req) => {
    const me = uid(req), { rijen, hierWeg } = standVanBron(me, req.params.toestel), stand: Record<string, Record<string, string>> = {};
    for (const r of rijen) (stand[r.rekening] ??= {})[r.sleutel] = r.hash;
    return { stand, hierWeg, omgevingen: omgevingen(me).map(({ id, naam }) => ({ id, naam })) };
  });
  app.post<{ Params: { toestel: string }; Body: { rekening: string; omgeving?: number; contacten: VanBuiten[] } }>("/api/contacts/telefoon/:toestel", {
    bodyLimit: 8 * 1024 ** 2, schema: { params: object({ toestel }), body: object({ rekening, omgeving: integer(1), contacten: list(contact, 100) }, ["rekening", "contacten"]) },
  }, async (req) => { kan(); return neemOver(uid(req), { toestel: req.params.toestel, rekening: req.body.rekening, omgeving: req.body.omgeving }, req.body.contacten); });
  /** Alles is gestuurd: dit is wat er nu op de telefoon staat. */
  app.post<{ Params: { toestel: string }; Body: { rekeningen: { rekening: string; sleutels: string[] }[]; wissen?: boolean } }>("/api/contacts/telefoon/:toestel/klaar", {
    bodyLimit: 8 * 1024 ** 2, schema: { params: object({ toestel }), body: object({ rekeningen: list(object({ rekening, sleutels: list(sleutel, 25_000) }, ["rekening", "sleutels"]), 50), wissen: { type: "boolean" } }, ["rekeningen"]) },
  }, async (req) => { kan(); return { ...rondAf(uid(req), req.params.toestel, req.body.rekeningen, req.body.wissen), hierWeg: standVanBron(uid(req), req.params.toestel).hierWeg }; });
  app.post<{ Params: { toestel: string } }>("/api/contacts/telefoon/:toestel/opnieuw", { schema: { params: object({ toestel }) } }, async (req) => { kan(); return { aantal: opnieuw(uid(req), req.params.toestel) }; });
}
