/** Het scherm Gezin: de week van iedereen bij elkaar, wie er jarig is, en wat er vandaag nog moet. De delen zelf staan ernaast. */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { db } from "../db.js";
import { DAG_PATROON, dagVan, gezinSetup, thuis, thuisVan, gezinnenVan } from "./basis.js";
import { kindRoutes, openVragen } from "./kinderen.js";
import { boodschapRoutes, openstaand } from "./boodschappen.js";
import { etenRoutes } from "./eten.js";
import { klusjesOp, klusRoutes, saldoVan } from "./klusjes.js";
import { feesten, weekVan } from "./week.js";
import { keukenPagina, keukenRoutes } from "./keuken.js";
import { overzichtRoutes } from "./overzicht.js";
import { briefjes, prikbordRoutes } from "./prikbord.js";
import "./zoeken.js";
import { regelsVan } from "./stil.js";

export async function gezinRoutes(app: FastifyInstance) {
  await app.register(async (s) => {
    gezinSetup(s);
    s.get<{ Querystring: { van?: string } }>("/api/gezin", { schema: { querystring: object({ van: DAG_PATROON, gezin: string(20) }) } }, async (req) => {
      const t = thuisVan(req), vandaag = dagVan(), van = req.query.van ?? vandaag;
      if (!t) return { gezin: null };
      return {
        gezin: { id: t.id, naam: t.naam }, gezinnen: gezinnenVan(t.ik).map((g) => ({ id: g.id, naam: g.naam })), ik: t.ik, ouder: t.ouder, leden: t.leden, vandaag, dagen: weekVan(t, van),
        jarig: feesten(t.ik, vandaag), boodschappen: openstaand(t.id), klusjes: klusjesOp(t, vandaag).filter((k) => !k.klaar), briefjes: briefjes(t, 2), saldo: t.ouder ? null : saldoVan(t.id, t.ik),
        vragen: openVragen(t), afspraken: !!regelsVan(t.ik),
        wacht: t.ouder ? db.prepare("SELECT COUNT(*) FROM klus_gedaan WHERE user_id=? AND goed=0").pluck().get(t.id) as number : 0,
      };
    });
    /** Alleen nog de week, bij het bladeren. */
    s.get<{ Querystring: { van: string } }>("/api/gezin/week", { schema: { querystring: object({ van: DAG_PATROON, gezin: string(20) }, ["van"]) } }, async (req) => weekVan(thuis(req), req.query.van));
  });
  for (const r of [boodschapRoutes, etenRoutes, klusRoutes, prikbordRoutes, kindRoutes, overzichtRoutes, keukenRoutes]) await app.register(async (s) => r(s));
  await app.register(keukenPagina);
}
