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
import { losDicht } from "../omgevingen/gesprek.js";
import { omgevingen } from "../omgevingen/index.js";
import { loket, ticketsAan } from "../tickets/basis.js";
import { registreerVertrek } from "../vertrek/index.js";

export const AUTOMATISCH_FEATURE = "automatisch-v1";
export const MAX_REGELS = 50;
export const dicht = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(AUTOMATISCH_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
export const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });

registreerVertrek({ id: "automatisch", naam: "Automatisch", tabellen: ["automatisch", "automatisch_rij", "automatisch_gedaan"], eigen: true });

export type Als =
  | { soort: "mail"; eenVan?: boolean; wacht?: number; akkoord?: boolean; voorwaarden: Condition[] }
  | { soort: "bestand"; map?: string; naam?: string }
  | { soort: "taak"; lijst?: number | null; naam?: string }
  | { soort: "afspraak"; wanneer: "voor" | "na"; minuten: number; naam?: string }
  | { soort: "tijd"; elke: "dag" | "werkdag" | "week" | "maand"; dag?: number; om: string };
export type Dan =
  | { soort: "taak"; titel: string; lijst?: number | null; dagen?: number | null }
  | { soort: "notitie"; titel: string; tekst: string; erbij?: boolean }
  | { soort: "agenda"; titel: string; dagen: number }
  /** Een ticket bij een loket (src/tickets); zonder loket het eerste. Bij mail gaat de tekst van de mail mee. */
  | { soort: "ticket"; titel: string; loket?: number | null }
  | { soort: "melding"; titel: string; altijd?: boolean }
  | { soort: "bijlagen"; map: string; pdf?: boolean }
  | { soort: "verplaats"; map: string }
  /** Alleen bij mail: het gesprek hoort dan in deze omgeving (src/omgevingen/gesprek.ts). */
  | { soort: "omgeving"; omgeving: number };
export interface Regel { id: string; user_id: number; naam: string; als: Als; dan: Dan[]; aan: boolean; gemaakt: number; sinds: number; fout: string | null }

const boolean = { type: "boolean" }, lijst = { type: ["integer", "null"], minimum: 1 }, tekst = (max: number) => ({ ...string(max), minLength: 1 });
const soort = (s: string) => ({ type: "string", enum: [s] });
export const alsSchema = { oneOf: [
  object({ soort: soort("mail"), eenVan: boolean, wacht: integer(0, 10080), akkoord: boolean, voorwaarden: { ...list(object({ field: { enum: FIELDS }, pattern: tekst(200) }, ["field", "pattern"]), 10), minItems: 1 } }, ["soort", "voorwaarden"]),
  object({ soort: soort("bestand"), map: string(500), naam: string(200) }, ["soort"]),
  object({ soort: soort("taak"), lijst, naam: string(200) }, ["soort"]),
  object({ soort: soort("afspraak"), wanneer: { enum: ["voor", "na"] }, minuten: integer(0, 20_160), naam: string(200) }, ["soort", "wanneer", "minuten"]),
  object({ soort: soort("tijd"), elke: { enum: ["dag", "werkdag", "week", "maand"] }, dag: integer(0, 31), om: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" } }, ["soort", "elke", "om"]),
] };
export const danSchema = { type: "array", minItems: 1, maxItems: 5, items: { oneOf: [
  object({ soort: soort("taak"), titel: tekst(300), lijst, dagen: { type: ["integer", "null"], minimum: 0, maximum: 365 } }, ["soort", "titel"]),
  object({ soort: soort("notitie"), titel: tekst(300), tekst: string(5000), erbij: boolean }, ["soort", "titel", "tekst"]),
  object({ soort: soort("agenda"), titel: tekst(300), dagen: integer(0, 365) }, ["soort", "titel", "dagen"]),
  object({ soort: soort("ticket"), titel: tekst(200), loket: lijst }, ["soort", "titel"]),
  object({ soort: soort("melding"), titel: tekst(200), altijd: boolean }, ["soort", "titel"]),
  object({ soort: soort("bijlagen"), map: tekst(500), pdf: boolean }, ["soort", "map"]),
  object({ soort: soort("verplaats"), map: tekst(500) }, ["soort", "map"]),
  object({ soort: soort("omgeving"), omgeving: integer(1) }, ["soort", "omgeving"]),
] } };

type Rij = Omit<Regel, "als" | "dan" | "aan"> & { als: string; dan: string; aan: number };
const lees = (r: Rij): Regel => ({ id: r.id, user_id: r.user_id, naam: r.naam, als: JSON.parse(r.als), dan: JSON.parse(r.dan), aan: !!r.aan, gemaakt: r.gemaakt, sinds: r.sinds, fout: r.fout });
export const regelsVan = (userId: number) => (db.prepare("SELECT * FROM automatisch WHERE user_id = ? ORDER BY gemaakt, id").all(userId) as Rij[]).map(lees);
export const regelMet = (id: string) => { const r = db.prepare("SELECT * FROM automatisch WHERE id = ?").get(id) as Rij | undefined; return r && lees(r); };
export const actief = (soorten: Als["soort"]) => (db.prepare("SELECT * FROM automatisch WHERE soort = ? AND aan = 1").all(soorten) as Rij[]).map(lees);

export type Invoer = { naam: string; als: Als; dan: Dan[] };
/** Wat het schema niet kan zeggen: past het bij elkaar, en is er iets om op te letten? */
export function controleerAls(userId: number, als: Als) {
  if (als.soort === "mail" && (als.eenVan || als.wacht || als.akkoord) && runtime.featureMissing("automatisch-mail-v2"))
    throw fout("Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien.", 409);
  if (als.soort === "mail" && als.voorwaarden.some((v) => v.field !== "attachment" && !v.pattern.trim())) throw fout("Vul in op welke mail de regel let");
  if (als.soort === "bestand" && !als.map?.trim() && !als.naam?.trim()) throw fout("Kies een map of een woord in de naam");
  if (als.soort === "tijd" && ((als.elke === "week" && !(als.dag! >= 0 && als.dag! <= 6)) || (als.elke === "maand" && !(als.dag! >= 1)))) throw fout("Kies een dag");
  if (als.soort === "taak") eigenLijst(userId, als.lijst);
}
function eigenLijst(userId: number, id?: number | null) {
  if (id && !db.prepare("SELECT 1 FROM task_lists WHERE id = ? AND user_id = ?").get(id, userId)) throw fout("Kies een eigen takenlijst");
}
export function controleer(userId: number, i: Invoer) {
  controleerAls(userId, i.als);
  for (const d of i.dan) {
    if (d.soort === "bijlagen" && i.als.soort !== "mail") throw fout("Bijlagen bewaren kan alleen bij mail");
    if (d.soort === "verplaats" && i.als.soort !== "bestand") throw fout("Verplaatsen kan alleen bij een bestand");
    if (d.soort === "omgeving") {
      if (i.als.soort !== "mail") throw fout("Naar een andere omgeving kan alleen bij mail");
      if (!omgevingen(userId).some((o) => o.id === d.omgeving)) throw fout("Kies een omgeving");
      const why = losDicht(); if (why) throw fout(why, 409);
    }
    if (d.soort === "taak") eigenLijst(userId, d.lijst);
    if (d.soort === "ticket") { if (!ticketsAan(userId)) throw fout("Zet eerst Tickets aan", 409); if (d.loket && loket(d.loket)?.weg !== 0) throw fout("Dit loket is er niet meer. Kies een ander."); }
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
  i = { ...i, dan: i.dan.map((d) => (d.soort === "omgeving" ? { soort: d.soort, omgeving: d.omgeving } : d)) }; // vaste volgorde: gebeurd.ts zoekt erop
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
/** Een omgeving verdwijnt: wat ernaartoe ging, gaat voortaan naar de omgeving die het overneemt. */
export function omgevingNaar(userId: number, van: number, naar: number) {
  for (const r of regelsVan(userId)) if (r.dan.some((d) => d.soort === "omgeving" && d.omgeving === van))
    db.prepare("UPDATE automatisch SET dan = ? WHERE id = ?").run(JSON.stringify(r.dan.map((d) => (d.soort === "omgeving" && d.omgeving === van ? { ...d, omgeving: naar } : d))), r.id);
}
/** Mail van dit adres of @bedrijf.nl hoort voortaan in deze omgeving. Was er al zo'n regel, dan wijst die nu hierheen. */
export function mailVoortaan(userId: number, adres: string, omgeving: { id: number; naam: string }) {
  const pattern = adres.trim().toLowerCase(), als: Als = { soort: "mail", voorwaarden: [{ field: "from", pattern }] }, dan: Dan[] = [{ soort: "omgeving", omgeving: omgeving.id }];
  const er = regelsVan(userId).find((r) => r.dan.length === 1 && r.dan[0].soort === "omgeving" && r.als.soort === "mail" && r.als.voorwaarden.length === 1 && r.als.voorwaarden[0].field === "from" && r.als.voorwaarden[0].pattern.toLowerCase() === pattern);
  const naam = `${pattern.replace(/^@/, "")}: ${omgeving.naam}`.slice(0, 100); if (er) { bewaar(userId, { naam, als, dan }, er.id); if (!er.aan) zet(er.id, true); } else bewaar(userId, { naam, als, dan });
}
export function verwijder(id: string) {
  db.transaction(() => { for (const [t, k] of [["automatisch_rij", "regel_id"], ["automatisch_gedaan", "regel_id"], ["automatisch", "id"]]) db.prepare(`DELETE FROM ${t} WHERE ${k} = ?`).run(id); })();
}
