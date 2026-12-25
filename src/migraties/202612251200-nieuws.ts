export default { name: "Nieuws", sql: `
  CREATE TABLE IF NOT EXISTS nieuws_bronnen (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, url TEXT NOT NULL, naam TEXT NOT NULL DEFAULT '',
    alleen TEXT NOT NULL DEFAULT '',          -- begin van de link (zonder https://www.): alleen die artikelen
    gemaakt INTEGER NOT NULL, etag TEXT NOT NULL DEFAULT '', gelukt INTEGER, volgende INTEGER NOT NULL DEFAULT 0, fout TEXT,
    UNIQUE (user_id, url)
  );
  CREATE TABLE IF NOT EXISTS nieuws_berichten (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bron_id INTEGER, bron TEXT NOT NULL,
    guid TEXT NOT NULL, titel TEXT NOT NULL, link TEXT NOT NULL DEFAULT '', beeld TEXT NOT NULL DEFAULT '', maker TEXT NOT NULL DEFAULT '', datum INTEGER NOT NULL,
    tekst TEXT NOT NULL DEFAULT '[]',         -- alinea's als JSON, zonder opmaak
    heel INTEGER NOT NULL DEFAULT 0,          -- 1 = de tekst komt van de pagina zelf
    gelezen INTEGER, bewaard INTEGER,
    UNIQUE (user_id, bron_id, guid)
  );
  CREATE INDEX IF NOT EXISTS nieuws_berichten_datum ON nieuws_berichten(user_id, datum);
` };
