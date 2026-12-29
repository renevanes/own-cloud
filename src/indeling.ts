import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "./auth.js";
import { getSetting, setSetting } from "./db.js";
import { lagen } from "./inrichten/lagen.js";
import { stijl } from "./stijlen/index.js";
import { SCHERMEN, type Opbouw } from "./stijlen/pakket.js";

/**
 * De eigen indeling van iemand: welke knoppen in de balk staan (telefoon en computer apart), wat er op Vandaag staat, met welk
 * scherm de app opent, en hoe een scherm is opgebouwd als dat anders moet dan bij de gekozen stijl. Welke knoppen en blokken er zijn weet alleen de webapp (web/features/indeling.js); die slaat over wat hij
 * niet kent. Zo kunnen servers en schermen van verschillende versies naast elkaar bestaan.
 */
const LIJSTEN = ["telefoon", "computer", "vandaag"] as const;
interface Lijst { aan: string[]; uit: string[] }
/** Per scherm van welke stijl de opbouw komt; "gewoon" = zonder. Staat een scherm er niet bij, dan volgt het de gekozen stijl. */
type Opgebouwd = Partial<Record<(typeof SCHERMEN)[number], string>>;
export type Indeling = Partial<Record<(typeof LIJSTEN)[number], Lijst>> & { start?: string; opbouw?: Opgebouwd };

const sleutel = (userId: number) => `indeling:${userId}`;
export function indelingVan(userId: number): Indeling {
  try { return JSON.parse(getSetting(sleutel(userId)) || "{}"); } catch { return {}; }
}

export function zetIndeling(userId: number, wijziging: Record<string, unknown>): Indeling {
  const nieuw = Object.fromEntries(Object.entries({ ...indelingVan(userId), ...wijziging }).filter(([, v]) => v !== null));
  setSetting(sleutel(userId), JSON.stringify(nieuw));
  return nieuw;
}
/** Met het beginscherm dat de cloud of een groep invulde, als iemand er zelf geen koos of het vaststaat. */
export function indelingNu(userId: number): Indeling & { opbouwen?: Record<string, Opbouw> } {
  const i = indelingVan(userId), laag = lagen.start(userId), namen = [...new Set(Object.values(i.opbouw ?? {}))].filter((id) => id !== "gewoon");
  const opbouwen = Object.fromEntries(namen.flatMap((id) => { const o = stijl(id)?.opbouw; return o ? [[id, o]] : []; }));
  return { ...i, ...(laag && (laag.vast || !i.start) ? { start: laag.waarde } : {}), ...(namen.length ? { opbouwen } : {}) };
}

/** Een app van een ander heet naar zijn nummer: "app-" met 36 tekens erachter. */
const naam = { type: "string", pattern: "^[a-z][a-z0-9-]{0,39}$" }, namen = { type: "array", maxItems: 120, uniqueItems: true, items: naam };
const lijst = { type: ["object", "null"], additionalProperties: false, required: ["aan", "uit"], properties: { aan: namen, uit: namen } };
const body = { type: "object", additionalProperties: false, properties: { telefoon: lijst, computer: lijst, vandaag: lijst, start: { ...naam, type: ["string", "null"] },
  opbouw: { type: ["object", "null"], additionalProperties: false, properties: Object.fromEntries(SCHERMEN.map((s) => [s, naam])) } } };

export function indelingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Alleen wat je meestuurt verandert, dus je telefoon en je computer zitten elkaar niet in de weg. null = weer zoals standaard. */
  app.put<{ Body: Record<string, unknown> }>("/api/settings/indeling", { schema: { body } }, async (req, reply) => {
    const id = uid(req);
    if (req.body.start && lagen.start(id)?.vast) return reply.code(403).send({ error: "Het beginscherm is voor je vastgezet. Vraag het aan wie je cloud beheert." });
    zetIndeling(id, req.body);
    return { ok: true, indeling: indelingNu(id) };
  });
}
