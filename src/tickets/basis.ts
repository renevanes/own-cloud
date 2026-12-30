/** Wat elk deel van Tickets nodig heeft: de rijen, de loketten met wie erachter zit, en wie een ticket mag zien. */
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { groep, groepenVan, isGroepslid, ledenVan } from "../groepen/index.js";
import { rechtVoor } from "../rechten/stand.js";
import { metRecht } from "../rollen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { fout, mensen, naam } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";

export const DEEL = "tickets", TICKETS_FEATURE = "tickets-v1";
export const ticketsDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(TICKETS_FEATURE) ? "Je servers worden nog bijgewerkt. Tickets kunnen zodra alle dataservers de nieuwste versie draaien." : null);
export const ticketsAan = (ik?: number) => onderdeelAan(DEEL, ik) && !ticketsDicht();

export const SOORTEN = ["storing", "vraag", "probleem", "wijziging"] as const, STANDEN = ["nieuw", "bezig", "wacht", "extern", "opgelost", "dicht"] as const;
export type Soort = (typeof SOORTEN)[number];
export type Stand = (typeof STANDEN)[number];
/** Hier moet nog iets aan gebeuren (voor in een WHERE). */
export const OPEN = "('nieuw','bezig','wacht','extern')", IS_OPEN = "(t.stand IN ('nieuw','bezig','wacht','extern'))";
export const isOpen = (s: Stand) => s !== "opgelost" && s !== "dicht";
export interface Ticket {
  id: number; loket: number; soort: Soort; stand: Stand; titel: string; tekst: string; keuze: number | null; melder: number | null; door: number | null; wie: number | null;
  gevolg: number; haast: number; voorrang: number; hoort_bij: number | null; gemaakt: number; gewijzigd: number; gereageerd: number | null; opgelost: number | null; gesloten: number | null; heropend: number;
  reageer_voor: number | null; klaar_voor: number | null; wacht_sinds: number | null; gewacht: number; gewaarschuwd: number; reactie_op_tijd: number | null; op_tijd: number | null; duur: number | null;
  oplossing: string; cijfer: number | null; akkoord: "" | "gevraagd" | "goed" | "nee"; akkoord_door: number | null; akkoord_op: number | null; akkoord_reden: string;
  plan_van: number | null; plan_tot: number | null; risico: number | null; terugweg: string; bron: string; sleutel: string | null;
}
export interface Loket { id: number; naam: string; uitleg: string; groep_id: number | null; volgorde: number; weg: number }
export interface Keuze { id: number; loket: number; naam: string; uitleg: string; soort: Soort; gevolg: number; haast: number; akkoord: "" | "leiding" | "eigenaar"; vragen: string[]; stappen: string[]; volgorde: number; weg: number }

export const rij = (id: number) => db.prepare("SELECT * FROM tickets WHERE id = ?").get(id) as Ticket | undefined;
/** Wie iets doet zonder account: de klant op zijn eigen pagina, of iemand die mailt (buiten.ts). In de database staat dan geen nummer. */
export const BUITEN = -1;
/** Meldde de cloud het zelf, dan is dat 0. Leeg: iemand die hier niet meer werkt. */
export const wieIs = (id: number | null) => ({ id, naam: id === 0 ? "" : id === null ? null : naam(id) });

// ───────── Loketten ─────────
const alle = () => db.prepare("SELECT * FROM ticket_loketten ORDER BY volgorde, id").all() as Loket[];
export const loketten = () => alle().filter((l) => !l.weg);
export const loket = (id: number) => db.prepare("SELECT * FROM ticket_loketten WHERE id = ?").get(id) as Loket | undefined;
/** De groep achter het loket. Bestaat die niet meer, dan komt het bij de eigenaar en wie het recht heeft: er blijft nooit iets liggen waar niemand bij kan. */
const groepVan = (l: Loket) => (l.groep_id !== null && groep(l.groep_id) ? l.groep_id : null);
export const behandelaars = (l: Loket): number[] => { const g = groepVan(l), kan = new Set(mensen().map((m) => m.id)); return (g === null ? metRecht("tickets") : ledenVan(g).map((x) => x.id)).filter((id) => kan.has(id)); };
/** Zonder groep: de eigenaar en wie het recht kreeg. Noodhulp telt niet mee, want in een ticket staat wat mensen aan elkaar schrijven. */
export const zitAchter = (ik: number, l: Loket) => { const g = groepVan(l); return g === null ? ik === OWNER_ID || rechtVoor(ik, "recht-tickets")?.mag === true : isGroepslid(g, ik); };
export const mijnLoketten = (ik: number) => alle().filter((l) => zitAchter(ik, l)).map((l) => l.id);

export const keuzes = (ook = false) => (db.prepare(`SELECT * FROM ticket_keuzes ${ook ? "" : "WHERE weg = 0"} ORDER BY volgorde, id`).all() as (Omit<Keuze, "vragen" | "stappen"> & { vragen: string; stappen: string })[]).map((k): Keuze => ({ ...k, vragen: JSON.parse(k.vragen), stappen: JSON.parse(k.stappen) }));
export const keuze = (id: number | null) => (id === null ? undefined : keuzes(true).find((k) => k.id === id));

/** Zo begint het, zodat iedereen meteen iets kan melden. De eigenaar past alles daarna aan. */
const BEGIN: [naam: string, uitleg: string, soort: Soort, gevolg: number, haast: number, akkoord: Keuze["akkoord"], vragen: string[], stappen: string[]][] = [
  ["Er doet iets niet", "Een programma, je mail of een apparaat werkt niet goed.", "storing", 3, 2, "", ["Wat zie je op je scherm?", "Sinds wanneer?"], []],
  ["Ik kan niet inloggen", "Je wachtwoord vergeten, of je komt er niet meer in.", "storing", 3, 1, "", ["Waar wil je inloggen?"], []],
  ["Ergens bij kunnen", "Een map, een postvak of een app die je nodig hebt voor je werk.", "vraag", 3, 2, "leiding", ["Waar wil je bij kunnen?", "Tot wanneer heb je het nodig?"], []],
  ["Nieuw apparaat of programma", "Een laptop, telefoon, scherm of een programma.", "vraag", 3, 3, "leiding", ["Wat heb je nodig?", "Waar heb je het voor nodig?"], ["Bestellen", "Klaarmaken en bijwerken", "Op de lijst met apparaten zetten", "Uitgeven"]],
  ["Er komt een nieuwe collega", "Dan staat alles klaar op de eerste dag.", "vraag", 3, 2, "", ["Hoe heet de nieuwe collega?", "Wat is de eerste werkdag?", "Bij welk team?"], ["Account maken", "In de goede groepen zetten", "Apparaat klaarmaken", "Laten zien hoe het werkt"]],
  ["Iemand gaat weg", "Zodat werk goed wordt overgedragen en toegang stopt.", "vraag", 3, 2, "", ["Wie gaat er weg?", "Wat is de laatste werkdag?", "Wie neemt het werk over?"], ["Werk en bestanden overdragen", "Apparaten terug", "Account sluiten"]],
  ["Iets dat niet klopt of onveilig is", "Vreemde mail, een verloren telefoon of gegevens op de verkeerde plek.", "storing", 2, 1, "", ["Wat is er gebeurd?", "Wanneer merkte je het?"], ["Schade beperken", "Uitzoeken wat er precies gebeurde", "Kijken of het een datalek is"]],
];
export function begin() {
  if (ticketsDicht() || db.prepare("SELECT 1 FROM ticket_loketten LIMIT 1").get()) return;
  const taal = taalVoor(OWNER_ID), t = (s: string) => vertaalBericht(taal, s, { los: true });
  db.transaction(() => {
    const id = Number(db.prepare("INSERT INTO ticket_loketten (naam, uitleg, gemaakt) VALUES (?,?,?)").run("IT", t("Computers, telefoons, programma's en toegang."), Date.now()).lastInsertRowid);
    BEGIN.forEach(([naam_, uitleg, soort, gevolg, haast, akkoord, vragen, stappen], i) => zetKeuze({ loket: id, naam: t(naam_), uitleg: t(uitleg), soort, gevolg, haast, akkoord, vragen: vragen.map(t), stappen: stappen.map(t), volgorde: i }));
  })();
}
export function zetKeuze(k: Omit<Keuze, "id" | "weg">, id?: number): number {
  const w = [k.loket, k.naam, k.uitleg, k.soort, k.gevolg, k.haast, k.akkoord, JSON.stringify(k.vragen), JSON.stringify(k.stappen), k.volgorde];
  if (id === undefined) return Number(db.prepare("INSERT INTO ticket_keuzes (loket, naam, uitleg, soort, gevolg, haast, akkoord, vragen, stappen, volgorde) VALUES (?,?,?,?,?,?,?,?,?,?)").run(...w).lastInsertRowid);
  if (!db.prepare("UPDATE ticket_keuzes SET loket=?, naam=?, uitleg=?, soort=?, gevolg=?, haast=?, akkoord=?, vragen=?, stappen=?, volgorde=? WHERE id=? AND weg=0").run(...w, id).changes) throw fout(404, "Deze keuze bestaat niet meer");
  return id;
}

// ───────── Wie mag wat zien ─────────
/** Een ticket zien: wie het meldde of het voor een ander invulde, wie het oplost, wie achter het loket zit, wie meekijkt en wie erover beslist. */
export const zichtSql = (ik: number, t = "t") => `(${t}.melder = ${Number(ik)} OR ${t}.door = ${Number(ik)} OR ${t}.wie = ${Number(ik)} OR ${t}.loket IN (${mijnLoketten(ik).join(",") || "-1"}) OR EXISTS (SELECT 1 FROM ticket_mensen m WHERE m.ticket_id = ${t}.id AND m.user_id = ${Number(ik)}))`;
export const behandelt = (ik: number, t: Pick<Ticket, "loket" | "wie">) => { if (ik === BUITEN) return false; if (t.wie === ik) return true; const l = loket(t.loket); return !!l && zitAchter(ik, l); };
export const magZien = (ik: number, id: number) => !!db.prepare(`SELECT 1 FROM tickets t WHERE t.id = ? AND ${zichtSql(ik)}`).get(id);
export function zie(ik: number, id: number): Ticket { const t = Number.isSafeInteger(id) ? rij(id) : undefined; if (!t || !magZien(ik, id)) throw fout(404, "Dit ticket is er niet, of je mag het niet zien"); return t; }
export function achter(ik: number, id: number): Ticket { const t = zie(ik, id); if (!behandelt(ik, t)) throw fout(403, "Dit kan alleen wie achter het loket zit"); return t; }
/** Iedereen die dit ticket kan lezen, zonder de cloud zelf. */
export const lezers = (t: Ticket): number[] => { const l = loket(t.loket); return [...new Set([t.melder, t.door, t.wie, ...(l ? behandelaars(l) : []), ...(db.prepare("SELECT user_id FROM ticket_mensen WHERE ticket_id = ?").pluck().all(t.id) as number[])])].filter((id): id is number => !!id); };
export { fout, naam };
