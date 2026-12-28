/** Hoeveel iemand is ingeroosterd in een maand, voor jezelf of voor wie het rooster maakt. Geen salaris: alleen de uren, om door te geven. */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object } from "../apiContract.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { formatDay } from "../taken/store.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { fout, naam } from "../team/mensen.js";
import { werkdagen, type Afwezig } from "../team/afwezig.js";
import { csv } from "../werk/basis.js";
import { gedeeldTussen, leden, magPlannen, netto, type Gedeeld } from "./basis.js";

const einde = (maand: string) => { const [j, m] = maand.split("-").map(Number); return formatDay(Date.UTC(j, m, 0)); };
const klok = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
function maandVan(ik: number, rooster: number, maand: string) {
  const van = `${maand}-01`, tot = einde(maand), plant = magPlannen(ik, rooster), alles = gedeeldTussen(rooster, van, tot).filter((d) => (plant ? d.user_id !== null || d.naam : d.user_id === ik)), per = new Map<string, Gedeeld[]>();
  for (const d of alles) { const wie = d.user_id === null ? d.naam : String(d.user_id); per.set(wie, [...(per.get(wie) ?? []), d]); }
  if (plant) for (const m of leden(rooster)) if (!per.has(String(m.id))) per.set(String(m.id), []);
  const weg = db.prepare("SELECT * FROM afwezig WHERE stand = 'goed' AND van <= ? AND tot >= ?").all(tot, van) as Afwezig[], j = Number(maand.slice(0, 4));
  const dagen = (id: number, soort: string) => weg.filter((a) => a.user_id === id && a.soort === soort).reduce((n, a) => n + werkdagen({ van: a.van > van ? a.van : van, tot: a.tot < tot ? a.tot : tot, half: a.half }, j), 0);
  return { van, tot, plant, mensen: [...per].map(([wie, l]) => { const id = l.length ? l[0].user_id : Number(wie); return { id, naam: id === null ? wie : naam(id), ik: id === ik, diensten: l.length, uren: l.reduce((n, d) => n + netto(d), 0), verlof: id === null ? 0 : dagen(id, "verlof"), ziek: id === null ? 0 : dagen(id, "ziek"), rijen: l }; })
    .filter((m) => plant || m.ik).sort((a, b) => a.naam.localeCompare(b.naam, "nl")) };
}
export function urenRoutes(app: FastifyInstance) {
  const vraag = object({ maand: { type: "string", pattern: "^20\\d{2}-(0[1-9]|1[0-2])$" }, rooster: integer(0) }, ["rooster"]);
  type Vraag = { Querystring: { maand?: string; rooster: number } };
  app.get<Vraag>("/api/rooster/uren", { schema: { querystring: vraag } }, async (req) => { const maand = req.query.maand ?? dagHier().slice(0, 7), r = maandVan(uid(req), req.query.rooster, maand); return { maand, plant: r.plant, mensen: r.mensen.map(({ rijen: _, ...m }) => m) }; });
  /** Per dienst een regel, en per persoon de dagen verlof en ziekte: daar kan een salariskantoor mee verder. */
  app.get<Vraag>("/api/rooster/uren.csv", { schema: { querystring: vraag } }, async (req, reply) => {
    const ik = uid(req), maand = req.query.maand ?? dagHier().slice(0, 7), r = maandVan(ik, req.query.rooster, maand), t = (s: string) => vertaalBericht(taalVoor(ik), s, { los: true }); if (!r.mensen.length) throw fout(404, "In deze maand staat niets");
    const uur = (m: number) => Math.round((m / 60) * 100) / 100;
    reply.header("Content-Type", "text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="${t("Rooster").toLowerCase()}-${maand}.csv"`);
    return csv([[t("Naam"), t("Soort"), t("Datum"), t("Van"), t("Tot"), t("Pauze (minuten)"), t("Uren"), t("Dagen"), t("Taak")], ...r.mensen.flatMap((m) => [
      ...m.rijen.map((d) => [m.naam, t("Werk"), d.dag, klok(d.begin), klok(d.eind), d.pauze, uur(netto(d)), "", d.taak]), ...(m.verlof ? [[m.naam, t("Verlof"), maand, "", "", "", "", m.verlof, ""]] : []), ...(m.ziek ? [[m.naam, t("Ziek"), maand, "", "", "", "", m.ziek, ""]] : []),
      [m.naam, t("Totaal"), maand, "", "", "", uur(m.uren), "", ""]])]);
  });
}
