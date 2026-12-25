export default { name: "E-reader", sql: `
  -- Het boek zelf staat in Bestanden. Hier staat waar je bent, per inhoud (sha256): hernoemen of verplaatsen verandert dus niets.
  CREATE TABLE IF NOT EXISTS ereader_boeken (
    user_id INTEGER NOT NULL, sha256 TEXT NOT NULL, titel TEXT NOT NULL DEFAULT '', maker TEXT NOT NULL DEFAULT '', kaft BLOB,
    hoofdstuk INTEGER NOT NULL DEFAULT 0, teken INTEGER NOT NULL DEFAULT 0, deel REAL NOT NULL DEFAULT 0, klaar INTEGER NOT NULL DEFAULT 0,
    gelezen INTEGER NOT NULL DEFAULT 0,       -- wanneer voor het laatst: de nieuwste plek wint
    PRIMARY KEY (user_id, sha256)
  );
  CREATE TABLE IF NOT EXISTS ereader_merken (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, sha256 TEXT NOT NULL,
    hoofdstuk INTEGER NOT NULL, van INTEGER NOT NULL, tot INTEGER NOT NULL, -- van = tot: een bladwijzer
    tekst TEXT NOT NULL DEFAULT '', notitie TEXT NOT NULL DEFAULT '', gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ereader_merken_boek ON ereader_merken(user_id, sha256);
` };
