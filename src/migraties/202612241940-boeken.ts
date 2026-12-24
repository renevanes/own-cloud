export default { name: "Boekingspagina's", sql: `
  CREATE TABLE IF NOT EXISTS boekingspaginas (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, titel TEXT NOT NULL,
    keuzes TEXT NOT NULL,                 -- duur, dagen, tijden (calendar/boeken.ts)
    aan INTEGER NOT NULL DEFAULT 1, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS boekingspaginas_user ON boekingspaginas(user_id);
  CREATE TABLE IF NOT EXISTS boekingen (
    id TEXT PRIMARY KEY, pagina_id TEXT NOT NULL, user_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL,
    naam TEXT NOT NULL, gemaakt INTEGER NOT NULL, eind INTEGER NOT NULL, afgezegd INTEGER
  );
  CREATE INDEX IF NOT EXISTS boekingen_pagina ON boekingen(pagina_id, eind);
  CREATE INDEX IF NOT EXISTS boekingen_user ON boekingen(user_id);
` };
