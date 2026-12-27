/** Iemand komt in dienst of gaat weg: van een vast lijstje wordt een gewone gedeelde takenlijst, met een datum per taak. */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireOwner, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { db, getSetting, setSetting } from "../db.js";
import { schrijf } from "../rollen/logboek.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { formatDay, parseDay } from "../taken/store.js";
import { zetTeam } from "../taken/team.js";
import { collegas, fout, leidt } from "./mensen.js";
import type { TaskRow } from "../taken/basis.js";

const DAG = 864e5, SOORTEN = ["in", "uit"] as const, SLEUTEL = "team_lijstjes";
type Soort = (typeof SOORTEN)[number];
/** dagen = hoeveel dagen na de eerste of laatste werkdag; min is ervoor. */
interface Regel { titel: string; dagen: number }
const STANDAARD: Record<Soort, Regel[]> = {
  in: [
    { titel: "Contract getekend en opgeborgen", dagen: -7 }, { titel: "Laptop en telefoon klaarzetten", dagen: -3 }, { titel: "Toevoegen als gebruiker en de uitnodiging geven", dagen: -1 },
    { titel: "In de juiste groepen zetten", dagen: -1 }, { titel: "Sleutel of toegangspas geven", dagen: 0 }, { titel: "Tweede inlogstap samen aanzetten", dagen: 0 },
    { titel: "Rondleiding en kennismaken", dagen: 0 }, { titel: "Kort gesprek: hoe gaat het?", dagen: 14 },
  ],
  uit: [
    { titel: "Afspreken wie het werk overneemt", dagen: -14 }, { titel: "Mappen, agenda's en takenlijsten overdragen", dagen: -7 }, { titel: "Afscheidsgesprek", dagen: -1 },
    { titel: "Laptop, telefoon en sleutels terug", dagen: 0 }, { titel: "Toegang tot de cloud uitzetten", dagen: 0 }, { titel: "Wachtwoorden wijzigen die diegene kende", dagen: 1 },
    { titel: "Laatste loon en vrije dagen afrekenen", dagen: 14 },
  ],
};
function sjablonen(taal: string): Record<Soort, Regel[]> {
  let eigen: Partial<Record<Soort, Regel[]>> = {}; try { eigen = JSON.parse(getSetting(SLEUTEL) || "{}"); } catch { /* dan de standaard */ }
  const van = (s: Soort) => eigen[s] ?? STANDAARD[s].map((r) => ({ ...r, titel: vertaalBericht(taal, r.titel, { los: true }) }));
  return { in: van("in"), uit: van("uit") };
}

export function lijstjesRoutes(app: FastifyInstance) {
  const eis = (ik: number) => { if (!leidt(ik)) throw fout(403, "Dit is voor de eigenaar en wie een groep beheert"); };
  app.get("/api/team/lijstjes", async (req) => { const ik = uid(req); eis(ik); return { ...sjablonen(taalVoor(ik)), eigen: !!getSetting(SLEUTEL) }; });
  const regels = { ...list(object({ titel: { type: "string", minLength: 1, maxLength: 300 }, dagen: integer(-365, 365) }, ["titel", "dagen"]), 60), minItems: 1 };
  /** null = weer het lijstje dat erbij zat. */
  app.put<{ Body: { in?: Regel[]; uit?: Regel[] } | { standaard: true } }>("/api/team/lijstjes", { preHandler: requireOwner, schema: { body: object({ in: regels, uit: regels, standaard: { enum: [true] } }) } }, async (req) => {
    const b = req.body, taal = taalVoor(uid(req));
    if ("standaard" in b) setSetting(SLEUTEL, ""); else setSetting(SLEUTEL, JSON.stringify({ ...sjablonen(taal), ...b }));
    return { ...sjablonen(taal), eigen: !!getSetting(SLEUTEL) };
  });
  app.post<{ Body: { soort: Soort; naam: string; dag: string; met?: number[] } }>("/api/team/lijstjes", {
    schema: { body: object({ soort: { enum: SOORTEN }, naam: string(80), dag: string(10), met: list(integer(1), 20) }, ["soort", "naam", "dag"]) },
  }, async (req) => {
    const ik = uid(req), b = req.body, wie = b.naam.trim(), dag = parseDay(b.dag), taal = taalVoor(ik), met = collegas(b.met ?? []).filter((m) => m !== ik), nu = Date.now(); eis(ik);
    if (!wie) throw fout(400, "Vul in om wie het gaat");
    if ((db.prepare("SELECT COUNT(*) FROM task_lists WHERE user_id = ?").pluck().get(ik) as number) >= 100) throw fout(400, "Je hebt te veel lijsten. Verwijder eerst een oude.");
    return db.transaction(() => {
      const kop = `${vertaalBericht(taal, b.soort === "in" ? "In dienst" : "Uit dienst", { los: true })}: ${wie}`;
      const lijst = Number(db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(ik, kop, nu).lastInsertRowid);
      for (const m of met) {
        db.prepare("INSERT INTO resource_shares VALUES (?,'tasklist',?,?,?,'write','accepted',?)").run(crypto.randomUUID(), lijst, ik, m, nu);
        schrijf(ik, { soort: "deelt", over: m, detail: "tasklist" });
      }
      const regels = sjablonen(taal)[b.soort];
      regels.forEach((r, i) => {
        const id = Number(db.prepare("INSERT INTO tasks (user_id, list_id, title, due, tz, created, updated) VALUES (?,?,?,?,'Europe/Amsterdam',?,?)").run(ik, lijst, r.titel, formatDay(dag + r.dagen * DAG), nu, nu).lastInsertRowid);
        // Eén persoon erbij: dan zijn de taken voor diegene. Anders verdeel je ze zelf.
        if (met.length === 1) zetTeam(ik, db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow, { voor: met[0] });
      });
      return { lijst, aantal: regels.length };
    })();
  });
}
