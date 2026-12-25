/**
 * Meten welke functies mensen gebruiken, alleen van wie dat zelf aanzet. Niemand kan het voor een ander aanzetten, ook de eigenaar of de
 * aanbieder niet; daarom staat het niet bij de instellingen met lagen. Per persoon staat er per maand één regel per functie. Naar de
 * aanbieder gaat na afloop van de maand alleen een optelling: hoeveel mensen elke functie openden. Uitzetten wist wat er staat.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { alleOnderdelen } from "../gebruik/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { registreerVertrek } from "../vertrek/index.js";
import { DEEL, FUNCTIES, kent, maandVan, type Verslag } from "./lijst.js";

export const CIJFERS_FEATURE = "gebruikscijfers-v1";
const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(CIJFERS_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
registreerVertrek({ id: "gebruikscijfers", naam: "Gebruikscijfers", tabellen: ["gebruikscijfers"], eigen: true });

const sleutel = (userId: number) => `gebruikscijfers:${userId}`;
export const meetMee = (userId: number) => getSetting(sleutel(userId)) === "1";
/** Een onderdeel dat voor één cloud gemaakt is, telt nooit mee: de naam alleen al kan iets over iemand zeggen. */
const naamVan = (id: string) => (Object.hasOwn(FUNCTIES, id) ? FUNCTIES[id] : DEEL.test(id) ? alleOnderdelen().find((o) => `deel-${o.id}` === id && o.label !== "prive")?.naam : undefined);

export function gebruikscijferRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const stand = (me: number, req: FastifyRequest, nu = Date.now()) => { const t = (naam: string) => vertaalBericht(taalVan(req), naam, { los: true }); return {
    aan: meetMee(me), maand: maandVan(nu), aanbieder: !!getSetting("dienst_report"), reden: dicht(),
    gemeten: (db.prepare("SELECT functie FROM gebruikscijfers WHERE user_id = ? AND maand = ? ORDER BY functie").pluck().all(me, maandVan(nu)) as string[]).map((id) => t(naamVan(id) ?? id)),
    kan: [...Object.values(FUNCTIES), ...alleOnderdelen().filter((o) => o.scherm && o.label !== "prive").map((o) => o.naam)].map(t),
  }; };
  app.get("/api/gebruikscijfers", async (req) => stand(uid(req), req));
  app.put<{ Body: { aan: boolean } }>("/api/gebruikscijfers", { schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req, reply) => {
    const me = uid(req), why = req.body.aan ? dicht() : null;
    if (why) return reply.code(409).send({ error: why });
    db.transaction(() => {
      setSetting(sleutel(me), req.body.aan ? "1" : "");
      if (!req.body.aan) db.prepare("DELETE FROM gebruikscijfers WHERE user_id = ?").run(me);
    })();
    return stand(me, req);
  });
  /** De webapp meldt een functie hooguit één keer per keer openen van de app; wat er al staat verandert niet. */
  app.post<{ Body: { functie: string } }>("/api/gebruikscijfers", { schema: { body: object({ functie: string(40) }, ["functie"]) } }, async (req) => {
    const me = uid(req), f = req.body.functie;
    if (!meetMee(me) || dicht() || !naamVan(f)) return { ok: true };
    db.prepare("DELETE FROM gebruikscijfers WHERE user_id = ? AND maand < ?").run(me, maandVan(Date.now() - 62 * 86400_000));
    db.prepare("INSERT OR IGNORE INTO gebruikscijfers (user_id, maand, functie) VALUES (?,?,?)").run(me, maandVan(Date.now()), f);
    return { ok: true };
  });
}

/** De optelling van een afgelopen maand die nog niet weg is; null = er is niets te versturen. */
export function verslag(nu = Date.now()): Verslag | null {
  const maand = db.prepare("SELECT MIN(maand) FROM gebruikscijfers WHERE maand < ?").pluck().get(maandVan(nu)) as string | null;
  if (!maand) return null;
  const rijen = db.prepare("SELECT functie, COUNT(*) AS n FROM gebruikscijfers WHERE maand = ? GROUP BY functie").all(maand) as { functie: string; n: number }[];
  return { maand, mensen: db.prepare("SELECT COUNT(DISTINCT user_id) FROM gebruikscijfers WHERE maand = ?").pluck().get(maand) as number, functies: Object.fromEntries(rijen.filter((r) => kent(r.functie)).map((r) => [r.functie, r.n])) };
}
/**
 * Verstuurt een afgelopen maand en wist hem daarna. Zonder aanbieder gaat er niets weg en vervalt de maand gewoon. Komt er geen antwoord,
 * dan vervalt hij ook: liever een maand missen dan iemand dubbel tellen. Alleen bij een duidelijk nee proberen we het later nog eens.
 */
export async function verstuurVerslag(stuur: ((v: Verslag) => Promise<number>) | null, nu = Date.now()) {
  if (dicht()) return;
  const v = verslag(nu); if (!v) return;
  const oud = v.maand < maandVan(nu - 62 * 86400_000);
  let status = 0;
  if (stuur && !oud) { try { status = await stuur(v); } catch { /* geen antwoord */ } }
  if (status < 400 || oud) db.prepare("DELETE FROM gebruikscijfers WHERE maand = ?").run(v.maand);
}
