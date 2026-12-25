/** Tabellen voor wederverkopers. Een koppeling heeft een begin en een einde, zodat oude maanden blijven kloppen als een klant overgaat. */
import type { Db } from "../db.js";

export function wederverkoopTabellen(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wederverkopers (
      id TEXT PRIMARY KEY, naam TEXT NOT NULL, accent TEXT, email TEXT, telefoon TEXT, website TEXT,
      hulp INTEGER NOT NULL DEFAULT 1, actief INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS wederverkoper_aandeel (
      wederverkoper_id TEXT NOT NULL REFERENCES wederverkopers(id), vanaf TEXT NOT NULL, procent REAL NOT NULL, PRIMARY KEY (wederverkoper_id, vanaf));
    CREATE TABLE IF NOT EXISTS wederverkoper_staff (
      staff_id TEXT PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE, wederverkoper_id TEXT NOT NULL REFERENCES wederverkopers(id));
    CREATE TABLE IF NOT EXISTS wederverkoper_codes (
      code TEXT PRIMARY KEY REFERENCES invites(code), wederverkoper_id TEXT NOT NULL REFERENCES wederverkopers(id));
    CREATE TABLE IF NOT EXISTS wederverkoper_clouds (
      id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      wederverkoper_id TEXT NOT NULL REFERENCES wederverkopers(id), vanaf INTEGER NOT NULL, tot INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS wederverkoper_clouds_nu ON wederverkoper_clouds(order_id) WHERE tot IS NULL;
    CREATE INDEX IF NOT EXISTS wederverkoper_clouds_van ON wederverkoper_clouds(wederverkoper_id);
    CREATE TABLE IF NOT EXISTS wederverkoper_berichten (
      announcement_id TEXT PRIMARY KEY REFERENCES announcements(id), wederverkoper_id TEXT NOT NULL REFERENCES wederverkopers(id));
    CREATE TABLE IF NOT EXISTS wederverkoper_doorgezet (ticket_id TEXT PRIMARY KEY REFERENCES tickets(id), at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS wederverkoper_uitbetaald (
      wederverkoper_id TEXT NOT NULL REFERENCES wederverkopers(id), maand TEXT NOT NULL, bedrag TEXT NOT NULL, kenmerk TEXT,
      staff_id TEXT, at INTEGER NOT NULL, PRIMARY KEY (wederverkoper_id, maand));
    CREATE TABLE IF NOT EXISTS betaling_vergoeding (payment_id TEXT PRIMARY KEY REFERENCES payments(id) ON DELETE CASCADE, cents INTEGER NOT NULL);
  `);
  // Eerder ging een aandeel over de omzet. Zulke afspraken blijven zo tot de Dienst ze zelf omzet.
  if (!(db.prepare("PRAGMA table_info(wederverkoper_aandeel)").all() as { name: string }[]).some((k) => k.name === "over")) db.exec("ALTER TABLE wederverkoper_aandeel ADD COLUMN over TEXT NOT NULL DEFAULT 'omzet'");
}
