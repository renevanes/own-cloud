/** Meer domeinen in één cloud, en meer adressen per persoon of postvak. Uitleg: src/domeinen/index.ts. */
export default { name: "Meer domeinen en adressen", sql: `
  CREATE TABLE IF NOT EXISTS domeinen (
    domein TEXT PRIMARY KEY, code TEXT NOT NULL,  -- de code die in de DNS moet staan
    bewezen INTEGER,                      -- sinds wanneer vaststaat dat het domein van de eigenaar is
    gemaakt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS adressen (adres TEXT PRIMARY KEY, user_id INTEGER NOT NULL, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS adressen_user ON adressen(user_id);
` };
