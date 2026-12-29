import { contactAccessSql } from "../contacten/boeken.js";
import { db } from "../db.js";
import { maakGedrag } from "../gedrag.js";

/** Hoe Mail werkt: wat openen, vegen, beantwoorden en versturen doet. Het scherm staat in web/features/mailgedrag.js. */
const VEGEN = ["archive", "trash", "gelezen", "ster", "later", "niets"];
export const mailgedrag = maakGedrag("mailgedrag", {
  gelezen: ["meteen", "3", "10", "zelf"], afbeeldingen: ["vragen", "contacten", "altijd"], weergave: ["opmaak", "tekst"], daarna: ["lijst", "volgende"],
  rechts: VEGEN, links: ["trash", ...VEGEN.filter((v) => v !== "trash")], voorbeeld: ["ja", "nee"], regels: ["laatst", "ruim", "compact", "regel"], kopjes: ["dag", "geen"], rondje: ["ja", "nee"], leesvenster: ["rechts", "onder", "uit"], aantal: ["50", "25", "100"],
  ongedaan: ["10", "0", "5", "20", "30"], antwoord: ["afzender", "allen"], citaat: ["ja", "nee"], handtekening: ["altijd", "nieuw"], beantwoord: ["laten", "archive"],
  bijlage: ["ja", "nee"], bevestig: ["nee", "ja"],
}, { ochtend: "08:00", avond: "18:00" });

/** Staat deze afzender in de contacten van deze persoon? */
export const isContact = (userId: number, adres: string | null) => !!adres && !!db.prepare(`SELECT 1 FROM contacts c WHERE ${contactAccessSql("c")} AND lower(email) = ?`).get(userId, userId, adres.toLowerCase());

/** Een beantwoord bericht uit de inbox halen, als deze persoon dat zo koos. Geeft terug of dat gebeurde. */
export function naAntwoord(userId: number, postvak: number, berichtId: number | undefined): boolean {
  if (!berichtId || mailgedrag.van(userId).beantwoord !== "archive") return false;
  return db.prepare("UPDATE messages SET folder = 'archive' WHERE id = ? AND user_id = ? AND folder = 'inbox'").run(berichtId, postvak).changes > 0;
}
