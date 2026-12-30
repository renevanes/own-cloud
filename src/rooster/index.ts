/**
 * Een rooster voor het team (scherm: web/uitbreidingen/rooster.js). Wie een groep beheert zet de diensten, en deelt een week als die klaar is.
 * Verlof en ziekte komen uit Team (src/team): de planner ziet het bij de dienst, de rest ziet alleen dat iemand er niet is. Je eigen diensten
 * staan in je agenda. We houden niets tegen en rekenen geen loon uit.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { integer, object } from "../apiContract.js";
import { roosterDagen } from "../bewaren.js";
import { heeftVanzelf, stopVanzelf, volgVanzelf, werkBij } from "../calendar/volgen.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { ledenVan } from "../groepen/index.js";
import { onderdeelAan, registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { fout, mensen, naam, rooster as inTeam } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { DEEL, dienstenVan, gedeeldTussen, kort, leden, maandag, mijnRoosters, netto, nietVan, plus, raakt, regels, ROOSTER_FEATURE, roosterDicht, teMaken, verzoekenBij, zetRegels, type Gedeeld, type Regels } from "./basis.js";
import { agendaRonde } from "./agenda.js";
import { wegTussen } from "./letop.js";
import { dagSoort, planRoutes } from "./plan.js";
import { ruilRoutes, teBeslissen } from "./ruilen.js";
import { urenRoutes } from "./uren.js";
import { dagen } from "./week.js";

FEATURES.push(ROOSTER_FEATURE);
registreerOnderdeel({ id: DEEL, naam: "Rooster", uitleg: "Wie wanneer werkt, met verlof erin. Diensten staan ook in ieders agenda.", voor: ["bedrijf"], icoon: "agenda", scherm: true,
  kan: ["Diensten plannen en delen met het team", "Zien wie verlof heeft of niet kan", "Een dienst laten overnemen"],
  gegevens: "Alles blijft in je eigen cloud.",
});
/** Wat nog komt wordt een open dienst. Wat geweest is blijft staan met alleen een naam: uren moet een werkgever een jaar kunnen laten zien. */
registreerVertrek({ id: DEEL, naam: "Rooster", eigen: true, tabellen: ["rooster_niet", "rooster_mens"], wissen: (wie) => {
  const vandaag = dagHier();
  db.prepare("DELETE FROM rooster_verzoek WHERE van = ? OR naar = ? OR dienst_id IN (SELECT id FROM diensten WHERE rooster = ?)").run(wie, wie, wie);
  db.prepare("UPDATE diensten SET user_id = NULL, naam = CASE WHEN dag < ? THEN ? ELSE '' END WHERE user_id = ?").run(vandaag, naam(wie), wie); db.prepare("UPDATE rooster_plan SET user_id = NULL WHERE user_id = ?").run(wie);
  for (const t of ["diensten", "rooster_plan"]) db.prepare(`DELETE FROM ${t} WHERE rooster = ?`).run(wie); // een groep die verdwijnt
} });

/** Team laat zien wie er vandaag werkt, en bij een verlofaanvraag of iemand dan is ingeroosterd. */
const aan = () => onderdeelAan(DEEL) && !roosterDicht();
inTeam.tel = (wie, van, tot) => (aan() ? dienstenVan(wie, van, tot).length : 0);
inTeam.dag = (dag) => { const uit = new Map<number, { begin: number; eind: number }>(); if (aan() && regels().zien === "team") for (const d of db.prepare("SELECT * FROM diensten WHERE dag = ? AND user_id IS NOT NULL ORDER BY begin").all(dag) as Gedeeld[]) { const er = uit.get(d.user_id!); uit.set(d.user_id!, er ? { begin: er.begin, eind: Math.max(er.eind, d.eind) } : { begin: d.begin, eind: d.eind }); } return uit; };

/** Oude roosters weg, na de tijd die bij Regels staat. */
export async function roosterRonde(nu = Date.now()) {
  if (roosterDicht()) return; if (aan()) await agendaRonde(); const n = roosterDagen(); if (!n) return; const grens = plus(dagHier(nu), -n);
  for (const t of ["diensten", "rooster_plan"]) db.prepare(`DELETE FROM ${t} WHERE dag < ?`).run(grens);
  db.prepare("DELETE FROM rooster_verzoek WHERE dienst_id NOT IN (SELECT id FROM diensten)").run(); db.prepare("DELETE FROM rooster_niet WHERE dag < ?").run(plus(dagHier(nu), -31));
}

export async function roosterRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (_req, reply) => { const why = roosterDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });

  /** Mijn diensten, wat er vrij is, en wat er op mij wacht. */
  app.get("/api/rooster", async (req) => {
    const ik = uid(req), vandaag = dagHier(), ma = maandag(vandaag), r = regels(), mijn = dienstenVan(ik, vandaag, "9999").slice(0, 100), maak = teMaken(ik), bij = mijnRoosters(ik), namen = new Map(mensen().map((m) => [m.id, m.naam])), beslis = maak.length ? teBeslissen(ik) : [], groepen = new Map(bij.filter(Boolean).map((r) => [r, new Set(ledenVan(r).map((l) => l.id))]));
    const weg = maak.length ? wegTussen(vandaag, plus(vandaag, 14)).filter((a) => a.stand === "goed" && !a.half) : [], botsing = (d: Gedeeld) => weg.some((a) => a.user_id === d.user_id && a.van <= d.dag && a.tot >= d.dag), nu = weg.length ? (db.prepare("SELECT * FROM diensten WHERE user_id IS NOT NULL AND dag BETWEEN ? AND ? ORDER BY dag, begin").all(vandaag, plus(vandaag, 14)) as Gedeeld[]).filter((d) => maak.some((m) => m.id === d.rooster) && botsing(d)) : [];
    const vrij = r.ruilen === "uit" ? [] : (db.prepare(`SELECT d.* FROM diensten d WHERE d.dag >= ? AND (d.user_id IS NULL OR (d.user_id <> ? AND EXISTS (SELECT 1 FROM rooster_verzoek v WHERE v.dienst_id = d.id AND v.stand = 'zoekt' AND (v.naar IS NULL OR v.naar = ?)))) ORDER BY d.dag, d.begin LIMIT 200`).all(vandaag, ik, ik) as Gedeeld[]).filter((d) => bij.includes(d.rooster));
    const uren = (van: string) => dienstenVan(ik, van, plus(van, 6)).reduce((n, d) => n + netto(d), 0);
    return { vandaag, eigenaar: ik === OWNER_ID, regels: r, maak, laatst: maak.length ? (db.prepare("SELECT rooster FROM rooster_plan GROUP BY rooster ORDER BY MAX(gewijzigd) DESC").pluck().all() as number[]).find((x) => maak.some((m) => m.id === x)) ?? maak[0].id : null, uren: { deze: uren(ma), volgende: uren(plus(ma, 7)) }, agenda: heeftVanzelf(ik, "rooster") !== undefined,
      mijn: mijn.map((d) => { const v = verzoekenBij(d.id), z = v.find((x) => x.stand === "zoekt"); return { ...kort(d), zoekt: z ? { aan: z.naar === null ? null : namen.get(z.naar) ?? naam(z.naar) } : null, wil: v.filter((x) => x.stand === "wacht").map((x) => naam(x.naar!)) }; }),
      vrij: vrij.map((d) => ({ ...kort(d), van: d.user_id === null ? null : naam(d.user_id), gevraagd: verzoekenBij(d.id).some((x) => x.stand === "wacht" && x.naar === ik), past: !mijn.some((x) => raakt(x, d)) })),
      collegas: r.ruilen === "uit" ? [] : [...namen].filter(([id]) => id !== ik).map(([id, n]) => ({ id, naam: n, roosters: bij.filter((r) => !r || groepen.get(r)!.has(id)) })), niet: nietVan(ik).map(({ id, weekdag, dag, begin, eind }) => ({ id, weekdag, dag, begin, eind })),
      beslis: beslis.map((v) => ({ id: v.id, rooster: v.rooster, dag: v.dag, begin: v.begin, eind: v.eind, taak: v.taak, van: v.van === null ? null : naam(v.van), naar: naam(v.naar!) })), botst: nu.map((d) => ({ ...kort(d), naam: naam(d.user_id!) })) };
  });

  /** Het hele team in een week, zoals het gedeeld is. */
  app.get<{ Querystring: { week: string } }>("/api/rooster/week", { schema: { querystring: object({ week: dagSoort }, ["week"]) } }, async (req) => {
    const ik = uid(req), week = maandag(req.query.week), tot = plus(week, 6), alleen = regels().zien === "eigen" && !teMaken(ik).length, bij = [...new Set([...mijnRoosters(ik), ...teMaken(ik).map((r) => r.id)])], namen = new Map(teMaken(ik).concat(bij.map((id) => ({ id, naam: id ? naam(id) : "" }))).map((r) => [r.id, r.naam]));
    const l = bij.flatMap((r) => gedeeldTussen(r, week, tot)).filter((d) => !alleen || d.user_id === ik).sort((a, b) => a.dag.localeCompare(b.dag) || a.begin - b.begin), ids = new Set(l.map((d) => d.user_id).filter((id): id is number => id !== null)), er = alleen ? [] : [...new Map(bij.filter((r) => r || l.some((d) => !d.rooster)).flatMap(leden).map((m) => [m.id, m])).values()];
    return { week, dagen: dagen(ik, week), diensten: l.map(kort), roosters: bij.filter((r) => l.some((d) => d.rooster === r)).map((id) => ({ id, naam: namen.get(id) ?? "" })), mensen: [...er, ...[...ids].filter((id) => !er.some((m) => m.id === id)).map((id) => ({ id, naam: naam(id) }))].map((m) => ({ ...m, ik: m.id === ik })),
      weg: alleen ? [] : wegTussen(week, tot).filter((a) => a.stand === "goed" && !a.half && er.some((m) => m.id === a.user_id)).map((a) => ({ wie: a.user_id, van: a.van, tot: a.tot })) };
  });

  app.put<{ Body: Partial<Regels> }>("/api/rooster/regels", { preHandler: requireOwner, schema: { body: object({ ruilen: { enum: ["akkoord", "vrij", "uit"] }, zien: { enum: ["team", "eigen"] } }) } }, async (req) => zetRegels(req.body));
  app.put<{ Body: { aan: boolean } }>("/api/rooster/agenda", { schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req) => { const ik = uid(req); if (req.body.aan) { const id = volgVanzelf(ik, "rooster", true); if (id) await werkBij(id); } else stopVanzelf(ik, "rooster"); return { aan: heeftVanzelf(ik, "rooster") !== undefined }; });

  /** Wanneer je niet kunt. De planner ziet het; een reden vragen we niet. */
  app.post<{ Body: { weekdag?: number; dag?: string; begin?: number; eind?: number } }>("/api/rooster/niet", { schema: { body: object({ weekdag: integer(1, 7), dag: dagSoort, begin: integer(0, 1439), eind: integer(1, 1440) }) } }, async (req) => {
    const ik = uid(req), b = req.body, begin = b.begin ?? 0, eind = b.eind ?? 1440; if (!b.weekdag === !b.dag) throw fout(400, "Kies een dag"); if (eind <= begin) throw fout(400, "Het einde ligt voor het begin");
    if (nietVan(ik).length >= 100) throw fout(400, "Er staan te veel dagen. Haal er eerst een paar weg.");
    if (!nietVan(ik).some((n) => n.weekdag === (b.weekdag ?? null) && n.dag === (b.dag ?? null) && n.begin === begin && n.eind === eind)) db.prepare("INSERT INTO rooster_niet (id,user_id,weekdag,dag,begin,eind,gemaakt) VALUES (?,?,?,?,?,?,?)").run(crypto.randomUUID(), ik, b.weekdag ?? null, b.dag ?? null, begin, eind, Date.now());
    return { niet: nietVan(ik) };
  });
  app.delete<{ Params: { id: string } }>("/api/rooster/niet/:id", async (req) => { const ik = uid(req); db.prepare("DELETE FROM rooster_niet WHERE id = ? AND user_id = ?").run(req.params.id, ik); return { niet: nietVan(ik) }; });

  planRoutes(app); ruilRoutes(app); urenRoutes(app);
}
