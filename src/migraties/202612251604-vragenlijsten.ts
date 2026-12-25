export default { name: "Vragenlijsten en peilingen", sql: `
  CREATE TABLE IF NOT EXISTS vragenlijsten (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, titel TEXT NOT NULL, uitleg TEXT NOT NULL DEFAULT '',
    vragen TEXT NOT NULL,                       -- lijst van vragen (src/vragenlijsten/vragen.ts)
    status TEXT NOT NULL DEFAULT 'concept',     -- concept, open of dicht
    tot INTEGER, anoniem INTEGER NOT NULL DEFAULT 0,
    samen INTEGER NOT NULL DEFAULT 0,           -- wie antwoordde, ziet ook de uitslag
    token TEXT UNIQUE, link_tot INTEGER, herinnerd INTEGER, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS vragenlijsten_user ON vragenlijsten(user_id);
  CREATE TABLE IF NOT EXISTS vragenlijst_wie (
    lijst_id TEXT NOT NULL, user_id INTEGER NOT NULL, klaar INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (lijst_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS vragenlijst_wie_user ON vragenlijst_wie(user_id);
  -- Bij een anonieme lijst zijn user_id, naam en gemaakt leeg. Zonder rowid is ook de volgorde van binnenkomst niet te zien.
  CREATE TABLE IF NOT EXISTS vragenlijst_antwoorden (
    id TEXT PRIMARY KEY, lijst_id TEXT NOT NULL, user_id INTEGER, naam TEXT NOT NULL DEFAULT '', antwoorden TEXT NOT NULL, gemaakt INTEGER
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS vragenlijst_antwoorden_lijst ON vragenlijst_antwoorden(lijst_id);
  CREATE INDEX IF NOT EXISTS vragenlijst_antwoorden_user ON vragenlijst_antwoorden(user_id);
` };
