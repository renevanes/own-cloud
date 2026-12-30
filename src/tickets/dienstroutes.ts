/** De storingsdienst op het scherm: wie er nu dienst heeft, de komende beurten, een beurt overnemen, en wat de eigenaar per loket regelt. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { db } from "../db.js";
import { beheertGroep } from "../groepen/index.js";
import { meld } from "../meldingen/index.js";
import { bewaar, keuze, lees } from "../meldingen/instellingen.js";
import { soort } from "../meldingen/soorten.js";
import { OWNER_ID } from "../users.js";
import { behandelaars, DEEL, fout, loket, loketten, naam, wieIs, zitAchter, type Loket } from "./basis.js";
import { agendaBij, oproepAgendaAan, zetOproepAgenda } from "./dienstagenda.js";
import { beurtBegin, beurten, dienstDicht, diensten, dienstVan, gaatAf, isWeg, letOp, luistert, nuDienst, VERDER, vooraan, type Dienst } from "./dienst.js";

const DAG = 864e5, STRAKS = 8;
/** Voor de rest van Tickets: wie er nu dienst heeft bij de loketten waar iemand achter zit, en bij welke loketten een storing met haast nu meteen iemand oproept. */
export const dienstStand = (ik: number, nu = Date.now()) => (dienstDicht() ? { dienst: [], roept: [] } : {
  dienst: diensten().filter(({ l }) => zitAchter(ik, l)).map(({ l, d }) => { const b = nuDienst(l, d, nu); return { loket: l.id, naam: l.naam, wie: b?.wie == null ? null : wieIs(b.wie), tot: b?.tot ?? null }; }),
  roept: diensten().filter(({ d }) => luistert(d, nu)).map(({ l, d }) => ({ loket: l.id, vanaf: d.vanaf })),
});
/** Een ander dienst geven doet wie de groep beheert, of de eigenaar. Zelf iets overnemen mag iedereen achter het loket. */
const magPlannen = (ik: number, l: Loket) => ik === OWNER_ID || (l.groep_id !== null && beheertGroep(l.groep_id, ik));
const ziet = (ik: number, l: Loket) => ik === OWNER_ID || zitAchter(ik, l);

export function dienstRoutes(app: FastifyInstance, id: (req: FastifyRequest) => number) {
  const klaar = async () => { const why = dienstDicht(); if (why) throw fout(503, why); };
  const van = (ik: number, nr: number) => { const l = loket(nr), d = dienstVan(nr); if (!l || l.weg || !d?.aan || !ziet(ik, l)) throw fout(404, "Bij dit loket is geen storingsdienst"); return { l, d }; };
  const telefoon = (ik: number) => keuze(lees(ik), soort("team.oproep")!).telefoon;
  const beeld = (ik: number, l: Loket, d: Dienst, nu: number) => {
    const b = beurten(l, d, nu, nu + (d.elke === "dag" ? 15 : 85) * DAG).slice(0, STRAKS), achter = zitAchter(ik, l);
    return { loket: l.id, naam: l.naam, mijn: achter, plannen: magPlannen(ik, l), wanneer: d.wanneer, vanaf: d.vanaf, verder: d.verder, luistert: luistert(d, nu), beurten: b.map((x) => ({ van: x.van, tot: x.tot, wie: x.wie === null ? null : wieIs(x.wie), over: x.over, weg: isWeg(x) })),
      mensen: behandelaars(l).map(wieIs), stil: d.mensen.filter((w) => w !== ik && !gaatAf(w)).map(naam).filter(Boolean), let: letOp(d.mensen, nu).filter((x) => magPlannen(ik, l) || x.wie === ik).map((x) => ({ ...x, naam: naam(x.wie) })),
      oproepen: achter ? (db.prepare("SELECT o.ticket_id AS ticket, t.titel, MAX(o.tijd) AS tijd, COUNT(*) AS n, t.wie, t.stand FROM ticket_oproepen o JOIN tickets t ON t.id = o.ticket_id WHERE t.loket = ? GROUP BY o.ticket_id ORDER BY tijd DESC LIMIT 5").all(l.id) as { ticket: number; titel: string; tijd: number; n: number; wie: number | null; stand: string }[]).map((o) => ({ ...o, wie: o.wie === null ? null : wieIs(o.wie) })) : [] };
  };
  const alles = (ik: number) => { const nu = Date.now(); return { diensten: dienstDicht() ? [] : diensten().filter(({ l }) => ziet(ik, l)).map(({ l, d }) => beeld(ik, l, d, nu)), telefoon: telefoon(ik), gaatAf: gaatAf(ik), agenda: oproepAgendaAan(ik) }; };
  app.get("/api/tickets/dienst", async (req) => alles(uid(req)));
  /** Alleen iemand zelf zet dit aan: een oproep op de telefoon, en zijn beurten in zijn agenda. */
  app.put<{ Body: { telefoon?: boolean; agenda?: boolean } }>("/api/tickets/dienst/ik", { preHandler: klaar, schema: { body: object({ telefoon: { type: "boolean" }, agenda: { type: "boolean" } }) } }, async (req) => {
    const ik = uid(req), { telefoon: t, agenda } = req.body;
    if (t !== undefined) { const i = lees(ik), was = i.soorten["team.oproep"] ?? {}; const { telefoon: _t, ...rest } = was, nu = t ? { ...rest, telefoon: true } : rest; if (Object.keys(nu).length) i.soorten["team.oproep"] = nu; else delete i.soorten["team.oproep"]; bewaar(ik, i); }
    if (agenda !== undefined) await zetOproepAgenda(ik, agenda); return alles(ik);
  });
  type Id = { Params: { id: string } };
  app.post<Id & { Body: { van: number; tot: number; wie?: number } }>("/api/tickets/loketten/:id/dienst/over", { preHandler: klaar, schema: { body: object({ van: integer(0), tot: integer(0), wie: integer(1) }, ["van", "tot"]) } }, async (req) => {
    const ik = uid(req), { l, d } = van(ik, id(req)), nu = Date.now(), wie = req.body.wie ?? ik, a = Math.max(req.body.van, nu), z = req.body.tot;
    if (wie !== ik && !magPlannen(ik, l)) throw fout(403, "Een ander dienst geven doet wie de groep beheert. Je kunt een beurt wel zelf overnemen."); if (!behandelaars(l).includes(wie)) throw fout(400, "Kies iemand die achter dit loket zit");
    if (z <= a) throw fout(400, "Het einde ligt voor het begin"); if (z - a > 60 * DAG || a > nu + 400 * DAG) throw fout(400, "Kies hooguit twee maanden tegelijk");
    const eerst = beurten(l, d, a, z), kwijt = [...new Set(eerst.map((b) => b.wie))].filter((w): w is number => w !== null && w !== wie);
    if (kwijt.length || eerst.some((b) => b.wie === null)) db.prepare("INSERT INTO ticket_dienst_over (loket, van, tot, wie, door, gemaakt) VALUES (?,?,?,?,?,?)").run(l.id, a, z, wie, ik, nu);
    for (const w of [...kwijt, wie]) if (w !== ik) meld(w, "team.dienst", { titel: w === wie ? `${naam(ik)} geeft jou storingsdienst` : `${naam(wie)} neemt storingsdienst van je over`, tekst: l.naam, link: `deel/${DEEL}/dienst`, sleutel: `dienst:${l.id}:${a}:${nu}` });
    await agendaBij([...kwijt, wie]); return alles(ik);
  });
  /** Toch niet: dan geldt weer het gewone rooster. */
  app.delete<Id>("/api/tickets/dienst/over/:id", { preHandler: klaar }, async (req) => {
    const ik = uid(req), o = db.prepare("SELECT * FROM ticket_dienst_over WHERE id = ?").get(id(req)) as { id: number; loket: number; van: number; tot: number; wie: number; door: number } | undefined; if (!o) throw fout(404, "Dit is al teruggedraaid");
    const { l, d } = van(ik, o.loket); if (o.wie !== ik && o.door !== ik && !magPlannen(ik, l)) throw fout(403, "Dit kan alleen wie het overnam, of wie de groep beheert");
    db.prepare("DELETE FROM ticket_dienst_over WHERE id = ?").run(o.id); const terug = [...new Set(beurten(l, d, Math.max(o.van, Date.now()), o.tot).map((b) => b.wie))].filter((w): w is number => w !== null && w !== ik);
    if (o.tot > Date.now()) for (const w of new Set([...terug, o.wie])) if (w !== ik) meld(w, "team.dienst", { titel: w === o.wie ? "Je hebt die storingsdienst niet meer" : "Je hebt weer gewoon storingsdienst", tekst: l.naam, link: `deel/${DEEL}/dienst`, sleutel: `dienst:terug:${o.id}` });
    await agendaBij([...terug, o.wie, ik]); return alles(ik);
  });

  // ───────── Voor de eigenaar ─────────
  app.get("/api/tickets/dienst/instellen", { preHandler: requireOwner }, async () => ({ dicht: dienstDicht(), loketten: loketten().map((l) => {
    const d = dienstVan(l.id); // wie nu dienst heeft staat bovenaan, zoals het ook bewaard wordt
    return { loket: l.id, naam: l.naam, aan: !!d?.aan, mensen: d ? vooraan(d) : [], elke: d?.elke ?? "week", dag: d?.dag ?? 1, tijd: d?.tijd ?? 540, wanneer: d?.wanneer ?? "buiten", vanaf: d?.vanaf ?? 2, verder: d?.verder ?? 15, buiten: !!(d?.buiten ?? 1), kan: behandelaars(l).map(wieIs) };
  }) }));
  app.put<Id & { Body: Pick<Dienst, "mensen" | "elke" | "dag" | "tijd" | "wanneer" | "vanaf" | "verder"> & { aan: boolean; buiten?: boolean } }>("/api/tickets/loketten/:id/dienst", { preHandler: [requireOwner, klaar], schema: { body: object({ aan: { type: "boolean" }, mensen: list(integer(1), 50), elke: { enum: ["week", "dag"] }, dag: integer(1, 7), tijd: integer(0, 1439), wanneer: { enum: ["buiten", "altijd"] }, vanaf: integer(1, 3), verder: { enum: VERDER }, buiten: { type: "boolean" } }, ["aan", "mensen", "elke", "dag", "tijd", "wanneer", "vanaf", "verder"]) } }, async (req) => {
    const l = loket(id(req)), b = req.body, nu = Date.now(); if (!l || l.weg) throw fout(404, "Dit loket is er niet meer"); const kan = behandelaars(l), mensen = [...new Set(b.mensen)].filter((w) => kan.includes(w)), was = dienstVan(l.id);
    if (b.aan && !mensen.length) throw fout(400, "Kies minstens één persoon voor de storingsdienst");
    db.prepare("INSERT OR REPLACE INTO ticket_dienst (loket, aan, mensen, elke, dag, tijd, begin, wanneer, vanaf, verder, buiten, sinds, gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(l.id, Number(b.aan), JSON.stringify(mensen), b.elke, b.dag, b.tijd, beurtBegin(b.elke, b.dag, b.tijd, nu), b.wanneer, b.vanaf, b.verder, Number(b.buiten ?? was?.buiten ?? 1), was?.aan ? was.sinds : nu, nu);
    await agendaBij(new Set([...mensen, ...(was?.mensen ?? [])])); return { ok: true };
  });
}
