export default { name: "Foto's op inhoud", sql: `
  CREATE TABLE IF NOT EXISTS foto_inhoud (
    photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
    model TEXT NOT NULL,                  -- met welk zoekmodel bekeken; een ander model kijkt opnieuw
    vector TEXT NOT NULL DEFAULT '',      -- 768 getallen van 1 byte, base64; leeg = kon niet worden bekeken
    updated INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS foto_inhoud_user ON foto_inhoud(user_id);
` };
