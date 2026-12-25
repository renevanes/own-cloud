/**
 * Automatisch: als dit gebeurt, doe dan dat, over de onderdelen heen. Hier staat wat een regel kan zijn en hoe hij bewaard wordt;
 * uitvoeren.ts doet het werk.
 *
 * Mail sorteren blijft bij de mailregels (src/mail/regels.ts): de voorwaarden voor mail zijn hier precies dezelfde. Iets naar buiten
 * sturen kan een regel niet, en een regel zet nooit een andere regel in gang.
 */
import crypto from "node:crypto";
import { list, integer, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { FIELDS, type Condition } from "../mail/regels.js";
import { registreerVertrek } from "../vertrek/index.js";

export const AUTOMATISCH_FEATURE = "automatisch-v1";
export const MAX_REGELS = 50;
export const dicht = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(AUTOMATISCH_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
export const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });

registreerVertrek({ id: "automatisch", naam: "Automatisch", tabellen: ["automatisch", "automatisch_rij", "automatisch_gedaan"], eigen: true });

export type Als =
  | { soort: "mail"; voorwaarden: Condition[] }
  | { soort: "bestand"; map?: string; naam?: string }
  | { soort: "taak"; lijst?: number | null; naam?: string }
  | { soort: "afspraak"; wanneer: "voor" | "na"; minuten: number; naam?: string }
  | { soort: "tijd"; elke: "dag" | "werkdag" | "week" | "maand"; dag?: number; om: string };
export type Dan =
  | { soort: "taak"; titel: string; lijst?: number | null; dagen?: number | null }
  | { soort: "notitie"; titel: string; tekst: string; erbij?: boolean }
  | { soort: "agenda"; titel: string; dagen: number }
  | { soort: "melding"; titel: string; altijd?: boolean }
  | { soort: "bijlagen"; map: string; pdf?: boolean }
  | { soort: "verplaats"; map: string };
export interface Regel { id: string; user_id: number; naam: string; als: Als; dan: Dan[]; aan: boolean; gemaakt: number; sinds: number; fout: string | null }

const boolean = { type: "boolean" }, lijst = { type: ["integer", "null"], minimum: 1 }, tekst = (max: number) => ({ ...string(max), minLength: 1 });
const soort = (s: string) => ({ type: "string", enum: [s] });
export const alsSchema = { oneOf: [
  object({ soort: soort("mail"), voorwaarden: { ...list(object({ field: { enum: FIELDS }, pattern: tekst(200) }, ["field", "pattern"]), 10), minItems: 1 } }, ["soort", "voorwaarden"]),
  object({ soort: soort("bestand"), map: string(500), naam: string(200) }, ["soort"]),
  object({ soort: soort("taak"), lijst, naam: string(200) }, ["soort"]),
  object({ soort: soort("afspraak"), wanneer: { enum: ["voor", "na"] }, minuten: integer(0, 20_160), naam: string(200) }, ["soort", "wanneer", "minuten"]),
  object({ soort: soort("tijd"), elke: { enum: ["dag", "werkdag", "week", "maand"] }, dag: integer(0, 31), om: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" } }, ["soort", "elke", "om"]),
] };
export const danSchema = { type: "array", minItems: 1, maxItems: 5, items: { oneOf: [
  object({ soort: soort("taak"), titel: tekst(300), lijst, dagen: { type: ["integer", "null"], minimum: 0, maximum: 365 } }, ["soort", "titel"]),
  object({ soort: soort("notitie"), titel: tekst(300), tekst: string(5000), erbij: boolean }, ["soort", "titel", "tekst"]),
  object({ soort: soort("agenda"), titel: tekst(300), dagen: integer(0, 365) }, ["soort", "titel", "dagen"]),
  object({ soort: soort("melding"), titel: tekst(200), altijd: boolean }, ["soort", "titel"]),
  object({ soort: soort("bijlagen"), map: tekst(500), pdf: boolean }, ["soort", "map"]),
  object({ soort: soort("verplaats"), map: tekst(500) }, ["soort", "map"]),
] } };

type Rij = Omit<Regel, "als" | "dan" | "aan"> & { als: string; dan: string; aan: number };
const lees = (r: Rij): Regel => ({ id: r.id, user_id: r.user_id, naam: r.naam, als: JSON.parse(r.als), dan: JSON.parse(r.dan), aan: !!r.aan, gemaakt: r.gemaakt, sinds: r.sinds, fout: r.fout });
export const regelsVan = (userId: number) => (db.prepare("SELECT * FROM automatisch WHERE user_id = ? ORDER BY gemaakt, id").all(userId) as Rij[]).map(lees);
export const regelMet = (id: string) => { const r = db.prepare("SELECT * FROM automatisch WHERE id = ?").get(id) as Rij | undefined; return r && lees(r); };
export const actief = (soorten: Als["soort"]) => (db.prepare("SELECT * FROM automatisch WHERE soort = ? AND aan = 1").all(soorten) as Rij[]).map(lees);

export type Invoer = { naam: string; als: Als; dan: Dan[] };
/** Wat het schema niet kan zeggen: past het bij elkaar, en is er iets om op te letten? */
export function controleerAls(userId: number, als: Als) {
  if (als.soort === "mail" && als.voorwaarden.some((v) => v.field !== "attachment" && !v.pattern.trim())) throw fout("Vul in op welke mail de regel let");
  if (als.soort === "bestand" && !als.map?.trim() && !als.naam?.trim()) throw fout("Kies een map of een woord in de naam");
  if (als.soort === "tijd" && ((als.elke === "week" && !(als.dag! >= 0 && als.dag! <= 6)) || (als.elke === "maand" && !(als.dag! >= 1)))) throw fout("Kies een dag");
  if (als.soort === "taak") eigenLijst(userId, als.lijst);
}
function eigenLijst(userId: number, id?: number | null) {
  if (id && !db.prepare("SELECT 1 FROM task_lists WHERE id = ? AND user_id = ?").get(id, userId)) throw fout("Kies een eigen takenlijst");
}
function controleer(userId: number, i: Invoer) {
  controleerAls(userId, i.als);
  for (const d of i.dan) {
    if (d.soort === "bijlagen" && i.als.soort !== "mail") throw fout("Bijlagen bewaren kan alleen bij mail");
    if (d.soort === "verplaats" && i.als.soort !== "bestand") throw fout("Verplaatsen kan alleen bij een bestand");
    if (d.soort === "taak") eigenLijst(userId, d.lijst);
    if ("titel" in d && !d.titel.trim()) throw fout("Geef een naam op");
    if ("map" in d && !stukken(d.map).length) throw fout("Kies een map");
  }
}
/** "Facturen / 2026" wordt ["Facturen", "2026"]. */
export const stukken = (map: string) => map.split("/").map((s) => s.normalize("NFC").trim()).filter(Boolean);

export function bewaar(userId: number, i: Invoer, id?: string): Regel {
  const why = dicht(); if (why) throw fout(why, 409);
  controleer(userId, i);
  const nu = Date.now(), naam = i.naam.replace(/\s+/g, " ").trim();
  if (!naam) throw fout("Geef een naam op");
  if (id) {
    // Na een wijziging begint de regel opnieuw: wat er al klaarstond, hoorde bij de vorige.
    db.transaction(() => {
      db.prepare("DELETE FROM automatisch_rij WHERE regel_id = ?").run(id);
      db.prepare("UPDATE automatisch SET naam=?, soort=?, als=?, dan=?, sinds=?, fout=NULL WHERE id=? AND user_id=?").run(naam, i.als.soort, JSON.stringify(i.als), JSON.stringify(i.dan), nu, id, userId);
    })();
    return regelMet(id)!;
  }
  if (regelsVan(userId).length >= MAX_REGELS) throw fout(`Je kunt hooguit ${MAX_REGELS} regels maken`);
  const nieuw = crypto.randomUUID();
  db.prepare("INSERT INTO automatisch (id, user_id, naam, soort, als, dan, gemaakt, sinds) VALUES (?,?,?,?,?,?,?,?)").run(nieuw, userId, naam, i.als.soort, JSON.stringify(i.als), JSON.stringify(i.dan), nu, nu);
  return regelMet(nieuw)!;
}
export function zet(id: string, aan: boolean, reden: string | null = null) {
  db.transaction(() => {
    if (!aan) db.prepare("DELETE FROM automatisch_rij WHERE regel_id = ?").run(id);
    db.prepare("UPDATE automatisch SET aan = ?, sinds = CASE WHEN ? THEN ? ELSE sinds END, fout = ? WHERE id = ?").run(Number(aan), Number(aan), Date.now(), reden, id);
  })();
}
export function verwijder(id: string) {
  db.transaction(() => { for (const [t, k] of [["automatisch_rij", "regel_id"], ["automatisch_gedaan", "regel_id"], ["automatisch", "id"]]) db.prepare(`DELETE FROM ${t} WHERE ${k} = ?`).run(id); })();
}
