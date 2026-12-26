/**
 * Je jaar: wat er binnenkwam en eruit ging, wat elke klant opleverde, en wat je nog moet nakijken voordat je het jaar afsluit.
 * Alles wordt telkens uitgerekend; er is geen eigen opslag. Winst is hier omzet min kosten: afschrijven, privégebruik en aftrekposten doet je boekhouding.
 */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object } from "../apiContract.js";
import { db } from "../db.js";
import { hier, maakt, moetZaak } from "../omgevingen/zaken.js";
import { OPEN_UREN, werkSetup } from "../werk/basis.js";
import { btwOverzicht } from "./btw.js";

/** Een creditfactuur telt af. */
const plus = (t: string) => `${t}.excl*(1-2*(${t}.soort='credit'))`;
export function jaarOverzicht(me: number, jaar: number, vandaag: string) {
  const van = `${jaar}-01-01`, tot = `${jaar}-12-31`, een = (sql: string) => db.prepare(sql).pluck().get(me, van, tot) as number;
  const omzet = een(`SELECT COALESCE(SUM(${plus("facturen")}),0) FROM facturen WHERE user_id = ? AND definitief IS NOT NULL AND datum BETWEEN ? AND ?${hier(me, "maker", "maker")}`);
  // Btw op eten en drinken krijg je niet terug, dus die hoort bij de kosten.
  const kosten = een(`SELECT COALESCE(SUM(incl - CASE WHEN categorie = 'eten' THEN 0 ELSE COALESCE(btw,0) END),0) FROM inkoop WHERE user_id = ? AND status = 'goed' AND valuta = 'EUR' AND datum BETWEEN ? AND ?${hier(me, "inkoop", "inkoop.id")}`);
  const klanten = new Map<string, { id: string; naam: string; omzet: number; minuten: number; dagen: number | null }>(), rij = (id: string, naam: string) => { const r = klanten.get(id) ?? { id, naam, omzet: 0, minuten: 0, dagen: null }; klanten.set(id, r); return r; };
  for (const r of db.prepare(`SELECT f.klant_id AS id, k.naam, SUM(${plus("f")}) AS n FROM facturen f JOIN klanten k ON k.id = f.klant_id WHERE f.user_id = ? AND f.definitief IS NOT NULL AND f.datum BETWEEN ? AND ?${hier(me, "maker", "f.maker")} GROUP BY f.klant_id`).all(me, van, tot) as { id: string; naam: string; n: number }[]) rij(r.id, r.naam).omzet = r.n;
  for (const r of db.prepare(`SELECT u.klant_id AS id, k.naam, SUM(u.minuten) AS n FROM uren u JOIN klanten k ON k.id = u.klant_id WHERE u.user_id = ? AND u.dag BETWEEN ? AND ?${hier(me, "uur", "u.id", "u.klant_id")} GROUP BY u.klant_id`).all(me, van, tot) as { id: string; naam: string; n: number }[]) rij(r.id, r.naam).minuten = r.n;
  // Hoe snel betaalt hij: van de factuurdatum tot de laatste betaling, bij facturen die helemaal betaald zijn.
  for (const r of db.prepare(`SELECT klant_id AS id, AVG(julianday(laatst) - julianday(datum)) AS n FROM (SELECT f.klant_id, f.datum, f.incl, MAX(b.dag) AS laatst, SUM(b.bedrag) AS betaald FROM facturen f JOIN factuur_betalingen b ON b.factuur_id = f.id
    WHERE f.user_id = ? AND f.soort = 'factuur' AND f.datum BETWEEN ? AND ?${hier(me, "maker", "f.maker")} GROUP BY f.id) WHERE betaald >= incl GROUP BY klant_id`).all(me, van, tot) as { id: string; n: number }[]) { const k = klanten.get(r.id); if (k) k.dagen = Math.max(0, Math.round(r.n)); }

  // Een nummer dat ontbreekt tussen het eerste en het laatste van dit jaar: de Belastingdienst vraagt daarnaar.
  const gaten = (db.prepare("SELECT MAX(volg) - MIN(volg) + 1 - COUNT(DISTINCT volg) AS n FROM facturen WHERE maker = ? AND definitief IS NOT NULL AND volg IS NOT NULL AND datum BETWEEN ? AND ? GROUP BY reeks").pluck().all(maakt(me), van, tot) as number[]).reduce((a, b) => a + b, 0);
  const uren = een(`SELECT COALESCE(SUM(minuten),0) FROM uren WHERE user_id = ? AND klant_id IS NOT NULL AND dag BETWEEN ? AND ? AND ${OPEN_UREN}${hier(me, "uur", "uren.id", "uren.klant_id")}`);
  const btw = [1, 2, 3, 4].filter((k) => { const b = btwOverzicht(me, jaar, k); return !b.kor && b.tot < vandaag && b.vakken.length && !b.gedaan; });
  return { jaar, omzet, kosten, winst: omzet - kosten, klaar: vandaag > tot,
    klanten: [...klanten.values()].sort((a, b) => b.omzet - a.omzet || b.minuten - a.minuten).map((k) => ({ ...k, uurtarief: k.minuten && k.omzet > 0 ? Math.round((k.omzet * 60) / k.minuten) : null })),
    let: { gaten, uren, btw, concepten: een(`SELECT COUNT(*) FROM facturen WHERE user_id = ? AND definitief IS NULL AND COALESCE(datum, tot) BETWEEN ? AND ?${hier(me, "maker", "maker")}`), nakijken: een(`SELECT COUNT(*) FROM inkoop WHERE user_id = ? AND status = 'nieuw' AND datum BETWEEN ? AND ?${hier(me, "inkoop", "inkoop.id")}`),
      munt: een(`SELECT COUNT(*) FROM inkoop WHERE user_id = ? AND status = 'goed' AND valuta <> 'EUR' AND datum BETWEEN ? AND ?${hier(me, "inkoop", "inkoop.id")}`) } };
}

export function jaarRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.get<{ Querystring: { jaar?: number; vandaag: string } }>("/api/geld/jaar", { schema: { querystring: object({ jaar: integer(2000, 2100), vandaag: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" } }, ["vandaag"]) } }, async (req) => {
    moetZaak(uid(req)); const { vandaag } = req.query, nu = Number(vandaag.slice(0, 4));
    // Tot en met maart gaat het meestal nog over het jaar dat net voorbij is.
    const oud = !req.query.jaar && Number(vandaag.slice(5, 7)) <= 3 ? jaarOverzicht(uid(req), nu - 1, vandaag) : null;
    return oud && (oud.omzet || oud.kosten || oud.klanten.length) ? oud : jaarOverzicht(uid(req), req.query.jaar ?? nu, vandaag);
  });
}
