/**
 * Oude versies van een bestand. Komt er nieuwe inhoud in een bestaand bestand (vanaf je computer, door te bewerken of met "Nieuwe
 * versie uploaden"), dan blijft de vorige inhoud nog een tijd (src/bewaren.ts) bewaard. De inhoud staat op schijf onder haar eigen SHA-256, net als
 * de bestanden zelf, dus de back-up en het kopiëren naar andere servers gaan vanzelf goed.
 *
 * Versies tellen mee voor de ruimte van de eigenaar, maar mogen zijn cloud nooit vol maken: wordt de ruimte krap, dan gaan de oudste
 * vanzelf weg.
 */
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { removeUnreferencedFiles, storageLimit, storageUsage } from "../users.js";
import { versieAantal, versieDagen } from "../bewaren.js";
import { magAnders } from "./bewaard.js";
import { blocked, getFile, type FileRow } from "./basis.js";

export const VERSIES_FEATURE = "versies-v1";
/** Zoveel als niemand iets anders kiest (src/bewaren.ts). */
export const MAX_VERSIES = 50;
/** Is er meer dan dit deel van iemands ruimte in gebruik, dan maken oude versies plaats. */
const KRAP = 0.9;

export interface VersieRow { id: number; file_id: number; user_id: number; size: number; sha256: string; path: string; updated: number; vervangen: number }

/** Een server van vóór deze versie kent de tabel niet: dan vervangen we zoals altijd, zonder oude versie. */
export const kan = () => !runtime.featureMissing(VERSIES_FEATURE);

export function wis(rijen: { id: number; path: string }[]): string[] {
  const weg = db.prepare("DELETE FROM file_versions WHERE id = ?");
  for (const r of rijen) weg.run(r.id);
  return rijen.map((r) => r.path);
}

/** Maakt plaats als iemands ruimte bijna op is, de oudste versies eerst. */
function maakPlaats(user: number): string[] {
  const limiet = storageLimit(user);
  let teveel = limiet > 0 ? (storageUsage().get(user)?.total ?? 0) - limiet * KRAP : 0;
  if (teveel <= 0) return [];
  const weg: VersieRow[] = [];
  for (const v of db.prepare("SELECT * FROM file_versions WHERE user_id = ? ORDER BY vervangen, id").all(user) as VersieRow[]) {
    if (teveel <= 0) break;
    weg.push(v); teveel -= v.size;
  }
  return wis(weg);
}

/**
 * Bewaart wat er nu in het bestand staat, vlak voordat er iets anders in komt; `werk` zet dat andere erin. Alles gaat in één keer.
 * Geeft wat er daarna misschien van de schijf kan (removeUnreferencedFiles kijkt zelf of iets nog in gebruik is).
 */
export function vervang(file: FileRow, werk: () => void, bewaar = true): string[] {
  if (bewaar) magAnders(file);
  return db.transaction(() => {
    const weg = file.path ? [file.path] : [];
    // Een leeg bestand is er alleen omdat een programma het klaarzette voordat het de inhoud stuurde.
    if (bewaar && file.path && file.size && kan())
      db.prepare("INSERT INTO file_versions (file_id, user_id, size, sha256, path, updated, vervangen) VALUES (?,?,?,?,?,?,?)").run(file.id, file.user_id, file.size, file.sha256, file.path, file.updated, Date.now());
    werk();
    if (!kan()) return weg;
    weg.push(...wis(db.prepare("SELECT id, path FROM file_versions WHERE file_id = ? ORDER BY vervangen DESC, id DESC LIMIT -1 OFFSET ?").all(file.id, versieAantal(file.user_id)) as VersieRow[]));
    return [...weg, ...maakPlaats(file.user_id)];
  })();
}

/** De oude inhoud komt terug; wat er nu in staat wordt zelf een oude versie. */
export function zetVersieTerug(file: FileRow, v: VersieRow): FileRow {
  removeUnreferencedFiles(vervang(file, () => {
    wis([v]);
    db.prepare("UPDATE files SET size=?, sha256=?, path=?, updated=? WHERE id=?").run(v.size, v.sha256, v.path, Date.now(), file.id);
  }));
  return getFile(file.id)!;
}

export function wisVersies(user: number) {
  removeUnreferencedFiles(db.transaction(() => wis(db.prepare("SELECT id, path FROM file_versions WHERE user_id = ?").all(user) as VersieRow[]))());
}

/** Elk uur: wat te oud is gaat weg, en wie weinig ruimte over heeft krijgt plaats. */
export function purgeVersies(now = Date.now()) {
  if (!runtime.isLeader() || blocked() || !kan()) return;
  removeUnreferencedFiles(db.transaction(() => [
    ...(db.prepare("SELECT DISTINCT user_id FROM file_versions").pluck().all() as number[]).flatMap((wie) => [
      ...wis(db.prepare("SELECT id, path FROM file_versions WHERE user_id = ? AND vervangen < ?").all(wie, now - versieDagen(wie) * 864e5) as VersieRow[]), ...maakPlaats(wie)]),
  ])());
}

