/** Tabellen voor klussen (meedenken, overzetten, bouwen) en het collectief (leden, wensen, jaarcijfers). Bedragen in centen. */
import type { Db } from "../db.js";

export const samenTabellen = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS klussen (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, soort TEXT NOT NULL, titel TEXT NOT NULL,
    stand TEXT NOT NULL, ticket_id TEXT, wens_id TEXT, reken TEXT, voorstel TEXT, tarief INTEGER, kwartieren INTEGER, meer INTEGER, meer_reden TEXT,
    prijs INTEGER, geldig_tot TEXT, akkoord_at INTEGER, meteen INTEGER NOT NULL DEFAULT 0, gestopt_at INTEGER, te_betalen INTEGER, klaar_at INTEGER,
    betaald_at INTEGER, payment_id TEXT, bericht_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS klussen_order ON klussen(order_id);
  CREATE TABLE IF NOT EXISTS klus_uren (
    id INTEGER PRIMARY KEY AUTOINCREMENT, klus_id TEXT NOT NULL REFERENCES klussen(id) ON DELETE CASCADE, staff_id TEXT, dag TEXT NOT NULL,
    kwartieren INTEGER NOT NULL, wat TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS collectief_leden (customer_id TEXT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE, sinds INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS wensen (
    id TEXT PRIMARY KEY, titel TEXT NOT NULL, tekst TEXT NOT NULL, stand TEXT NOT NULL, door TEXT REFERENCES customers(id) ON DELETE SET NULL,
    doel INTEGER, antwoord TEXT, begonnen_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS wens_stemmen (
    wens_id TEXT NOT NULL REFERENCES wensen(id) ON DELETE CASCADE, customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE, at INTEGER NOT NULL,
    PRIMARY KEY (wens_id, customer_id));
  CREATE TABLE IF NOT EXISTS wens_bijdragen (
    wens_id TEXT NOT NULL REFERENCES wensen(id) ON DELETE CASCADE, customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, cents INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (wens_id, customer_id));
  CREATE TABLE IF NOT EXISTS collectief_jaren (jaar INTEGER PRIMARY KEY, cijfers TEXT NOT NULL, at INTEGER NOT NULL);
`);
