export default { name: "Google Drive bijhouden", sql: `
  CREATE TABLE IF NOT EXISTS gdrive_bron (
    koppeling_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    mapnaam TEXT NOT NULL,                   -- zo gaat de map in Bestanden heten
    map_id INTEGER,                          -- die map, zodra het begonnen is
    keuze TEXT NOT NULL DEFAULT '{}',        -- welke mappen en soorten (json, keuze.ts)
    aan INTEGER NOT NULL DEFAULT 0,          -- 0 = alleen kijken wat er is, nog niets ophalen
    wortel TEXT,                             -- hoe Google "Mijn Drive" noemt
    fase TEXT NOT NULL DEFAULT 'lijst',      -- lijst = alles op een rij zetten | bij = alleen nog wat er verandert
    blad TEXT,                               -- waar we waren in de lijst
    token TEXT,                              -- vanaf hier vragen we wat er veranderde
    pas INTEGER NOT NULL DEFAULT 1,          -- de hoeveelste keer dat we de hele lijst lezen
    rekenen INTEGER NOT NULL DEFAULT 0,      -- 1 = opnieuw bepalen wat er mee moet
    gekeken INTEGER, compleet INTEGER,       -- voor het laatst gekeken; voor het eerst alles binnen
    wacht INTEGER NOT NULL DEFAULT 0, fout TEXT, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS gdrive_bron_user ON gdrive_bron(user_id);
  CREATE TABLE IF NOT EXISTS gdrive_ding (
    koppeling_id TEXT NOT NULL, drive_id TEXT NOT NULL, user_id INTEGER NOT NULL,
    ouder TEXT, naam TEXT NOT NULL, soort TEXT NOT NULL, is_map INTEGER NOT NULL,
    grootte INTEGER NOT NULL DEFAULT 0, gewijzigd INTEGER NOT NULL DEFAULT 0,
    sha TEXT,                                -- vingerafdruk volgens Google; leeg bij documenten van Google zelf
    versie TEXT NOT NULL, dicht INTEGER NOT NULL DEFAULT 0,
    pas INTEGER NOT NULL, weg INTEGER NOT NULL DEFAULT 0,  -- weg = in Google weggegooid
    mee INTEGER NOT NULL DEFAULT 0, reden TEXT NOT NULL DEFAULT '',
    file_id INTEGER,                         -- het bestand of de map hier
    gezet TEXT, gezet_sha TEXT, gezet_ouder INTEGER, gezet_naam TEXT,  -- wat we er het laatst neerzetten, en waar
    verplaatst INTEGER NOT NULL DEFAULT 0,
    hier TEXT NOT NULL DEFAULT '',           -- weg = hier weggegooid | anders = hier ook veranderd
    mis TEXT, keer INTEGER NOT NULL DEFAULT 0, opnieuw INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (koppeling_id, drive_id)
  );
  CREATE INDEX IF NOT EXISTS gdrive_ding_mee ON gdrive_ding(koppeling_id, mee, is_map);
  CREATE INDEX IF NOT EXISTS gdrive_ding_file ON gdrive_ding(file_id);
  CREATE INDEX IF NOT EXISTS gdrive_ding_user ON gdrive_ding(user_id);
` };
