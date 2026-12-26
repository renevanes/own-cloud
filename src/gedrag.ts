import type { FastifyInstance } from "fastify";
import { persoon, requireAuth } from "./auth.js";
import { getSetting, setSetting } from "./db.js";

/**
 * Hoe een onderdeel zich gedraagt, door iedereen zelf te kiezen (Hoe Mail werkt, Hoe Agenda werkt). Bij elke keuze staan de mogelijke
 * waarden, met de standaard vooraan; `tijden` zijn kloktijden. We bewaren alleen wat iemand zelf koos. Het hoort bij de mens, niet
 * bij een postvak of agenda. Een nieuw soort zet zijn sleutel ook in src/users.ts, zodat hij weggaat met het account.
 */
export function maakGedrag<K extends string, T extends string = never>(id: string, keuzes: Record<K, readonly string[]>, tijden = {} as Record<T, string>) {
  type Alles = Record<K | T, string>;
  const STANDAARD = { ...Object.fromEntries(Object.entries<readonly string[]>(keuzes).map(([k, v]) => [k, v[0]])), ...tijden } as Alles;
  const eigen = (userId: number): Partial<Alles> => { try { return JSON.parse(getSetting(`${id}:${userId}`) || "{}"); } catch { return {}; } };
  const van = (userId: number): Alles => ({ ...STANDAARD, ...eigen(userId) });
  const properties = { ...Object.fromEntries(Object.entries<readonly string[]>(keuzes).map(([k, v]) => [k, { enum: [...v, null] }])),
    ...Object.fromEntries(Object.keys(tijden).map((k) => [k, { type: ["string", "null"], pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }])) };
  return {
    STANDAARD, van,
    /** Voor /api/me: niets zolang iemand niets koos, dan geldt overal de standaard. */
    mijn(userId: number) { const e = eigen(userId); return Object.keys(e).length ? { [id]: e } : {}; },
    /** Alleen wat je meestuurt verandert; null = weer zoals standaard. */
    routes(app: FastifyInstance) {
      app.addHook("preHandler", requireAuth);
      app.put<{ Body: Record<string, string | null> }>(`/api/settings/${id}`, { schema: { body: { type: "object", additionalProperties: false, properties } } }, async (req) => {
        const wie = persoon(req);
        setSetting(`${id}:${wie}`, JSON.stringify(Object.fromEntries(Object.entries({ ...eigen(wie), ...req.body }).filter(([, v]) => v !== null))));
        return { ok: true, [id]: van(wie) };
      });
    },
  };
}
