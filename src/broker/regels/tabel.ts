/** De tabellen voor regels per klant. */
import type { Db } from "../db.js";

export const regelTabellen = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS klant_regels (groep_id TEXT PRIMARY KEY, regels TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS bundel_onderdelen (bundel TEXT PRIMARY KEY, zonder TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS cloud_kent (order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, kent TEXT NOT NULL, stand TEXT, at INTEGER NOT NULL);
`);
