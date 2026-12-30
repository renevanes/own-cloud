/** Keren dat er ineens veel tegelijk weg was of veranderde bij iemand (src/ineens). `wat` en `door` zijn JSON. `ineens_mail`: waar een mail stond voordat hij in de prullenbak ging. */
export default { name: "Ineens veel tegelijk", sql: `
  CREATE TABLE IF NOT EXISTS ineens (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, van INTEGER NOT NULL, tot INTEGER NOT NULL, wat TEXT NOT NULL,
    door TEXT NOT NULL DEFAULT '[]', stand TEXT NOT NULL, terug INTEGER NOT NULL DEFAULT 0, klaar INTEGER);
  CREATE INDEX IF NOT EXISTS ineens_user ON ineens (user_id, van);
  CREATE TABLE IF NOT EXISTS ineens_mail (ineens_id TEXT NOT NULL, message_id INTEGER NOT NULL, folder TEXT NOT NULL, PRIMARY KEY (ineens_id, message_id));
` };
