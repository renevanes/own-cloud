/**
 * Wanneer je cloud zijn back-up weer test (de opdracht `drill` in jobs.ts). De vaste ronde (service.ts) en het scherm Back-uptests
 * (src/zekerheid/backuptests.ts) rekenen er allebei mee, zodat op het scherm staat wat er ook echt gebeurt.
 *
 * Een test haalt alles op uit elke opslagplaats, en dat kan verkeer kosten. Mislukt hij, dan wacht je cloud daarom elke keer langer.
 */
import type Database from "better-sqlite3";

const UUR = 3600e3, DAG = 24 * UUR;
/** Zo lang wacht hij na de eerste, tweede, derde en vierde mislukte test op rij. Daarna net zo lang als tussen gewone tests, en nooit langer dan dat. */
const WACHT = [UUR, 6 * UUR, DAG, 3 * DAG];

/** Vanaf dit moment is de volgende test aan de beurt; null als er nog nooit getest is. Ook een test met de knop telt mee. */
export function volgendeTest(db: Database.Database, elkeDagen: number): number | null {
  const laatste = db.prepare("SELECT ts, level FROM cluster_events WHERE kind = 'drill' ORDER BY id DESC LIMIT 1").get() as { ts: number; level: string } | undefined, gewoon = elkeDagen * DAG;
  if (!laatste) return null;
  if (laatste.level === "info") return laatste.ts + gewoon;
  const opRij = db.prepare("SELECT COUNT(*) FROM cluster_events WHERE kind = 'drill' AND id > (SELECT COALESCE(MAX(id), 0) FROM cluster_events WHERE kind = 'drill' AND level = 'info')").pluck().get() as number;
  return laatste.ts + Math.min(WACHT[opRij - 1] ?? gewoon, gewoon);
}

/** Moet er nu een test beginnen? Niet als er al een loopt of klaarstaat. */
export function testNodig(db: Database.Database, elkeDagen: number, nu = Date.now()): boolean {
  if (db.prepare("SELECT 1 FROM cluster_jobs WHERE type = 'drill' AND status IN ('pending','running')").get()) return false;
  return nu >= (volgendeTest(db, elkeDagen) ?? 0);
}
