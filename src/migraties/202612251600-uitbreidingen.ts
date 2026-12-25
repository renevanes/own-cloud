export default { name: "Uitbreidingen", sql: `
  CREATE TABLE IF NOT EXISTS uitbreiding_pakketten (
    id TEXT PRIMARY KEY,                  -- sha-256 van het bestand: een ander bestand is een ander pakket
    naam_id TEXT NOT NULL, versie TEXT NOT NULL, html TEXT NOT NULL, bron TEXT,
    lijst INTEGER NOT NULL DEFAULT 0,     -- door de eigenaar goedgekeurd voor iedereen
    toegevoegd INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS uitbreidingen (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam_id TEXT NOT NULL, pakket TEXT NOT NULL,
    rechten TEXT NOT NULL,                -- JSON: wat deze persoon toestond, nooit meer dan het pakket vraagt
    geheimen TEXT NOT NULL,               -- JSON met sleutels voor diensten van buiten, versleuteld
    gemaakt INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uitbreidingen_user ON uitbreidingen(user_id, naam_id);
  CREATE TABLE IF NOT EXISTS uitbreiding_opslag (
    id TEXT PRIMARY KEY, uitbreiding_id TEXT NOT NULL, user_id INTEGER NOT NULL, sleutel TEXT NOT NULL, waarde TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS uitbreiding_opslag_van ON uitbreiding_opslag(uitbreiding_id);
` };
