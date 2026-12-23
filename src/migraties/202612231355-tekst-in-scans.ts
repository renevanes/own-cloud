export default { name: "Tekst in scans", sql: `
  CREATE TABLE IF NOT EXISTS file_text (
    file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
    sha256 TEXT NOT NULL,                 -- bij welke inhoud de tekst hoort
    status TEXT NOT NULL, pogingen INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL, updated INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS file_text_status ON file_text(status);
  CREATE INDEX IF NOT EXISTS file_text_user ON file_text(user_id);
` };
