export default { name: "Seintjes naar andere programma's", sql: `
  CREATE TABLE IF NOT EXISTS seintjes (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, adres TEXT NOT NULL,
    soorten TEXT NOT NULL,                -- JSON-lijst: ["task.created", …] (platform/seintjes.ts)
    geheim TEXT NOT NULL,                 -- waarmee we ondertekenen, versleuteld
    sleutel_id TEXT,                      -- gemaakt door een programma met deze sleutel; gaat ook daarmee weg
    aan INTEGER NOT NULL DEFAULT 1, gemaakt INTEGER NOT NULL,
    gelukt INTEGER, mis_sinds INTEGER, fout TEXT
  );
  CREATE INDEX IF NOT EXISTS seintjes_user ON seintjes(user_id);
  CREATE TABLE IF NOT EXISTS seintjes_rij (
    id TEXT PRIMARY KEY, seintje_id TEXT NOT NULL, user_id INTEGER NOT NULL,
    soort TEXT NOT NULL, over TEXT NOT NULL, tijd INTEGER NOT NULL,
    poging INTEGER NOT NULL DEFAULT 0, volgende INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS seintjes_rij_volgende ON seintjes_rij(volgende);
  CREATE INDEX IF NOT EXISTS seintjes_rij_seintje ON seintjes_rij(seintje_id, soort, over);
` };
