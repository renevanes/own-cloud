export default { name: "Bestanden archiveren", sql: `
  CREATE TABLE IF NOT EXISTS opslag_archief (         -- wat iemand archiveerde: wanneer, en hoe het daar kwam (src/opslag/archief). De keuze zelf staat in opslag_vast
    file_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, sinds INTEGER NOT NULL, door TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS opslag_archief_user ON opslag_archief(user_id);
  CREATE TABLE IF NOT EXISTS opslag_terug (           -- wordt uit het archief gehaald, of staat sinds kort weer klaar
    file_id INTEGER NOT NULL, user_id INTEGER NOT NULL, gevraagd INTEGER NOT NULL, klaar INTEGER,
    PRIMARY KEY (file_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS opslag_terug_user ON opslag_terug(user_id, gevraagd);
  CREATE TABLE IF NOT EXISTS archief_beeld (          -- het kleine voorbeeld van een foto in het diepe archief; path leeg = die foto is niet te lezen
    sha256 TEXT PRIMARY KEY, path TEXT
  );
  CREATE INDEX IF NOT EXISTS archief_beeld_path ON archief_beeld(path);
` };
