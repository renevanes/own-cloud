export default { name: "Wegwerpadressen", sql: `
  CREATE TABLE IF NOT EXISTS wegwerpadressen (
    localpart TEXT PRIMARY KEY, user_id INTEGER NOT NULL, doel TEXT NOT NULL,  -- waar je het voor gebruikt
    aan INTEGER NOT NULL DEFAULT 1, gemaakt INTEGER NOT NULL, aantal INTEGER NOT NULL DEFAULT 0, laatst INTEGER
  );
  CREATE INDEX IF NOT EXISTS wegwerpadressen_user ON wegwerpadressen(user_id);
` };
