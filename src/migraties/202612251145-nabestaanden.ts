export default { name: "Nabestaanden", sql: `
  CREATE TABLE IF NOT EXISTS nabestaanden (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, delen TEXT NOT NULL, dagen INTEGER NOT NULL,
    code_hash TEXT NOT NULL UNIQUE, gemaakt INTEGER NOT NULL,
    -- Een aanvraag die loopt: wanneer, door wie, vanaf wanneer het open gaat en hoeveel berichten de eigenaar al kreeg.
    gevraagd INTEGER, aanvrager TEXT, vanaf INTEGER, tot INTEGER, gemeld INTEGER NOT NULL DEFAULT 0,
    gestopt INTEGER, geopend INTEGER
  );
  CREATE INDEX IF NOT EXISTS nabestaanden_user ON nabestaanden(user_id);
` };
