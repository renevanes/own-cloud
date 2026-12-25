export default { name: "Gedeelde post verdelen", sql: `
  CREATE TABLE IF NOT EXISTS gesprek_team (
    postvak_id INTEGER NOT NULL, thread_key TEXT NOT NULL,
    wie INTEGER,                          -- wie dit gesprek op zich nam; NULL = nog niemand
    klaar_id INTEGER,                     -- afgehandeld tot en met dit bericht; komt er daarna iets binnen, dan staat het weer open
    updated INTEGER NOT NULL,
    PRIMARY KEY (postvak_id, thread_key)
  );
  CREATE INDEX IF NOT EXISTS gesprek_team_wie ON gesprek_team(wie);
  CREATE TABLE IF NOT EXISTS gesprek_notities (
    id INTEGER PRIMARY KEY AUTOINCREMENT, postvak_id INTEGER NOT NULL, thread_key TEXT NOT NULL,
    user_id INTEGER NOT NULL, tekst TEXT NOT NULL, created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS gesprek_notities_gesprek ON gesprek_notities(postvak_id, thread_key, id);
` };
