export default { name: "Agenda's, contacten en taken bijhouden", sql: `
  CREATE TABLE IF NOT EXISTS bijhouden_bron (       -- één account bij een andere dienst
    koppeling_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    omgeving INTEGER,                               -- waar het hier komt; leeg is de vaste omgeving
    wissen INTEGER NOT NULL DEFAULT 0,              -- 1 = taken en contacten die daar weg zijn, hier ook weggooien
    gekozen INTEGER NOT NULL DEFAULT 0,             -- 1 = iemand koos al wat er mee moet
    gekeken INTEGER, wacht INTEGER NOT NULL DEFAULT 0, fout TEXT, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bijhouden_bron_user ON bijhouden_bron(user_id);
  CREATE TABLE IF NOT EXISTS bijhouden_plek (       -- één agenda, takenlijst of adresboek daar
    id INTEGER PRIMARY KEY AUTOINCREMENT, koppeling_id TEXT NOT NULL, user_id INTEGER NOT NULL,
    soort TEXT NOT NULL,                            -- agenda | taken | contacten
    extern TEXT NOT NULL, adres TEXT,               -- hoe de dienst het noemt, en waar het te lezen is
    naam TEXT NOT NULL, kleur TEXT,
    eigen INTEGER NOT NULL DEFAULT 1,               -- 0 = van een ander, zoals een agenda die iemand daar deelt
    voorstel INTEGER NOT NULL DEFAULT 0,            -- 1 = staat vast aangevinkt
    gewoon INTEGER NOT NULL DEFAULT 0,              -- 1 = de gewone takenlijst van dat account
    aan INTEGER NOT NULL DEFAULT 0,
    doel INTEGER,                                   -- de agenda of lijst hier; 0 = Mijn taken
    merk TEXT,                                      -- vanaf hier vragen we of er iets veranderde
    vol INTEGER, gekeken INTEGER, gelukt INTEGER,   -- voor het laatst alles vergeleken; gekeken; en dat lukte
    mis INTEGER NOT NULL DEFAULT 0, fout TEXT,      -- zoveel konden we niet lezen
    dubbel INTEGER,                                 -- een eigen agenda met dezelfde afspraken
    weg INTEGER,                                    -- sinds wanneer hij daar niet meer staat
    gemaakt INTEGER NOT NULL,
    UNIQUE (koppeling_id, soort, extern)
  );
  CREATE INDEX IF NOT EXISTS bijhouden_plek_user ON bijhouden_plek(user_id);
  CREATE INDEX IF NOT EXISTS bijhouden_plek_doel ON bijhouden_plek(doel);
  CREATE TABLE IF NOT EXISTS bijhouden_ding (       -- één afspraak (of reeks) of taak daar
    plek_id INTEGER NOT NULL, extern TEXT NOT NULL, user_id INTEGER NOT NULL,
    versie TEXT NOT NULL,                           -- verandert als het daar verandert
    hier TEXT,                                      -- wat er hier bij hoort: de afspraken, of het nummer van de taak
    daar TEXT,                                      -- bij een taak: wat er daar het laatst stond
    weg INTEGER NOT NULL DEFAULT 0,                 -- 1 = daar weggegooid
    PRIMARY KEY (plek_id, extern)
  );
  CREATE INDEX IF NOT EXISTS bijhouden_ding_user ON bijhouden_ding(user_id);
` };
