export default { name: "Facturen uit een ander programma", sql: `
  CREATE TABLE IF NOT EXISTS factuur_oud (
    factuur_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,   -- deze factuur maakte je ergens anders; hier staan alleen de gegevens
    file_id INTEGER,                                         -- de oorspronkelijke pdf in Bestanden, als je die meebracht
    gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS factuur_oud_user ON factuur_oud(user_id);
` };
