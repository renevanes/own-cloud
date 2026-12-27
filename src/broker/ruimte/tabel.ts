/** De tabel voor extra ruimte. */
import type { Db } from "../db.js";

/** `cents` is het maandbedrag voor alle bijgekochte stappen samen: wie eerder kocht, houdt zijn prijs. */
export const ruimteTabellen = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS ruimte (
    order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, stappen INTEGER NOT NULL DEFAULT 0, cents INTEGER NOT NULL DEFAULT 0,
    gratis_gb INTEGER NOT NULL DEFAULT 0, gratis_gebruikers INTEGER NOT NULL DEFAULT 0, gemeld INTEGER NOT NULL DEFAULT 0);
`);
