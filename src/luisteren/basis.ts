/**
 * Het pakket Luisteren en lezen: podcasts, radio, nieuws, e-reader en Spotify-backup, overgenomen uit René Tools. Elk onderdeel staat
 * los aan of uit (src/gebruik) en alles is van één persoon: je ziet nooit waar een ander naar luistert of wat hij leest.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { getSetting, setSetting } from "../db.js";
import { registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";

export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
export const blocked = (feature: string) => runtime.featuresBlocked()
  ?? (runtime.featureMissing(feature) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);

/** Alle onderdelen van dit pakket zijn een proef, met een eigen scherm in web/uitbreidingen. */
export function luisterDeel(id: string, naam: string, uitleg: string, icoon: string) {
  const uitbreiding = { label: "proef", pakket: "luisteren", scherm: true } as const;
  registreerOnderdeel({ id, naam, uitleg, voor: [], ...uitbreiding, ...{ icoon } });
}

/** Inloggen, het onderdeel aan, en schrijven pas als elke server de tabellen kent. */
export function deelSetup(app: FastifyInstance, onderdeel: string, feature: string) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(onderdeel));
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) ? null : blocked(feature);
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
}

/** Eigen keuzes per persoon, als één regel in settings: "podcasts:3". */
export function eigenKeuzes<T extends object>(naam: string, standaard: T) {
  const lees = (me: number): T => { try { return { ...standaard, ...JSON.parse(getSetting(`${naam}:${me}`) ?? "{}") }; } catch { return standaard; } };
  return { lees, zet: (me: number, k: Partial<T>): T => { setSetting(`${naam}:${me}`, JSON.stringify({ ...lees(me), ...k })); return lees(me); }, sleutel: (me: number) => `${naam}:${me}` };
}
