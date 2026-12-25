/** Kinderaccounts (src/gezin/kinderen.ts): de afspraken per kind, wat het vroeg en wat daarop het antwoord was, en mail die wacht. */
export default { name: "Kinderaccounts", sql: `
  CREATE TABLE IF NOT EXISTS kinderen (user_id INTEGER PRIMARY KEY, niveau TEXT NOT NULL, mail TEXT NOT NULL, buiten TEXT NOT NULL, stil_aan INTEGER NOT NULL, stil_van TEXT NOT NULL, stil_tot TEXT NOT NULL, geboren TEXT, sinds INTEGER NOT NULL, door INTEGER NOT NULL);
  -- soort: adres (wat = mailadres) of delen (wat = bijvoorbeeld bestand:12). stand: open, goed of nee.
  CREATE TABLE IF NOT EXISTS kind_vragen (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, soort TEXT NOT NULL, wat TEXT NOT NULL, naam TEXT NOT NULL DEFAULT '', stand TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(user_id, soort, wat));
  CREATE TABLE IF NOT EXISTS mail_wacht (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, van TEXT NOT NULL, raw_path TEXT NOT NULL, dedup TEXT NOT NULL, plek TEXT NOT NULL, spam INTEGER NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, UNIQUE(user_id, dedup));
  CREATE INDEX IF NOT EXISTS mail_wacht_pad ON mail_wacht(raw_path);
` };
