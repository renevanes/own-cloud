export default { name: "Klantpagina", sql: `
  -- Eén pagina per klant (src/klantpagina). Zonder token_hash is er geen link; wat erop staat, blijft dan klaarstaan.
  CREATE TABLE IF NOT EXISTS klant_paginas (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL UNIQUE,
    token_hash TEXT UNIQUE,
    link TEXT,                               -- dezelfde link, op slot met de sleutel van deze cloud: zo kun je hem later nog eens kopiëren
    password_hash TEXT, expires INTEGER NOT NULL DEFAULT 0,
    tekst TEXT NOT NULL DEFAULT '',
    vragen INTEGER NOT NULL DEFAULT 1,       -- mag je klant op de pagina iets vragen
    boeken TEXT,                             -- de boekingspagina waarmee je klant zelf een afspraak maakt
    vanzelf TEXT NOT NULL DEFAULT '',        -- wat er vanzelf op komt zodra het klaar is: offerte,factuur,uren
    opened INTEGER NOT NULL DEFAULT 0, last_opened INTEGER,
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS klant_paginas_user ON klant_paginas(user_id);
  CREATE TABLE IF NOT EXISTS klant_pagina_dingen (
    pagina_id TEXT NOT NULL, user_id INTEGER NOT NULL,
    soort TEXT NOT NULL,                     -- offerte | factuur | uren | bestand | afspraak | vragen
    ding TEXT NOT NULL,                      -- het nummer ervan; bij een afspraak de uid, want een rijnummer kan later van een andere afspraak zijn
    gemaakt INTEGER NOT NULL, PRIMARY KEY (pagina_id, soort, ding)
  );
  CREATE INDEX IF NOT EXISTS klant_pagina_dingen_ding ON klant_pagina_dingen(soort, ding);
  CREATE TABLE IF NOT EXISTS klant_vragen (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL,
    naam TEXT NOT NULL, tekst TEXT NOT NULL, gemaakt INTEGER NOT NULL,
    antwoord TEXT NOT NULL DEFAULT '', beantwoord INTEGER
  );
  CREATE INDEX IF NOT EXISTS klant_vragen_klant ON klant_vragen(klant_id, gemaakt);
` };
