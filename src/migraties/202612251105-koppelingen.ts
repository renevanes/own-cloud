export default { name: "Koppelingen met andere diensten", sql: `
  CREATE TABLE IF NOT EXISTS koppelingen (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, dienst TEXT NOT NULL, naam TEXT NOT NULL,
    velden TEXT NOT NULL,                 -- wat je invulde, versleuteld (koppelingen/index.ts)
    gedeeld INTEGER NOT NULL DEFAULT 0,   -- iedereen in deze cloud mag hem gebruiken
    gemaakt INTEGER NOT NULL, gelukt INTEGER, fout TEXT
  );
  CREATE INDEX IF NOT EXISTS koppelingen_user ON koppelingen(user_id);
` };
