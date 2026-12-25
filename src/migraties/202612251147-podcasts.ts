export default { name: "Podcasts", sql: `
  CREATE TABLE IF NOT EXISTS podcasts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, feed TEXT NOT NULL,
    titel TEXT NOT NULL DEFAULT '', maker TEXT NOT NULL DEFAULT '', beeld TEXT NOT NULL DEFAULT '', tekst TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
    gevolgd INTEGER,                          -- sinds wanneer (ms); leeg = alleen bekeken
    melding INTEGER NOT NULL DEFAULT 0, snelheid REAL, begin INTEGER NOT NULL DEFAULT 0, eind INTEGER NOT NULL DEFAULT 0,
    gemaakt INTEGER NOT NULL, etag TEXT NOT NULL DEFAULT '', gelukt INTEGER, volgende INTEGER NOT NULL DEFAULT 0, fout TEXT,
    UNIQUE (user_id, feed)
  );
  CREATE INDEX IF NOT EXISTS podcasts_volgende ON podcasts(volgende) WHERE gevolgd IS NOT NULL;
  CREATE TABLE IF NOT EXISTS podcast_afleveringen (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, podcast_id INTEGER NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
    guid TEXT NOT NULL, titel TEXT NOT NULL, url TEXT NOT NULL, type TEXT NOT NULL DEFAULT '', beeld TEXT NOT NULL DEFAULT '', tekst TEXT NOT NULL DEFAULT '',
    datum INTEGER NOT NULL, duur INTEGER NOT NULL DEFAULT 0, grootte INTEGER NOT NULL DEFAULT 0, hoofdstukken TEXT NOT NULL DEFAULT '',
    UNIQUE (podcast_id, guid)
  );
  CREATE INDEX IF NOT EXISTS podcast_afleveringen_datum ON podcast_afleveringen(user_id, datum);
  -- Waar je was. Los van de aflevering, zodat het bijwerken van een feed er nooit aankomt.
  CREATE TABLE IF NOT EXISTS podcast_stand (
    aflevering_id INTEGER PRIMARY KEY REFERENCES podcast_afleveringen(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
    plek INTEGER NOT NULL DEFAULT 0, klaar INTEGER NOT NULL DEFAULT 0, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS podcast_stand_user ON podcast_stand(user_id, gewijzigd);
  CREATE TABLE IF NOT EXISTS podcast_hierna (
    aflevering_id INTEGER PRIMARY KEY REFERENCES podcast_afleveringen(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, volgorde INTEGER NOT NULL
  );
` };
