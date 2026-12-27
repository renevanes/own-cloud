import type Database from "better-sqlite3";

/**
 * Een opdracht zoals `npm run set-password` opent dezelfde database als een server die net start. Maakt die server intussen ook tabellen, dan
 * stopt SQLite soms met SQLITE_SCHEMA. Dan gewoon opnieuw: geef hier alleen werk dat je veilig nog eens kunt doen.
 */
export function bijBotsing<T>(werk: () => T, keren = 40): T {
  for (let i = 1; ; i++) {
    try { return werk(); } catch (err) { if ((err as { code?: string }).code !== "SQLITE_SCHEMA" || i >= keren) throw err; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
}
/** Tabellen maken die er nog niet zijn. Alles hier is IF NOT EXISTS. */
export const schema = (db: Database.Database, sql: string, keren?: number) => bijBotsing(() => { db.exec(sql); }, keren);
