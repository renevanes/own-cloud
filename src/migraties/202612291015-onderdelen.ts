/**
 * Alle onderdelen van je cloud en van de accounts bij je aanbieders (src/cluster/onderdelen), en wat eraan veranderde. Vult zichzelf weer
 * als het leeg is; alleen de wijzigingen van vroeger zijn dan weg. Geheimen staan er nooit in (onderdelen/schoon.ts).
 */
export default { name: "Alle onderdelen van je cloud", sql: `
  CREATE TABLE IF NOT EXISTS onderdelen (
    id TEXT PRIMARY KEY,                 -- kort, vast kenmerk uit aanbieder, soort en nummer
    aanbieder TEXT NOT NULL,             -- id van de adapter, 'manual' voor een eigen machine of 'cloud' voor wat van je cloud zelf is
    soort TEXT NOT NULL,
    nummer TEXT NOT NULL,                -- zoals het bij de aanbieder heet
    naam TEXT NOT NULL,
    regio TEXT,
    type TEXT,
    stand TEXT,
    gb INTEGER,
    maand REAL,                          -- euro per maand, alleen als de aanbieder dat er zelf bij zegt
    hoort TEXT NOT NULL,                 -- 'cloud', 'rest' (van deze cloud, maar niet meer in gebruik) of 'account'
    los INTEGER NOT NULL DEFAULT 0,      -- 1 = nergens aan vast, kost misschien onnodig geld
    daar TEXT,                           -- JSON: wat de aanbieder zegt; NULL als die er niets over zegt
    hier TEXT,                           -- JSON: wat je cloud zelf weet
    aan TEXT NOT NULL DEFAULT '[]',      -- JSON: de id's waar het aan vastzit
    anders TEXT NOT NULL DEFAULT '[]',   -- JSON: wat bij de aanbieder anders staat dan je cloud het weet
    ruw TEXT,                            -- JSON: alle technische gegevens, zonder geheimen
    eerst INTEGER NOT NULL,
    gewijzigd INTEGER NOT NULL,
    weg INTEGER                          -- sinds wanneer het er niet meer is
  );
  CREATE TABLE IF NOT EXISTS onderdeel_log (
    id INTEGER PRIMARY KEY,
    onderdeel TEXT NOT NULL,
    at INTEGER NOT NULL,
    wat TEXT NOT NULL,                   -- 'nieuw', 'weg', 'terug', 'naam', 'type', 'aan' of 'feit:<naam>'
    oud TEXT,
    nieuw TEXT,
    door TEXT NOT NULL                   -- waardoor: 'taak:move', 'update', 'prijs', 'cloud', 'buiten' …
  );
  CREATE INDEX IF NOT EXISTS onderdeel_log_onderdeel ON onderdeel_log(onderdeel, at);
  CREATE INDEX IF NOT EXISTS onderdeel_log_at ON onderdeel_log(at);
` };
