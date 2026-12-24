import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "./auth.js";
import { getSetting, setSetting } from "./db.js";

/**
 * De eigen indeling van iemand: welke knoppen in de balk staan (telefoon en computer apart), wat er op Vandaag staat en met welk
 * scherm de app opent. Welke knoppen en blokken er zijn weet alleen de webapp (web/features/indeling.js); die slaat over wat hij
 * niet kent. Zo kunnen servers en schermen van verschillende versies naast elkaar bestaan.
 */
const LIJSTEN = ["telefoon", "computer", "vandaag"] as const;
interface Lijst { aan: string[]; uit: string[] }
export type Indeling = Partial<Record<(typeof LIJSTEN)[number], Lijst>> & { start?: string };

const sleutel = (userId: number) => `indeling:${userId}`;
export function indelingVan(userId: number): Indeling {
  try { return JSON.parse(getSetting(sleutel(userId)) || "{}"); } catch { return {}; }
}

const naam = { type: "string", pattern: "^[a-z][a-z-]{0,29}$" }, namen = { type: "array", maxItems: 40, uniqueItems: true, items: naam };
const lijst = { type: ["object", "null"], additionalProperties: false, required: ["aan", "uit"], properties: { aan: namen, uit: namen } };
const body = { type: "object", additionalProperties: false, properties: { telefoon: lijst, computer: lijst, vandaag: lijst, start: { ...naam, type: ["string", "null"] } } };

export function indelingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Alleen wat je meestuurt verandert, dus je telefoon en je computer zitten elkaar niet in de weg. null = weer zoals standaard. */
  app.put<{ Body: Record<string, unknown> }>("/api/settings/indeling", { schema: { body } }, async (req) => {
    const id = uid(req), nieuw = Object.fromEntries(Object.entries({ ...indelingVan(id), ...req.body }).filter(([, v]) => v !== null));
    setSetting(sleutel(id), JSON.stringify(nieuw));
    return { ok: true, indeling: nieuw };
  });
}
