/**
 * Het thema van iemand: hoe de app eruitziet, op al zijn apparaten. Een naam uit de lijst, met wat hij daar zelf aan veranderde, en een stijl: de vorm van
 * knoppen, kaarten en balken, en bij een los pakket (src/stijlen) ook eigen kleuren, letters en tekeningen. De kleuren
 * rekent de webapp uit (web/shared/stijl.js); licht of donker en de tekstgrootte horen bij een toestel (web/shared/weergave.js). De eigenaar
 * of een groep kan een thema vooraf invullen of vastzetten (src/beleid). De huisstijl van de cloud (src/huisstijl) is iets anders: naam, logo
 * en de kleur die iedereen ziet die zelf geen thema koos.
 */
import type { FastifyInstance } from "fastify";
import { persoon, requireAuth } from "./auth.js";
import { geldt } from "./beleid/index.js";
import { registreerInstelling } from "./beleid/lijst.js";
import { getSetting, setSetting } from "./db.js";
import { neem, stijl, stijlnamen, type Kort } from "./stijlen/index.js";

/** Dezelfde als THEMAS in web/shared/stijl.js (test/thema.test.ts). */
export const THEMAS = [["standaard", "Standaard"], ["zee", "Zee"], ["bos", "Bos"], ["zand", "Zand"], ["bes", "Bes"], ["lavendel", "Lavendel"], ["inkt", "Inkt"], ["boek", "Boek"], ["contrast", "Hoog contrast"]] as const;
/** De vormen die in de app zelf zitten, dezelfde als SKINS in web/shared/stijl.js. */
export const VORMEN = [["strak", "Strak"], ["vlak", "Vlak"], ["glas", "Glas"], ["relief", "Reliëf"], ["strip", "Strip"], ["klassiek", "Klassiek"]] as const;
/** Alles wat iemand als stijl kan kiezen: die vormen en de losse pakketten (src/stijlen), en daar kunnen er elke dag bij komen. In de opslag en op de lijn heet dit `skin`, zoals altijd. */
const vorm = (id: string) => VORMEN.some(([v]) => v === id), skins = (): readonly (readonly [string, string])[] => [...VORMEN, ...stijlnamen()];
registreerInstelling({ id: "thema", naam: "Thema", icoon: "palet", uitleg: "Kleuren, hoeken en letters van de app. Licht of donker kiest iedereen altijd zelf.", soort: "keuze", standaard: "standaard", keuzes: THEMAS, elders: true });
registreerInstelling({ id: "skin", naam: "Stijl", icoon: "weergave", uitleg: "Hoe de schermen, knoppen, kaarten en balken eruitzien. Elke stijl past bij elk thema.", soort: "keuze", standaard: "strak", get keuzes() { return skins(); }, elders: true });

const keuze = (...waarden: string[]) => ({ enum: [...waarden, null] });
const properties = {
  thema: keuze(...THEMAS.map(([id]) => id)), skin: { type: ["string", "null"], pattern: "^[a-z]{3,12}$" }, tint: keuze("neutraal", "zacht", "vol"), hoeken: keuze("recht", "gewoon", "rond"), letter: keuze("geist", "leesbaar", "schreef", "apparaat"),
  /** #rrggbb, of "huis": de kleur uit de huisstijl van de cloud. */
  kleur: { type: ["string", "null"], pattern: "^(#[0-9a-f]{6}|huis)$" },
  /** De foto achter de app, bij een stijl die er een heeft: een naam uit web/shared/achterfotos.js. Niets = een foto die met de dag meeloopt. */
  foto: { type: ["string", "null"], pattern: "^[a-z]{3,16}$" },
  /** De foto op het inlogscherm en op het slot van de app (KEUZES in web/shared/voorkant.js). Niets = zoals bij je stijl hoort. */
  voorkant: keuze("kleur", "foto", "geen"),
};
type Thema = Partial<Record<keyof typeof properties, string>>;

const sleutel = (userId: number) => `thema:${userId}`;
export function eigenThema(userId: number): Thema { try { return JSON.parse(getSetting(sleutel(userId)) || "{}"); } catch { return {}; } }
/** Alleen wat je meestuurt verandert; null = weer zoals het thema of de cloud het heeft. */
export function zetThema(userId: number, wijziging: Record<string, string | null>) {
  setSetting(sleutel(userId), JSON.stringify(Object.fromEntries(Object.entries({ ...eigenThema(userId), ...wijziging }).filter(([, v]) => v !== null))));
}
/** Een ander thema kiezen: zoals het in de lijst staat, dus zonder wat je aan het vorige veranderde. De skin blijft. */
export const kiesThema = (userId: number, thema: string) => zetThema(userId, { ...Object.fromEntries(Object.keys(properties).filter((k) => !["skin", "foto", "voorkant"].includes(k)).map((k) => [k, null])), thema });

/** Wat er geldt. `vast` en `skinVast`: welke laag het thema of de skin voor je bepaalt. */
export function themaVan(userId: number): Thema & { vast?: string; skinVast?: string; pakket?: Kort } {
  const { skin, ...eigen } = eigenThema(userId), t = geldt("thema", userId), s = geldt("skin", userId), welke = s.stand === "verplicht" ? String(s.waarde) : skin ?? String(s.waarde), pakket = vorm(welke) ? undefined : stijl(welke);
  return {
    ...(t.stand === "vrij" ? {} : { thema: String(t.waarde) }), ...(t.stand === "verplicht" ? { vast: t.laag } : eigen),
    ...(s.stand === "vrij" ? {} : { skin: String(s.waarde) }), ...(s.stand === "verplicht" ? { skinVast: s.laag } : skin ? { skin } : {}), ...(pakket ? { pakket } : {}),
  };
}

/** Doet mee in de rij van src/gedragen.ts, zodat het met /api/me meekomt. */
export const thema = {
  mijn(userId: number): Record<string, object> { const t = themaVan(userId); return Object.keys(t).length ? { thema: t } : {}; },
  routes(app: FastifyInstance) {
    app.addHook("preHandler", requireAuth);
    app.put<{ Body: Record<string, string | null> }>("/api/settings/thema", { schema: { body: { type: "object", additionalProperties: false, properties } } }, async (req, reply) => {
      const wie = persoon(req);
      const dicht = (id: string) => geldt(id, wie).stand === "verplicht", velden = Object.keys(req.body);
      if (velden.includes("skin") && dicht("skin")) return reply.code(403).send({ error: "De stijl is voor je vastgezet. Vraag het aan wie je cloud beheert." });
      if (velden.some((v) => v !== "skin") && dicht("thema")) return reply.code(403).send({ error: "Het thema is voor je vastgezet. Vraag het aan wie je cloud beheert." });
      if (req.body.skin && !vorm(req.body.skin)) await neem(req.body.skin); // staat hij nog in de winkel, dan haalt de cloud hem nu op
      zetThema(wie, req.body);
      return { ok: true, thema: themaVan(wie) };
    });
  },
};
