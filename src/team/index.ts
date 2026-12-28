/**
 * Het team: wie er vandaag is, akkoord vragen op een bestand, mededelingen, verlof, en lijstjes voor in en uit dienst. Hoort bij een
 * bedrijf en is voor elk ander gebruik zelf aan te zetten. Het scherm is web/uitbreidingen/team.js.
 *
 * De eigenaar ziet hier niets van iemands mail, agenda of bestanden: alleen wat diegene zelf laat zien, en wat hij aan die persoon uitdeelde.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { bezetNu } from "../calendar/samen.js";
import { db } from "../db.js";
import { registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { alleGroepen, groepenVan } from "../groepen/index.js";
import { checkZone, today } from "../taken/store.js";
import { OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { afwezigRoutes, afwezigTussen, teBeslissen } from "./afwezig.js";
import { akkoordRoutes, openAkkoorden } from "./akkoord.js";
import { lijstjesRoutes } from "./lijstjes.js";
import { mededelingRoutes, openMededelingen } from "./mededelingen.js";
import { vrijeDagenRoutes } from "./vrijedagen.js";
import { beheerdeGroepen, DEEL, leidt, magBeslissen, mensen, rooster, teamDicht } from "./mensen.js";

registreerOnderdeel({ id: DEEL, naam: "Team", uitleg: "Wie er is, verlof, mededelingen en akkoord vragen op een bestand.", voor: ["bedrijf"], icoon: "personen", scherm: true,
  kan: ["Zien wie er vandaag is", "Verlof aanvragen en goedkeuren", "Akkoord vragen op een bestand"],
  gegevens: "Alles blijft in je eigen cloud.",
});
registreerVertrek({ id: "team", naam: "Mededelingen en vragen om akkoord", tabellen: ["mededelingen", "akkoorden"], wissen: (wie) => {
  db.prepare("DELETE FROM akkoord_wie WHERE akkoord_id IN (SELECT id FROM akkoorden WHERE user_id = ?)").run(wie);
  db.prepare("DELETE FROM mededeling_gelezen WHERE mededeling_id IN (SELECT id FROM mededelingen WHERE user_id = ?)").run(wie);
} });
registreerVertrek({ id: "team-eigen", naam: "Verlof en antwoorden", eigen: true, tabellen: ["afwezig", "verlof_recht", "akkoord_wie", "mededeling_gelezen"] });

export async function teamRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : teamDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });

  app.get<{ Querystring: { tz?: string } }>("/api/team", { schema: { querystring: object({ tz: string(60) }) } }, async (req) => {
    const ik = uid(req), tz = checkZone(req.query.tz || "Europe/Amsterdam"), vandaag = today(tz), nu = Date.now(), weg = afwezigTussen(vandaag, vandaag), werkt = rooster.dag(vandaag);
    // Alleen taken die in een lijst van jou staan of die jij uitdeelde.
    const taken = new Map((db.prepare(`SELECT k.wie, COUNT(*) AS open, SUM(t.due < ?) AS laat FROM taak_team k JOIN tasks t ON t.id = k.task_id
      WHERE (t.user_id = ? OR k.door = ?) AND k.wie IS NOT NULL AND t.done_at IS NULL AND t.deleted_at IS NULL GROUP BY k.wie`).all(vandaag, ik, ik) as { wie: number; open: number; laat: number }[]).map((t) => [t.wie, t]));
    return {
      leidt: leidt(ik), eigenaar: ik === OWNER_ID, groepen: (ik === OWNER_ID ? alleGroepen() : groepenVan(ik)).map((g) => ({ id: g.id, naam: g.naam, beheer: ik === OWNER_ID || beheerdeGroepen(ik).includes(g.id) })),
      open: { akkoord: openAkkoorden(ik), mededelingen: openMededelingen(ik), verlof: teBeslissen(ik).length },
      mensen: mensen().map((m) => {
        const a = weg.filter((x) => x.user_id === m.id), heel = a.find((x) => !x.half) ?? a[0], t = taken.get(m.id), mag = m.id === ik || magBeslissen(ik, m.id);
        return { ...m, ik: m.id === ik, groepen: groepenVan(m.id).map((g) => g.id), weg: heel ? { half: !!heel.half, tot: heel.tot, ...(mag ? { soort: heel.soort } : {}) } : null,
          werkt: werkt.get(m.id) ?? null, bezetTot: heel && !heel.half ? null : bezetNu(m.id, nu, tz), taken: t ? { open: t.open, laat: t.laat ?? 0 } : null };
      }),
    };
  });
  /** Wie er de komende weken niet zijn. */
  app.get<{ Querystring: { van: string; tot: string } }>("/api/team/afwezig", { schema: { querystring: object({ van: string(10), tot: string(10) }, ["van", "tot"]) } }, async (req) => {
    const ik = uid(req), er = new Map(mensen().map((m) => [m.id, m.naam]));
    return { items: afwezigTussen(req.query.van, req.query.tot).filter((a) => er.has(a.user_id)).slice(0, 500).map((a) => ({ wie: { id: a.user_id, naam: er.get(a.user_id)! }, van: a.van, tot: a.tot, half: !!a.half, ...(a.user_id === ik || magBeslissen(ik, a.user_id) ? { soort: a.soort } : {}) })) };
  });
  akkoordRoutes(app); mededelingRoutes(app); afwezigRoutes(app); lijstjesRoutes(app); vrijeDagenRoutes(app);
}
