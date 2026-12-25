export default { name: "Automatisch: als dit gebeurt, doe dan dat", sql: `
  CREATE TABLE IF NOT EXISTS automatisch (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL,
    soort TEXT NOT NULL,                  -- mail | bestand | taak | afspraak | tijd (automatisch/regels.ts)
    als TEXT NOT NULL, dan TEXT NOT NULL, -- JSON
    aan INTEGER NOT NULL DEFAULT 1, gemaakt INTEGER NOT NULL,
    sinds INTEGER NOT NULL,               -- wat hiervoor gebeurde telt niet mee
    fout TEXT
  );
  CREATE INDEX IF NOT EXISTS automatisch_user ON automatisch(user_id, soort);
  CREATE TABLE IF NOT EXISTS automatisch_rij (
    id TEXT PRIMARY KEY, regel_id TEXT NOT NULL, user_id INTEGER NOT NULL,
    over TEXT NOT NULL, tijd INTEGER NOT NULL,
    poging INTEGER NOT NULL DEFAULT 0, volgende INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS automatisch_rij_volgende ON automatisch_rij(volgende);
  CREATE TABLE IF NOT EXISTS automatisch_gedaan (
    id TEXT PRIMARY KEY,                  -- regel en gebeurtenis: zo gebeurt niets twee keer
    regel_id TEXT NOT NULL, user_id INTEGER NOT NULL, op INTEGER NOT NULL,
    naam TEXT NOT NULL, gemaakt TEXT NOT NULL, fout TEXT
  );
  CREATE INDEX IF NOT EXISTS automatisch_gedaan_regel ON automatisch_gedaan(regel_id, op);
` };
