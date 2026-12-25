/** Meekijken met toestemming (src/meekijken): wat iemand toestond, en wat de helper bekeek. */
export default { name: "Meekijken met toestemming", sql: `
  CREATE TABLE IF NOT EXISTS meekijk_toestemming (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, code_hash TEXT NOT NULL UNIQUE, delen TEXT NOT NULL, gemaakt INTEGER NOT NULL, tot INTEGER NOT NULL,
    begonnen INTEGER, gestopt INTEGER, gestopt_door TEXT, wie TEXT NOT NULL DEFAULT '', bedrijf TEXT NOT NULL DEFAULT '', bevestigd INTEGER NOT NULL DEFAULT 0, token_hash TEXT UNIQUE);
  CREATE INDEX IF NOT EXISTS idx_meekijk_toestemming_user ON meekijk_toestemming(user_id, gemaakt);
  CREATE TABLE IF NOT EXISTS meekijk_log (id TEXT PRIMARY KEY, toestemming_id TEXT NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, soort TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS idx_meekijk_log ON meekijk_log(toestemming_id, at);
` };
