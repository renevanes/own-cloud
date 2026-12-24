export default { name: "Oude versies van bestanden", sql: `
  CREATE TABLE IF NOT EXISTS file_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, file_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    size INTEGER NOT NULL, sha256 TEXT NOT NULL, path TEXT NOT NULL,
    updated INTEGER NOT NULL,             -- wanneer deze inhoud was gewijzigd
    vervangen INTEGER NOT NULL            -- wanneer er iets anders voor in de plaats kwam
  );
  CREATE INDEX IF NOT EXISTS file_versions_file ON file_versions(file_id, vervangen);
  CREATE INDEX IF NOT EXISTS file_versions_user ON file_versions(user_id, vervangen);
  CREATE INDEX IF NOT EXISTS file_versions_path ON file_versions(path);
` };
