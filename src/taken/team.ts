/**
 * Samen aan een takenlijst werken: wie een taak doet, hoe ver hij is, en reacties erbij.
 *
 * Een taak kan alleen voor iemand zijn die in die lijst mag schrijven. In de overzichten van een ander staat hij dan niet meer
 * (takenAccessSql in src/sharing.ts), en alleen diegene krijgt de herinnering.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { uid } from "../auth.js";
import { groep } from "../groepen/index.js";
import { getUser } from "../users.js";
import { integer, object, string } from "../apiContract.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { registreerVertrek } from "../vertrek/index.js";
import { lijstLeden } from "../delen/toegang.js";
import { isSchaduw } from "../verbonden/schaduw.js";
import { fail, type TaskRow } from "./basis.js";

export const STANDEN = ["", "bezig", "wacht"] as const;
export type Stand = (typeof STANDEN)[number];
interface Team { task_id: number; wie: number | null; door: number | null; stand: Stand }
const MAX_REACTIES = 500;

registreerSoort({ id: "taken.toegewezen", onderdeel: "taken", naam: "Een taak voor jou", uitleg: "Iemand zet jouw naam bij een taak in een gedeelde lijst.", direct: true });
registreerSoort({ id: "taken.klaar", onderdeel: "taken", naam: "Een taak die je uitdeelde is klaar", uitleg: "Diegene heeft hem afgevinkt.", standaard: { belang: "stil" }, direct: true });
registreerSoort({ id: "taken.reactie", onderdeel: "taken", naam: "Reactie bij een taak", uitleg: "Bij een taak die van jou is, die jij doet of waar je zelf iets bij schreef.", direct: true });

// De taken zelf zijn dan al gewist of van een ander; wat iemand bij een taak van een ander schreef, blijft daar staan.
registreerVertrek({ id: "taken-team", naam: "Taken die iemand doet", eigen: true, wissen: (wie) => {
  db.prepare("UPDATE taak_team SET wie = NULL, door = NULL WHERE wie = ?").run(wie);
  for (const tabel of ["taak_team", "taak_reacties"]) db.prepare(`DELETE FROM ${tabel} WHERE task_id NOT IN (SELECT id FROM tasks)`).run();
} });

const teamBlocked = () => (runtime.featureMissing("taken-samen-v1") ? "Je servers worden nog bijgewerkt. Taken verdelen kan daarna." : null);
const eis = () => { const why = teamBlocked(); if (why) throw fail(503, why); };
const naam = (id: number) => getUser(id)?.name || "Iemand";
const teamVan = (id: number) => db.prepare("SELECT * FROM taak_team WHERE task_id = ?").get(id) as Team | undefined;

/** Wie een taak in deze lijst kan doen: de eigenaar en wie erin mag schrijven. Bij de lijst van een groep alleen de leden. */
export const mensenIn = (lijst: number | null, eigenaar: number) => [...(groep(eigenaar) ? [] : [eigenaar]), ...lijstLeden(lijst)].filter((id) => !isSchaduw(id)); // niet wie in een andere cloud zit (src/verbonden)

/** Wat een scherm erbij wil weten, voor een hele bladzijde taken tegelijk. */
export function metTeam<T extends { id: number }>(rijen: T[]) {
  const ids = JSON.stringify(rijen.map((r) => r.id));
  const team = new Map((db.prepare("SELECT * FROM taak_team WHERE task_id IN (SELECT value FROM json_each(?))").all(ids) as Team[]).map((t) => [t.task_id, t]));
  const reacties = new Map(db.prepare("SELECT task_id, COUNT(*) FROM taak_reacties WHERE task_id IN (SELECT value FROM json_each(?)) GROUP BY task_id").raw().all(ids) as [number, number][]);
  return rijen.map((r) => { const t = team.get(r.id); return { ...r, voor: t?.wie ? { id: t.wie, naam: naam(t.wie) } : null, stand: t?.stand ?? "", reacties: reacties.get(r.id) ?? 0 }; });
}

const over = (wie: number, soort: string, zin: string, t: TaskRow, sleutel?: string) =>
  meld(wie, soort, { titel: vertaalBericht(taalVoor(wie), zin, { los: true }), tekst: t.title, vertaald: true, link: `taken/${t.id}`, sleutel });

/** Na elke wijziging van een taak. `voor` of `stand` weglaten = zo laten, tenzij diegene niet in de (nieuwe) lijst kan. */
export function zetTeam(ik: number, t: TaskRow, b: { voor?: number | null; stand?: Stand }) {
  const oud = teamVan(t.id);
  if (b.voor === undefined && b.stand === undefined && !oud) return;
  eis();
  const mensen = mensenIn(t.list_id, t.user_id);
  if (b.voor && !mensen.includes(b.voor)) throw fail(400, "Kies iemand die in deze lijst mag schrijven");
  const wie = b.voor !== undefined ? b.voor : oud?.wie && mensen.includes(oud.wie) ? oud.wie : null, stand = b.stand ?? oud?.stand ?? "";
  if (oud && oud.wie === wie && oud.stand === stand) return;
  const nieuw = wie !== null && wie !== oud?.wie;
  if (wie === null && !stand) db.prepare("DELETE FROM taak_team WHERE task_id = ?").run(t.id);
  else db.prepare("INSERT INTO taak_team VALUES (?,?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET wie=excluded.wie, door=excluded.door, stand=excluded.stand, updated=excluded.updated")
    .run(t.id, wie, nieuw ? ik : wie === null ? null : oud?.door ?? ik, stand, Date.now());
  if (nieuw && wie !== ik) over(wie, "taken.toegewezen", `${naam(ik)} heeft een taak voor je`, t);
}

/** Afgevinkt: wie hem uitdeelde hoort het, en een taak die terugkomt begint weer vooraan. */
export function teamKlaar(ik: number, t: TaskRow) {
  const oud = teamVan(t.id); if (!oud) return;
  if (oud.stand && !t.done_at) db.prepare("UPDATE taak_team SET stand = '' WHERE task_id = ?").run(t.id);
  if (oud.wie && oud.door && oud.door !== ik && mensenIn(t.list_id, t.user_id).includes(oud.door)) over(oud.door, "taken.klaar", `${naam(ik)} heeft een taak afgevinkt`, t);
}

/** Alleen kijken of helemaal niet meer meedoen: dan doet diegene hier ook geen taken meer. */
export function uitTeam(lijst: number, wie: number) {
  db.prepare("UPDATE taak_team SET wie = NULL, door = NULL WHERE wie = ? AND task_id IN (SELECT id FROM tasks WHERE list_id = ?)").run(wie, lijst);
}
export function wisTeam(taken: number[]) {
  const ids = JSON.stringify(taken);
  for (const tabel of ["taak_team", "taak_reacties"]) db.prepare(`DELETE FROM ${tabel} WHERE task_id IN (SELECT value FROM json_each(?))`).run(ids);
}

/** `eigen` geeft de taak als deze persoon hem mag zien, of met true ook mag wijzigen. */
export function teamRoutes(app: FastifyInstance, eigen: (req: FastifyRequest, id: unknown, write?: boolean) => TaskRow) {
  type Reactie = { id: number; user_id: number; tekst: string; created: number };
  const lijst = (req: FastifyRequest, t: TaskRow) => (db.prepare("SELECT * FROM taak_reacties WHERE task_id = ? ORDER BY id").all(t.id) as Reactie[])
    .map((r) => ({ id: r.id, naam: naam(r.user_id), ik: r.user_id === uid(req), tekst: r.tekst, op: r.created }));
  app.get<{ Params: { id: string } }>("/api/taken/:id/reacties", async (req) => lijst(req, eigen(req, req.params.id)));
  app.post<{ Params: { id: string }; Body: { tekst: string } }>("/api/taken/:id/reacties", { schema: { body: object({ tekst: string(5000) }, ["tekst"]) } }, async (req) => {
    eis();
    const t = eigen(req, req.params.id, true), ik = uid(req), tekst = req.body.tekst.normalize("NFC").trim();
    if (!tekst) throw fail(400, "Schrijf eerst een reactie");
    const eerder = db.prepare("SELECT user_id FROM taak_reacties WHERE task_id = ?").pluck().all(t.id) as number[];
    if (eerder.length >= MAX_REACTIES) throw fail(400, "Er staan te veel reacties bij deze taak. Maak een nieuwe taak.");
    const id = Number(db.prepare("INSERT INTO taak_reacties (task_id, user_id, tekst, created) VALUES (?,?,?,?)").run(t.id, ik, tekst, Date.now()).lastInsertRowid);
    const mee = mensenIn(t.list_id, t.user_id), wie = teamVan(t.id)?.wie;
    for (const m of new Set([t.user_id, ...(wie ? [wie] : []), ...eerder])) if (m !== ik && mee.includes(m)) over(m, "taken.reactie", `${naam(ik)} reageerde op een taak`, t, `taakreactie:${id}`);
    return { id };
  });
  app.delete<{ Params: { id: string; reactie: string } }>("/api/taken/:id/reacties/:reactie", { schema: { params: { type: "object", properties: { reactie: integer(1) } } } }, async (req) => {
    const t = eigen(req, req.params.id, true);
    if (!db.prepare("DELETE FROM taak_reacties WHERE id = ? AND task_id = ? AND user_id = ?").run(req.params.reactie, t.id, uid(req)).changes) throw fail(404, "Deze reactie is er niet meer, of is niet van jou");
    return { ok: true };
  });
}
