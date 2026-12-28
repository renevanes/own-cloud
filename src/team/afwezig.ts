/**
 * Verlof en ziekte. Verlof vraag je aan; ziek meld je. Collega's zien alleen dát iemand er niet is. Of het om verlof of ziekte gaat, en
 * wat erbij staat, zien alleen diegene zelf en wie erover beslist. Bij ziekte vragen we nooit naar een reden: dat mag een werkgever niet.
 *
 * Dagen zijn kalenderdagen ("2027-01-11"), van en tot en met. Voor het tegoed tellen maandag tot en met vrijdag,
 * behalve de dagen dat het bedrijf dicht is (./vrijedagen.ts).
 */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { wallToUtc } from "../calendar/recurrence.js";
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { formatDay, parseDay } from "../taken/store.js";
import { OWNER_ID } from "../users.js";
import { beslissers, collegas, DEEL, fout, leidt, magBeslissen, mensen, naam, rooster, teamAan } from "./mensen.js";
import { vrijeDag } from "./vrijedagen.js";

registreerSoort({ id: "team.verlofvraag", onderdeel: "team", deel: DEEL, naam: "Iemand vraagt verlof aan of is ziek", uitleg: "Als jij daarover beslist.", direct: true });
registreerSoort({ id: "team.verlof", onderdeel: "team", deel: DEEL, naam: "Antwoord op je verlofaanvraag", uitleg: "Goedgekeurd of afgewezen.", direct: true });

const DAG = 864e5, SOORTEN = ["verlof", "ziek"] as const;
export interface Afwezig { id: number; user_id: number; soort: (typeof SOORTEN)[number]; van: string; tot: string; half: number; notitie: string; stand: "gevraagd" | "goed" | "nee"; door: number | null; reden: string; created: number }
const haal = (id: unknown) => db.prepare("SELECT * FROM afwezig WHERE id = ?").get(Number(id)) as Afwezig | undefined;

/** Wie er in deze dagen niet zijn. */
export const afwezigTussen = (van: string, tot: string) => db.prepare("SELECT * FROM afwezig WHERE stand = 'goed' AND van <= ? AND tot >= ? ORDER BY van, id").all(tot, van) as Afwezig[];
/** Voor de agenda: wanneer iemand de hele dag weg is. Een halve dag telt niet mee, want welke helft weten we niet. */
export function wegBlokken(wie: number, van: number, tot: number, tz: string): [van: number, tot: number][] {
  if (!teamAan()) return [];
  return (db.prepare("SELECT van, tot FROM afwezig WHERE user_id = ? AND stand = 'goed' AND half = 0 AND van <= ? AND tot >= ?").all(wie, formatDay(tot + DAG), formatDay(van - DAG)) as Afwezig[])
    .map((a): [number, number] => [wallToUtc(parseDay(a.van), tz), wallToUtc(parseDay(a.tot) + DAG, tz)]).filter(([a, b]) => a < tot && b > van);
}

/** Werkdagen (ma t/m vr, zonder vrije dagen) van deze periode die in dit jaar vallen. */
export function werkdagen(a: Pick<Afwezig, "van" | "tot" | "half">, jaar: number): number {
  let n = 0; const eind = Math.min(parseDay(a.tot), Date.UTC(jaar, 11, 31));
  for (let d = Math.max(parseDay(a.van), Date.UTC(jaar, 0, 1)); d <= eind; d += DAG) if (![0, 6].includes(new Date(d).getUTCDay()) && !vrijeDag(d)) n++;
  return a.half ? n / 2 : n;
}
function tegoed(wie: number, jaar: number) {
  const rij = db.prepare("SELECT * FROM afwezig WHERE user_id = ? AND soort = 'verlof' AND stand <> 'nee' AND van <= ? AND tot >= ?").all(wie, `${jaar}-12-31`, `${jaar}-01-01`) as Afwezig[];
  const tel = (stand: string) => rij.filter((a) => a.stand === stand).reduce((n, a) => n + werkdagen(a, jaar), 0);
  return { jaar, recht: (db.prepare("SELECT dagen FROM verlof_recht WHERE user_id = ? AND jaar = ?").pluck().get(wie, jaar) as number | undefined) ?? null, op: tel("goed"), gevraagd: tel("gevraagd") };
}
const toon = (a: Afwezig, ik: number) => ({ id: a.id, wie: { id: a.user_id, naam: naam(a.user_id), ik: a.user_id === ik }, soort: a.soort, van: a.van, tot: a.tot, half: !!a.half, notitie: a.notitie, stand: a.stand, door: a.door === null ? null : naam(a.door), reden: a.reden,
  dagen: [...new Set([a.van, a.tot].map((d) => Number(d.slice(0, 4))))].reduce((n, j) => n + werkdagen(a, j), 0) });

export const teBeslissen = (ik: number) => (leidt(ik) ? (db.prepare("SELECT * FROM afwezig WHERE stand = 'gevraagd' ORDER BY van, id").all() as Afwezig[]).filter((a) => a.user_id !== ik && magBeslissen(ik, a.user_id)) : []);

export function afwezigRoutes(app: FastifyInstance) {
  const jaar = integer(2000, 2200);
  app.get<{ Querystring: { jaar: number } }>("/api/team/verlof", { schema: { querystring: object({ jaar }, ["jaar"]) } }, async (req) => {
    const ik = uid(req), j = req.query.jaar;
    return { mijn: (db.prepare("SELECT * FROM afwezig WHERE user_id = ? AND van <= ? AND tot >= ? ORDER BY van DESC, id DESC LIMIT 200").all(ik, `${j}-12-31`, `${j}-01-01`) as Afwezig[]).map((a) => toon(a, ik)), tegoed: tegoed(ik, j),
      beslissen: teBeslissen(ik).map((a) => ({ ...toon(a, ik), ook: [...new Set(afwezigTussen(a.van, a.tot).filter((x) => x.user_id !== a.user_id).map((x) => naam(x.user_id)))], diensten: rooster.tel(a.user_id, a.van, a.tot) })) };
  });
  app.post<{ Body: { soort: Afwezig["soort"]; van: string; tot: string; half?: boolean; notitie?: string } }>("/api/team/verlof", {
    schema: { body: object({ soort: { enum: SOORTEN }, van: string(10), tot: string(10), half: { type: "boolean" }, notitie: string(500) }, ["soort", "van", "tot"]) },
  }, async (req) => {
    const ik = uid(req), b = req.body, ziek = b.soort === "ziek";
    if (parseDay(b.tot) < parseDay(b.van)) throw fout(400, "De laatste dag ligt voor de eerste");
    if (parseDay(b.tot) - parseDay(b.van) > 366 * DAG) throw fout(400, "Kies hooguit een jaar");
    if (b.half && b.van !== b.tot) throw fout(400, "Een halve dag kan alleen op één dag");
    if (db.prepare("SELECT 1 FROM afwezig WHERE user_id = ? AND soort = ? AND stand <> 'nee' AND van <= ? AND tot >= ? AND NOT (half = 1 AND ? = 1)").get(ik, b.soort, b.tot, b.van, Number(!!b.half))) throw fout(409, "In deze dagen heb je al iets staan");
    // De eigenaar beslist over zichzelf, en ziek zijn hoeft niemand goed te keuren.
    const goed = ziek || ik === OWNER_ID;
    const id = Number(db.prepare("INSERT INTO afwezig (user_id,soort,van,tot,half,notitie,stand,door,created) VALUES (?,?,?,?,?,?,?,?,?)").run(ik, b.soort, b.van, b.tot, Number(!!b.half), ziek ? "" : b.notitie?.trim() ?? "", goed ? "goed" : "gevraagd", goed ? ik : null, Date.now()).lastInsertRowid);
    for (const wie of beslissers(ik)) meld(wie, "team.verlofvraag", { titel: ziek ? `${naam(ik)} is ziek` : `${naam(ik)} vraagt verlof aan`, link: "deel/team/verlof", sleutel: `verlof:${id}` });
    return toon(haal(id)!, ik);
  });
  app.post<{ Params: { id: string }; Body: { goed: boolean; reden?: string } }>("/api/team/verlof/:id/besluit", { schema: { body: object({ goed: { type: "boolean" }, reden: string(500) }, ["goed"]) } }, async (req) => {
    const ik = uid(req), a = haal(req.params.id);
    if (!a || a.user_id === ik || !magBeslissen(ik, a.user_id)) throw fout(404, "Deze aanvraag bestaat niet meer");
    if (a.stand !== "gevraagd") throw fout(409, `${naam(a.door ?? 0)} heeft hier al over beslist`);
    db.prepare("UPDATE afwezig SET stand=?, door=?, reden=? WHERE id=?").run(req.body.goed ? "goed" : "nee", ik, req.body.reden?.trim() ?? "", a.id);
    meld(a.user_id, "team.verlof", { titel: req.body.goed ? "Je verlof is goedgekeurd" : "Je verlof is afgewezen", tekst: req.body.reden?.trim() ?? "", link: "deel/team/verlof", sleutel: `verlof-besluit:${a.id}` });
    return { ok: true };
  });
  /** Weer beter: de laatste dag aanpassen. Alleen je eigen ziekmelding. */
  app.patch<{ Params: { id: string }; Body: { tot: string } }>("/api/team/verlof/:id", { schema: { body: object({ tot: string(10) }, ["tot"]) } }, async (req) => {
    const ik = uid(req), a = haal(req.params.id); if (!a || a.user_id !== ik || a.soort !== "ziek") throw fout(404, "Niet gevonden");
    if (parseDay(req.body.tot) < parseDay(a.van) || parseDay(req.body.tot) - parseDay(a.van) > 366 * DAG) throw fout(400, "Kies een dag na de eerste, hooguit een jaar later");
    db.prepare("UPDATE afwezig SET tot = ? WHERE id = ?").run(req.body.tot, a.id); return toon(haal(a.id)!, ik);
  });
  /** Intrekken doe je zelf; was het al goedgekeurd, dan hoort wie besliste het. */
  app.delete<{ Params: { id: string } }>("/api/team/verlof/:id", async (req) => {
    const ik = uid(req), a = haal(req.params.id); if (!a || a.user_id !== ik) throw fout(404, "Niet gevonden");
    db.prepare("DELETE FROM afwezig WHERE id = ?").run(a.id);
    if (a.soort === "verlof" && a.stand === "goed" && a.door && a.door !== ik) meld(a.door, "team.verlofvraag", { titel: `${naam(ik)} trekt verlof in`, link: "deel/team", sleutel: `verlof-weg:${a.id}` });
    return { ok: true };
  });

  /** Hoeveel dagen iedereen heeft, voor wie erover beslist. */
  const over = (ik: number) => mensen().filter((m) => m.id === ik ? ik === OWNER_ID : magBeslissen(ik, m.id));
  app.get<{ Querystring: { jaar: number } }>("/api/team/verlof/tegoed", { schema: { querystring: object({ jaar }, ["jaar"]) } }, async (req) => {
    const ik = uid(req); if (!leidt(ik)) throw fout(403, "Dit is voor wie over verlof beslist");
    return { mensen: over(ik).map((m) => ({ ...m, ...tegoed(m.id, req.query.jaar) })) };
  });
  app.put<{ Body: { wie: number; jaar: number; dagen: number | null } }>("/api/team/verlof/tegoed", { schema: { body: object({ wie: integer(1), jaar, dagen: { type: ["number", "null"], minimum: 0, maximum: 366 } }, ["wie", "jaar", "dagen"]) } }, async (req) => {
    const ik = uid(req), b = req.body; if (!over(ik).some((m) => m.id === collegas([b.wie])[0])) throw fout(403, "Dit is voor wie over verlof beslist");
    if (b.dagen === null) db.prepare("DELETE FROM verlof_recht WHERE user_id = ? AND jaar = ?").run(b.wie, b.jaar);
    else db.prepare("INSERT INTO verlof_recht VALUES (?,?,?) ON CONFLICT(user_id, jaar) DO UPDATE SET dagen = excluded.dagen").run(b.wie, b.jaar, b.dagen);
    return tegoed(b.wie, b.jaar);
  });
}
