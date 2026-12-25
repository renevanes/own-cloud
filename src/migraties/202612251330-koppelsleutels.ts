export default { name: "Sleutels voor andere programma's", sql: `
  CREATE TABLE IF NOT EXISTS koppelsleutels (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL,
    hash TEXT NOT NULL,                   -- alleen de vingerafdruk; de sleutel zelf zie je één keer
    rechten TEXT NOT NULL,                -- JSON-lijst (platform/sleutels.ts)
    generation INTEGER NOT NULL,          -- nieuw wachtwoord of overal uitloggen: de sleutel vervalt
    gemaakt INTEGER NOT NULL, verloopt INTEGER, laatst INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS koppelsleutels_hash ON koppelsleutels(hash);
  CREATE INDEX IF NOT EXISTS koppelsleutels_user ON koppelsleutels(user_id);
` };
