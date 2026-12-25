/** Het team (src/team): akkoord vragen op een bestand, mededelingen, verlof, en lijstjes voor in en uit dienst. */
export default { name: "Team", sql: `
  CREATE TABLE IF NOT EXISTS akkoorden (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, bestand INTEGER NOT NULL, naam TEXT NOT NULL, vraag TEXT NOT NULL DEFAULT '', tot TEXT, created INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_akkoorden_user ON akkoorden(user_id, created);
  CREATE TABLE IF NOT EXISTS akkoord_wie (akkoord_id INTEGER NOT NULL, user_id INTEGER NOT NULL, goed INTEGER, reden TEXT NOT NULL DEFAULT '', versie TEXT, at INTEGER, PRIMARY KEY (akkoord_id, user_id));
  CREATE INDEX IF NOT EXISTS idx_akkoord_wie_user ON akkoord_wie(user_id, goed);
  CREATE TABLE IF NOT EXISTS mededelingen (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, groep_id INTEGER, titel TEXT NOT NULL, tekst TEXT NOT NULL DEFAULT '', bevestig INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, herinnerd INTEGER);
  CREATE INDEX IF NOT EXISTS idx_mededelingen_created ON mededelingen(created);
  CREATE TABLE IF NOT EXISTS mededeling_gelezen (mededeling_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (mededeling_id, user_id));
  CREATE TABLE IF NOT EXISTS afwezig (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, soort TEXT NOT NULL, van TEXT NOT NULL, tot TEXT NOT NULL, half INTEGER NOT NULL DEFAULT 0, notitie TEXT NOT NULL DEFAULT '', stand TEXT NOT NULL, door INTEGER, reden TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_afwezig_user ON afwezig(user_id, van);
  CREATE INDEX IF NOT EXISTS idx_afwezig_tot ON afwezig(tot);
  CREATE TABLE IF NOT EXISTS verlof_recht (user_id INTEGER NOT NULL, jaar INTEGER NOT NULL, dagen REAL NOT NULL, PRIMARY KEY (user_id, jaar));
` };
