export default { name: "Inloggen met een bedrijfsaccount, en met je cloud bij andere programma's", sql: `
  CREATE TABLE IF NOT EXISTS inlog_aanbieders (
    id TEXT PRIMARY KEY,
    soort TEXT NOT NULL,                  -- microsoft | google | ander
    naam TEXT NOT NULL,
    adres TEXT NOT NULL,                  -- waar we de gegevens van de aanbieder vinden
    issuer TEXT NOT NULL,                 -- hoe de aanbieder zichzelf noemt
    client_id TEXT NOT NULL,
    geheim TEXT NOT NULL,                 -- versleuteld
    domein TEXT NOT NULL DEFAULT '',      -- bij Google: alleen accounts van dit domein
    tweestap INTEGER NOT NULL DEFAULT 0,  -- 1 = de aanbieder vraagt zelf al een tweede stap
    aan INTEGER NOT NULL DEFAULT 1,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS inlog_koppelingen (
    aanbieder_id TEXT NOT NULL,
    sub TEXT NOT NULL,                    -- vast nummer van het account bij de aanbieder
    user_id INTEGER NOT NULL,
    account TEXT NOT NULL DEFAULT '',     -- om te laten zien
    created INTEGER NOT NULL,
    laatst INTEGER,
    PRIMARY KEY (aanbieder_id, sub)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS inlog_koppelingen_wie ON inlog_koppelingen(aanbieder_id, user_id);
  CREATE TABLE IF NOT EXISTS inlog_adressen (
    user_id INTEGER PRIMARY KEY,
    adres TEXT NOT NULL                   -- hiermee mag iemand de eerste keer binnenkomen
  );
  CREATE UNIQUE INDEX IF NOT EXISTS inlog_adressen_adres ON inlog_adressen(adres);
  CREATE TABLE IF NOT EXISTS oidc_programmas (
    id TEXT PRIMARY KEY,
    naam TEXT NOT NULL,
    geheim TEXT NOT NULL,                 -- alleen de hash
    terug TEXT NOT NULL,                  -- JSON: adressen waar iemand na het inloggen heen mag
    voor TEXT,                            -- JSON: nummers van mensen; NULL = iedereen
    aan INTEGER NOT NULL DEFAULT 1,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oidc_codes (
    hash TEXT PRIMARY KEY, programma TEXT NOT NULL, user_id INTEGER NOT NULL, inhoud TEXT NOT NULL, tot INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oidc_akkoord (
    user_id INTEGER NOT NULL, programma TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, programma)
  );
` };
