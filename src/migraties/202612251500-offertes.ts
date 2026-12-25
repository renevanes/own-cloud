export default { name: "Offertes, herhalende facturen, producten en doorberekenen", sql: `
  CREATE TABLE IF NOT EXISTS offertes (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, maker INTEGER NOT NULL, klant_id TEXT NOT NULL,
    nummer TEXT, reeks TEXT, volg INTEGER, datum TEXT, geldig INTEGER NOT NULL DEFAULT 30, geldig_tot TEXT, -- pas vast als hij klaar is
    kenmerk TEXT NOT NULL DEFAULT '', tekst TEXT NOT NULL DEFAULT '', taal TEXT NOT NULL DEFAULT 'nl', regels TEXT NOT NULL DEFAULT '[]', kop TEXT,
    excl INTEGER NOT NULL DEFAULT 0, btw INTEGER NOT NULL DEFAULT 0, incl INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'concept',     -- concept | open | akkoord | nee
    token TEXT, door TEXT NOT NULL DEFAULT '', bericht TEXT NOT NULL DEFAULT '', antwoord INTEGER, -- wat je klant via de link zei
    factuur_id TEXT, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, UNIQUE (maker, nummer)
  );
  CREATE INDEX IF NOT EXISTS offertes_user ON offertes(user_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS offertes_token ON offertes(token) WHERE token IS NOT NULL;
  CREATE TABLE IF NOT EXISTS factuur_herhalen (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL, regels TEXT NOT NULL, kenmerk TEXT NOT NULL DEFAULT '', tekst TEXT NOT NULL DEFAULT '',
    elke TEXT NOT NULL, dag INTEGER NOT NULL,   -- maand | kwartaal | jaar, en de dag van de maand waarop hij begon
    volgende TEXT NOT NULL, uren INTEGER NOT NULL DEFAULT 0, aan INTEGER NOT NULL DEFAULT 1, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS factuur_herhalen_user ON factuur_herhalen(user_id, volgende);
  CREATE TABLE IF NOT EXISTS producten (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, eenheid TEXT NOT NULL, prijs INTEGER NOT NULL, btw TEXT NOT NULL, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS producten_user ON producten(user_id);
  CREATE TABLE IF NOT EXISTS inkoop_door (inkoop_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL, bedrag INTEGER NOT NULL, tekst TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS inkoop_door_klant ON inkoop_door(user_id, klant_id);
` };
