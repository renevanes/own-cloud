export default { name: "Apps", sql: `
  CREATE TABLE IF NOT EXISTS app_pakketten (
    id TEXT PRIMARY KEY,                  -- sha-256 van het bestand: een ander bestand is een ander pakket
    naam_id TEXT NOT NULL, versie TEXT NOT NULL, html TEXT NOT NULL, bron TEXT,
    lijst INTEGER NOT NULL DEFAULT 0,     -- door de eigenaar goedgekeurd voor iedereen
    toegevoegd INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS apps (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam_id TEXT NOT NULL, pakket TEXT NOT NULL,
    rechten TEXT NOT NULL,                -- JSON: wat deze persoon toestond, nooit meer dan het pakket vraagt
    geheimen TEXT NOT NULL,               -- JSON met sleutels voor diensten van buiten, versleuteld
    gemaakt INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS apps_user ON apps(user_id, naam_id);
  CREATE TABLE IF NOT EXISTS app_opslag (
    id TEXT PRIMARY KEY, app_id TEXT NOT NULL, user_id INTEGER NOT NULL, sleutel TEXT NOT NULL, waarde TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS app_opslag_van ON app_opslag(app_id);
` };
