export default { name: "Bestanden ontvangen met een link", sql: `
  CREATE TABLE IF NOT EXISTS ontvang_links (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, file_id INTEGER NOT NULL, -- de map waar alles in komt
    token_hash TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, expires INTEGER NOT NULL,
    max_bytes INTEGER NOT NULL, bytes INTEGER NOT NULL DEFAULT 0, aantal INTEGER NOT NULL DEFAULT 0, laatst INTEGER
  );
  CREATE INDEX IF NOT EXISTS ontvang_links_map ON ontvang_links(file_id);
` };
