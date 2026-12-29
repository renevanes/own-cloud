/** De tabellen voor prijzen. */
import type { Db } from "../db.js";

export const prijsTabellen = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS prijs_basis (order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, bundel TEXT NOT NULL, plek TEXT NOT NULL, kosten INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS prijs_herzieningen (id TEXT PRIMARY KEY, ingang TEXT NOT NULL, door TEXT, at INTEGER NOT NULL, ingetrokken_at INTEGER);
  CREATE TABLE IF NOT EXISTS prijs_wijzigingen (
    herziening_id TEXT NOT NULL REFERENCES prijs_herzieningen(id), order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    oud TEXT NOT NULL, nieuw TEXT NOT NULL, kosten_oud INTEGER NOT NULL, kosten_nieuw INTEGER NOT NULL, stand TEXT NOT NULL,
    bericht_id TEXT, gemaild INTEGER NOT NULL DEFAULT 0, volgende_at INTEGER NOT NULL DEFAULT 0, klaar_at INTEGER, PRIMARY KEY (herziening_id, order_id));
  CREATE TABLE IF NOT EXISTS prijs_jaar (order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, per_maand INTEGER NOT NULL, cents INTEGER NOT NULL, herinnerd_at INTEGER);
`);
