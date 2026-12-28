/**
 * Het thema van iemand: hoe de app eruitziet, op al zijn apparaten. Een naam uit de lijst, met wat hij daar zelf aan veranderde, en een skin: de vorm van
 * knoppen, kaarten en balken. De kleuren
 * rekent de webapp uit (web/shared/stijl.js); licht of donker en de tekstgrootte horen bij een toestel (web/shared/weergave.js). De eigenaar
 * of een groep kan een thema vooraf invullen of vastzetten (src/beleid). De huisstijl van de cloud (src/huisstijl) is iets anders: naam, logo
 * en de kleur die iedereen ziet die zelf geen thema koos.
 */
import type { FastifyInstance } from "fastify";
import { persoon, requireAuth } from "./auth.js";
import { geldt } from "./beleid/index.js";
import { registreerInstelling } from "./beleid/lijst.js";
import { getSetting, setSetting } from "./db.js";

/** Dezelfde als THEMAS in web/shared/stijl.js (test/thema.test.ts). */
export const THEMAS = [["standaard", "Standaard"], ["zee", "Zee"], ["bos", "Bos"], ["zand", "Zand"], ["bes", "Bes"], ["lavendel", "Lavendel"], ["inkt", "Inkt"], ["boek", "Boek"], ["contrast", "Hoog contrast"]] as const;
/** Dezelfde als SKINS in web/shared/stijl.js. */
export const SKINS = [["mozaiek", "Mozaïek"], ["strak", "Strak"], ["vlak", "Vlak"], ["glas", "Glas"], ["relief", "Reliëf"], ["strip", "Strip"], ["klassiek", "Klassiek"]] as const;
registreerInstelling({ id: "thema", naam: "Thema", uitleg: "Kleuren, hoeken en letters van de app. Licht of donker kiest iedereen altijd zelf.", soort: "keuze", standaard: "standaard", keuzes: THEMAS, elders: true });
registreerInstelling({ id: "skin", naam: "Skin", uitleg: "De vorm van knoppen, kaarten en balken. Elke skin past bij elk thema.", soort: "keuze", standaard: "strak", keuzes: SKINS, elders: true });

const keuze = (...waarden: string[]) => ({ enum: [...waarden, null] });
const properties = {
  thema: keuze(...THEMAS.map(([id]) => id)), skin: keuze(...SKINS.map(([id]) => id)), tint: keuze("neutraal", "zacht", "vol"), hoeken: keuze("recht", "gewoon", "rond"), letter: keuze("geist", "leesbaar", "schreef", "apparaat"),
  /** #rrggbb, of "huis": de kleur uit de huisstijl van de cloud. */
  kleur: { type: ["string", "null"], pattern: "^(#[0-9a-f]{6}|huis)$" },
};
type Thema = Partial<Record<keyof typeof properties, string>>;

const sleutel = (userId: number) => `thema:${userId}`;
export function eigenThema(userId: number): Thema { try { return JSON.parse(getSetting(sleutel(userId)) || "{}"); } catch { return {}; } }
/** Alleen wat je meestuurt verandert; null = weer zoals het thema of de cloud het heeft. */
export function zetThema(userId: number, wijziging: Record<string, string | null>) {
  setSetting(sleutel(userId), JSON.stringify(Object.fromEntries(Object.entries({ ...eigenThema(userId), ...wijziging }).filter(([, v]) => v !== null))));
}
/** Een ander thema kiezen: zoals het in de lijst staat, dus zonder wat je aan het vorige veranderde. De skin blijft. */
export const kiesThema = (userId: number, thema: string) => zetThema(userId, { ...Object.fromEntries(Object.keys(properties).filter((k) => k !== "skin").map((k) => [k, null])), thema });

/** Wat er geldt. `vast` en `skinVast`: welke laag het thema of de skin voor je bepaalt. */
export function themaVan(userId: number): Thema & { vast?: string; skinVast?: string } {
  const { skin, ...eigen } = eigenThema(userId), t = geldt("thema", userId), s = geldt("skin", userId);
  return {
    ...(t.stand === "vrij" ? {} : { thema: String(t.waarde) }), ...(t.stand === "verplicht" ? { vast: t.laag } : eigen),
    ...(s.stand === "vrij" ? {} : { skin: String(s.waarde) }), ...(s.stand === "verplicht" ? { skinVast: s.laag } : skin ? { skin } : {}),
  };
}

/** Doet mee in de rij van src/gedragen.ts, zodat het met /api/me meekomt. */
export const thema = {
  mijn(userId: number): Record<string, Record<string, string>> { const t = themaVan(userId); return Object.keys(t).length ? { thema: t as Record<string, string> } : {}; },
  routes(app: FastifyInstance) {
    app.addHook("preHandler", requireAuth);
    app.put<{ Body: Record<string, string | null> }>("/api/settings/thema", { schema: { body: { type: "object", additionalProperties: false, properties } } }, async (req, reply) => {
      const wie = persoon(req);
      const dicht = (id: string) => geldt(id, wie).stand === "verplicht", velden = Object.keys(req.body);
      if (velden.includes("skin") && dicht("skin")) return reply.code(403).send({ error: "De skin is voor je vastgezet. Vraag het aan wie je cloud beheert." });
      if (velden.some((v) => v !== "skin") && dicht("thema")) return reply.code(403).send({ error: "Het thema is voor je vastgezet. Vraag het aan wie je cloud beheert." });
      zetThema(wie, req.body);
      return { ok: true, thema: themaVan(wie) };
    });
  },
};
