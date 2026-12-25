export default { name: "Spotify-backup", sql: `
  CREATE TABLE IF NOT EXISTS spotify_koppeling (
    user_id INTEGER PRIMARY KEY, client_id TEXT NOT NULL, sleutel BLOB,  -- de verversleutel, versleuteld; NULL = opnieuw koppelen
    rechten TEXT NOT NULL DEFAULT '', spotify_id TEXT NOT NULL DEFAULT '', naam TEXT NOT NULL DEFAULT '', gekoppeld INTEGER NOT NULL,
    volgende INTEGER NOT NULL DEFAULT 0, gelukt INTEGER, fout TEXT
  );
  CREATE TABLE IF NOT EXISTS spotify_lijsten (
    user_id INTEGER NOT NULL, id TEXT NOT NULL, naam TEXT NOT NULL, eigenaar TEXT NOT NULL DEFAULT '', eigen INTEGER NOT NULL DEFAULT 0, tekst TEXT NOT NULL DEFAULT '',
    beeld TEXT NOT NULL DEFAULT '', snap TEXT NOT NULL DEFAULT '', aantal INTEGER NOT NULL DEFAULT 0, volgorde INTEGER NOT NULL DEFAULT 0,
    weg INTEGER,                               -- sinds wanneer hij niet meer in Spotify staat; de inhoud blijft hier
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE IF NOT EXISTS spotify_versies (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, lijst_id TEXT NOT NULL, snap TEXT NOT NULL, op INTEGER NOT NULL,
    aantal INTEGER NOT NULL, erbij INTEGER NOT NULL DEFAULT 0, eraf INTEGER NOT NULL DEFAULT 0, inhoud BLOB NOT NULL -- de nummers als ingepakte JSON
  );
  CREATE INDEX IF NOT EXISTS spotify_versies_lijst ON spotify_versies(user_id, lijst_id, op);
  CREATE TABLE IF NOT EXISTS spotify_bieb (
    user_id INTEGER NOT NULL, soort TEXT NOT NULL, uri TEXT NOT NULL, naam TEXT NOT NULL, maker TEXT NOT NULL DEFAULT '', album TEXT NOT NULL DEFAULT '',
    duur INTEGER NOT NULL DEFAULT 0, toegevoegd TEXT NOT NULL DEFAULT '', volgorde INTEGER NOT NULL DEFAULT 0, weg INTEGER, PRIMARY KEY (user_id, soort, uri)
  );
  CREATE TABLE IF NOT EXISTS spotify_geluisterd (
    user_id INTEGER NOT NULL, op TEXT NOT NULL, uri TEXT NOT NULL, naam TEXT NOT NULL, maker TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, op, uri)
  );
` };
