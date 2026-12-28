/** De rij met mail die nog weg moet (post.ts). De inhoud staat er versleuteld in. */
import type { Db } from "./db.js";

export const postTabel = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS post (id INTEGER PRIMARY KEY AUTOINCREMENT, aan TEXT, soort TEXT, inhoud BLOB NOT NULL, kenmerk TEXT, pogingen INTEGER NOT NULL DEFAULT 0, volgende_at INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS post_beurt ON post(soort, volgende_at);
`);
