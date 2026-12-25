/** Werk en privé uit elkaar: van welke agenda's afspraken nooit in Werk komen (dossier, laatste contact, uren overnemen). Iedereen kiest dat voor zichzelf. */
import type { FastifyInstance } from "fastify";
import { integer, list, object } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { getSetting, setSetting } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";

const sleutel = (me: number) => `werk-prive:${me}`;
export const priveAgendas = (me: number): Set<number> => { try { return new Set(JSON.parse(getSetting(sleutel(me)) ?? "[]") as number[]); } catch { return new Set(); } };
export function priveRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/werk-prive", async (req) => ({ aan: onderdeelAan("werk", uid(req)), agendas: [...priveAgendas(uid(req))] }));
  app.put<{ Params: { id: number }; Body: { prive: boolean } }>("/api/werk-prive/:id", { schema: { params: object({ id: integer(1) }, ["id"]), body: object({ prive: { type: "boolean" } }, ["prive"]) } }, async (req) => {
    const me = uid(req), s = priveAgendas(me); if (req.body.prive) s.add(req.params.id); else s.delete(req.params.id);
    setSetting(sleutel(me), JSON.stringify([...s].slice(-200))); return { aan: onderdeelAan("werk", me), agendas: [...s] };
  });
}
