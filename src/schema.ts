import type Database from "better-sqlite3";

/**
 * Tabellen maken die er nog niet zijn. Een opdracht zoals `npm run set-password` opent dezelfde database als een server die net start. Maakt
 * die server intussen ook tabellen, dan stopt SQLite soms met SQLITE_SCHEMA. Alles hier is IF NOT EXISTS, dus dan gewoon opnieuw.
 */
export function schema(db: Database.Database, sql: string, keren = 40) {
  for (let i = 1; ; i++) {
    try { db.exec(sql); return; } catch (err) { if ((err as { code?: string }).code !== "SQLITE_SCHEMA" || i >= keren) throw err; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
}
