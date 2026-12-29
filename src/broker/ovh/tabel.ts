/** De servers die de Dienst bij OVHcloud huurt (uitleg in stand.ts). */
import type { Db } from "../db.js";

export const ovhTabel = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS ovh_servers (
    id TEXT PRIMARY KEY, order_id TEXT REFERENCES orders(id) ON DELETE SET NULL, plek TEXT NOT NULL, formaat TEXT NOT NULL, stand TEXT NOT NULL,
    node TEXT, cluster TEXT, soort TEXT, script BLOB, bestelling INTEGER, dienst TEXT, dienst_id INTEGER, taak INTEGER, ipv4 TEXT, ipv6 TEXT,
    betaald_tot TEXT, vast_tot TEXT, opgezegd INTEGER NOT NULL DEFAULT 0, prijs INTEGER NOT NULL DEFAULT 0, fout TEXT, pogingen INTEGER NOT NULL DEFAULT 0,
    volgende_at INTEGER NOT NULL DEFAULT 0, sinds INTEGER NOT NULL, gekeken_at INTEGER NOT NULL DEFAULT 0, gemaakt_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ovh_servers_order ON ovh_servers(order_id);
`);
