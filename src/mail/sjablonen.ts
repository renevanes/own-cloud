import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { db, getSetting, setSetting } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";

/** Vaste antwoorden. Staan als één instelling per gebruiker, zodat ook servers van vóór deze versie ermee overweg kunnen. */
interface Template { id: string; name: string; text: string; html?: string }
export const templatesKey = (userId: number) => `mail_templates:${userId}`;
export const vasteAntwoorden = (userId: number): Template[] => { try { return JSON.parse(getSetting(templatesKey(userId)) ?? "[]") as Template[]; } catch { return []; } };

export function sjabloonRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/mail/templates", async (req) => vasteAntwoorden(uid(req)));
  /** Dezelfde naam nog eens bewaren vervangt de oude tekst. */
  app.post<{ Body: { name: string; text: string; html?: string } }>("/api/mail/templates", { schema: { body: object({ name: { ...string(100), minLength: 1 }, text: { ...string(20_000), minLength: 1 }, html: string(60_000) }, ["name", "text"]) } }, async (req, reply) => {
    const me = uid(req), { name, text, html } = req.body, id = crypto.randomUUID();
    const full = db.transaction(() => {
      const rest = vasteAntwoorden(me).filter((t) => t.name.toLowerCase() !== name.trim().toLowerCase());
      if (rest.length >= 50) return true;
      setSetting(templatesKey(me), JSON.stringify([...rest, { id, name: name.trim(), text, ...(html ? { html } : {}) }].sort((a, b) => a.name.localeCompare(b.name, "nl"))));
      return false;
    })();
    return full ? reply.code(400).send({ error: "Je kunt hooguit 50 vaste antwoorden bewaren" }) : { ok: true, id };
  });
  app.delete<{ Params: { id: string } }>("/api/mail/templates/:id", async (req) => {
    const me = uid(req);
    db.transaction(() => { const all = vasteAntwoorden(me), rest = all.filter((t) => t.id !== req.params.id); if (rest.length !== all.length) setSetting(templatesKey(me), JSON.stringify(rest)); })();
    return { ok: true };
  });
}
