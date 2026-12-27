/** Losse dingen naar een andere omgeving (src/omgevingen/breng.ts): wat er verhuisde, zodat het terug kan. */
export default { name: "Losse dingen verplaatsen tussen omgevingen", sql: `
  CREATE TABLE IF NOT EXISTS omgeving_verhuis (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    van INTEGER,                             -- de omgeving waar het vandaan kwam
    naar INTEGER NOT NULL,
    kopie INTEGER NOT NULL DEFAULT 0,        -- 1 = het origineel bleef staan
    naam TEXT NOT NULL DEFAULT '',           -- bij één ding: hoe het heet
    aantal TEXT NOT NULL DEFAULT '{}',       -- per soort hoeveel
    op INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS omgeving_verhuis_user ON omgeving_verhuis(user_id, op);
  CREATE TABLE IF NOT EXISTS omgeving_verhuis_stap (
    verhuis_id TEXT NOT NULL, nr INTEGER NOT NULL, user_id INTEGER NOT NULL,
    soort TEXT NOT NULL,
    stappen TEXT NOT NULL,                   -- per ding wat het was en wat het werd
    PRIMARY KEY (verhuis_id, nr)
  );
  CREATE INDEX IF NOT EXISTS omgeving_verhuis_stap_user ON omgeving_verhuis_stap(user_id);
` };
