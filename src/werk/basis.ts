/** Wat de onderdelen van Werk (klanten, uren, ritten) delen: instellingen per persoon en de controle vooraf. */
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { getSetting, setSetting } from "../db.js";

export const WERK_FEATURE = "werk-v1";
export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(WERK_FEATURE) ? "Je servers worden nog bijgewerkt. Klanten en uren kunnen zodra alle dataservers de nieuwste versie draaien." : null);

/** Iedereen heeft alleen zijn eigen klanten en uren. */
export function werkSetup(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
}

/** tarief en km in centen; jaardoel in uren; afronden in minuten. */
export interface WerkKeuzes { tarief: number; km: number; jaardoel: number; afronden: number }
/** 1.225 uur is het urencriterium, 25 cent per kilometer het onbelaste bedrag voor 2026 en 2027 (Belastingdienst). */
export const STANDAARD: WerkKeuzes = { tarief: 0, km: 25, jaardoel: 1225, afronden: 5 };
export const keuzesVan = (me: number): WerkKeuzes => { try { return { ...STANDAARD, ...JSON.parse(getSetting(`werk:${me}`) ?? "{}") }; } catch { return STANDAARD; } };
export const zetKeuzes = (me: number, k: Partial<WerkKeuzes>) => { setSetting(`werk:${me}`, JSON.stringify({ ...keuzesVan(me), ...k })); return keuzesVan(me); };

/** Eén cel voor een spreadsheet. Een tekst die op een formule lijkt, wordt daar nooit uitgevoerd. */
export const csvCel = (v: string | number) => { const s = typeof v === "number" ? String(v).replace(".", ",") : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** Met puntkomma's en een BOM: zo opent Excel in Nederland het goed. */
export const csv = (rijen: (string | number)[][]) => "\ufeff" + rijen.map((r) => r.map(csvCel).join(";")).join("\r\n") + "\r\n";
