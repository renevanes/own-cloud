export default { name: "Foto's bewerken en albums delen met een link", sql: `
  CREATE TABLE IF NOT EXISTS foto_bewerkingen (
    photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
    recept TEXT NOT NULL,                 -- wat er met het origineel gebeurt; het origineel zelf verandert nooit
    gewijzigd INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS album_links (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE, password_hash TEXT,
    created INTEGER NOT NULL, expires INTEGER NOT NULL, opened INTEGER NOT NULL DEFAULT 0, last_opened INTEGER
  );
  CREATE INDEX IF NOT EXISTS album_links_album ON album_links(album_id);
` };
