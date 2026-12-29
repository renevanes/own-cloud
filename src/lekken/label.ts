/**
 * Het label Vertrouwelijk op een bestand of map. Op een map geldt het voor alles wat erin zit. Wat vertrouwelijk is, gaat alleen met een link naar buiten als
 * daar een wachtwoord op zit en hij niet te lang werkt, en met de mail pas na een vraag (mail.ts). Wat er precies mag, kiest de eigenaar bij Regels.
 *
 * Er wordt niets weggehaald: een link zonder wachtwoord die er al was werkt niet zolang het label erop zit, en daarna weer wel. Uit een gedeelde map zonder
 * wachtwoord valt wat vertrouwelijk is er gewoon tussenuit. Binnen de cloud verandert er niets: delen met mensen gaat zoals altijd.
 *
 * Hier staat alleen het label zelf, zonder iets uit src/bestanden of de regels: store.ts neemt het mee bij verplaatsen en kopiëren. Wat er met een link mag
 * staat in labellink.ts.
 */
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";

export const LABEL_FEATURE = "vertrouwelijk-v1";
FEATURES.push(LABEL_FEATURE);

/** Dit ding en elke map erboven, van onder naar boven. */
const OMHOOG = "WITH RECURSIVE op(id, ouder, diep) AS (SELECT id, parent_id, 0 FROM files WHERE id = ? UNION ALL SELECT f.id, f.parent_id, op.diep + 1 FROM files f JOIN op ON f.id = op.ouder WHERE op.diep < 100)";
export interface Label { /** Waar het label op zit: het ding zelf, of een map erboven. */ op: number; eigen: boolean; naam: string }
/** Het label dat hier geldt, of null. */
export function labelVan(id: number | null): Label | null {
  if (id === null) return null;
  const r = db.prepare(`${OMHOOG} SELECT f.id, f.name FROM op JOIN file_labels l ON l.file_id = op.id JOIN files f ON f.id = op.id ORDER BY op.diep LIMIT 1`).get(id) as { id: number; name: string } | undefined;
  return r ? { op: r.id, eigen: r.id === id, naam: r.name } : null;
}
export const isVertrouwelijk = (id: number | null) => labelVan(id) !== null;
/** Alles waar iemand zelf een label op zette, zonder wat erin zit. Meestal een paar, vaak niets. */
export const labelsVan = (wie: number) => new Set(db.prepare("SELECT file_id FROM file_labels WHERE user_id = ?").pluck().all(wie) as number[]);

export function zetLabel(f: { id: number; user_id: number }, aan: boolean, nu = Date.now()) {
  if (aan) db.prepare("INSERT OR IGNORE INTO file_labels (file_id, user_id, label, created) VALUES (?,?,'vertrouwelijk',?)").run(f.id, f.user_id, nu);
  else db.prepare("DELETE FROM file_labels WHERE file_id = ?").run(f.id);
}
/** Verplaatst of gekopieerd uit een vertrouwelijke map: dan houdt het zijn label, ook als de nieuwe plek er geen heeft. */
export const labelMee = (f: { id: number; user_id: number }, was: boolean) => { if (was && !isVertrouwelijk(f.id)) zetLabel(f, true); };
