export default { name: "Podcasts: misschien gemist", sql: `
  -- Wat afliep terwijl je misschien sliep, met de plek waar je zeker nog wakker was.
  CREATE TABLE IF NOT EXISTS podcast_gemist (
    aflevering_id INTEGER PRIMARY KEY REFERENCES podcast_afleveringen(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, plek INTEGER NOT NULL, op INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS podcast_gemist_user ON podcast_gemist(user_id, op);
` };
