/** De tabel voor meekijken. */
import type { Db } from "./db.js";

export const meekijkTabellen = (db: Db) => db.exec(`CREATE TABLE IF NOT EXISTS helper_bewijzen (
  hash TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, naam TEXT NOT NULL, bedrijf TEXT NOT NULL, tot INTEGER NOT NULL)`);
