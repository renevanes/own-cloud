/**
 * Wat er nog binnenkomt van een import of van mail uit een ander postvak. Dat is één keer, geen groei: het telt mee bij de vraag of alles past, en de
 * dagen dat het liep tellen niet mee bij hoe hard een server gewoon groeit (verloop.ts). Alles staat in de database, dus elke server weet dit.
 */
import { db } from "../db.js";
import { ophalenLoopt, teHalen } from "../mail/telling.js";
import { storageUsage } from "../users.js";

/** Uitgepakt is een archief ongeveer zo groot; dezelfde maat als bij het begin van een upload (import/persistent.ts). */
const UITGEPAKT = 1.2, DAG = 864e5;
/** Een bijlage staat ook los op de schijf, dus een mail kost meer dan hij bij de aanbieder groot is (web/shared/periodekeuze.js). */
const OP_SCHIJF = 1.8;
interface Klus { user_id: number; uploads: string; progress: string }

/** Wat iemand heeft staan, zonder de archieven die nog verwerkt moeten worden. */
export const zonderArchieven = (user: number) => (storageUsage().get(user)?.total ?? 0)
  - (db.prepare("SELECT COALESCE(SUM(received),0) FROM import_uploads u WHERE user_id=? AND NOT EXISTS (SELECT 1 FROM import_jobs j WHERE j.status='running' AND instr(j.uploads, u.id))").pluck().get(user) as number);

/** Zoveel bytes kunnen er op elke server nog bij komen. Een schatting, naar boven afgerond. */
export function komtNog(now = Date.now()): number {
  const klussen = db.prepare("SELECT user_id, uploads, progress FROM import_jobs WHERE status IN ('queued','running','paused') AND cancelled = 0").all() as Klus[], inKlus = new Set<string>();
  let n = teHalen(now) * OP_SCHIJF;
  for (const k of klussen) {
    const ids = JSON.parse(k.uploads) as string[], had = (JSON.parse(k.progress) as { had?: number }).had; ids.forEach((id) => inKlus.add(id));
    const groot = ids.reduce((som, id) => som + ((db.prepare("SELECT size FROM import_uploads WHERE id = ?").pluck().get(id) as number | undefined) ?? 0), 0);
    n += Math.max(0, groot * UITGEPAKT - (had === undefined ? 0 : Math.max(0, zonderArchieven(k.user_id) - had)));
  }
  // Een upload waar al dagen niemand naar omkijkt komt er waarschijnlijk niet meer.
  for (const u of db.prepare("SELECT id, size, received FROM import_uploads WHERE created > ?").all(now - 2 * DAG) as { id: string; size: number; received: number }[]) if (!inKlus.has(u.id)) n += u.size - u.received + u.size * UITGEPAKT;
  return Math.round(n);
}

/** Liep er sinds dit moment iets dat veel ineens binnenhaalt? */
export const haaldeBinnen = (sinds: number, now = Date.now()) => ophalenLoopt(now)
  || !!db.prepare("SELECT 1 FROM import_jobs WHERE created <= ? AND (status IN ('queued','running') OR COALESCE(finished, updated) >= ?) LIMIT 1").get(now, sinds)
  || !!db.prepare("SELECT 1 FROM import_uploads WHERE created >= ? LIMIT 1").get(sinds);
