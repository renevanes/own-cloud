/** De wachtlijst: mensen die klant willen worden. Eén regel per e-mailadres. */
import type { Db } from "../db.js";

export function wachtlijstTabellen(db: Db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS wachtlijst (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, naam TEXT NOT NULL, voor TEXT, bundel TEXT, tekst TEXT, taal TEXT NOT NULL, via TEXT NOT NULL,
    stand TEXT NOT NULL DEFAULT 'wacht', created_at INTEGER NOT NULL, bevestigd_at INTEGER, besluit_at INTEGER, staff_id TEXT,
    mail_at INTEGER, mails INTEGER NOT NULL DEFAULT 0, bericht_at INTEGER, pogingen INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS wachtlijst_stand ON wachtlijst(stand, created_at);
`);
  // Sinds clouds die de aanbieder beheert: wil iemand dat, of regelt hij het zelf in de app?
  if (!(db.prepare("PRAGMA table_info(wachtlijst)").all() as { name: string }[]).some((c) => c.name === "hoe")) db.exec("ALTER TABLE wachtlijst ADD COLUMN hoe TEXT NOT NULL DEFAULT 'zelf'");
}
