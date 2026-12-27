import { db } from "../db.js";

/** Hoe je de lijst met notities kunt zetten. Wat je vastzet staat altijd voorop. */
export const NOTITIEVOLGORDE = {
  gewijzigd: "updated DESC", gemaakt: "created DESC", titel: "title = '', title COLLATE NOCASE, updated DESC",
};
export type Notitievolgorde = keyof typeof NOTITIEVOLGORDE;

/** Wat er van een afvinklijstje klaar is, voor de notities op één bladzijde. Tellen gaat in de database: een notitie kan heel lang zijn. */
export function lijstjesVan(ids: number[]) {
  const rijen = db.prepare("SELECT id, length(body) - length(replace(body, ?, '')) AS open, length(body) - length(replace(body, ?, '')) AS klaar FROM user_notes WHERE id IN (SELECT value FROM json_each(?))")
    .all("☐", "☑", JSON.stringify(ids)) as { id: number; open: number; klaar: number }[];
  return new Map(rijen.filter((r) => r.open + r.klaar).map((r) => [r.id, { klaar: r.klaar, totaal: r.open + r.klaar }]));
}
