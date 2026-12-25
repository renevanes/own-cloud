export default { name: "Facturen maken", sql: `
  CREATE TABLE IF NOT EXISTS facturen (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL,
    maker INTEGER NOT NULL,                  -- wie hem maakte; blijft staan als de factuur naar een ander gaat, zodat nummers uniek blijven
    soort TEXT NOT NULL DEFAULT 'factuur',   -- factuur | credit
    nummer TEXT, reeks TEXT, volg INTEGER,   -- pas gevuld als hij definitief is
    datum TEXT, dagen INTEGER NOT NULL, vervalt TEXT, van TEXT, tot TEXT,
    kenmerk TEXT NOT NULL DEFAULT '', tekst TEXT NOT NULL DEFAULT '', taal TEXT NOT NULL DEFAULT 'nl',
    regels TEXT NOT NULL DEFAULT '[]',
    kop TEXT,                                -- jouw gegevens en die van de klant zoals ze waren toen hij definitief werd
    excl INTEGER NOT NULL DEFAULT 0, btw INTEGER NOT NULL DEFAULT 0, incl INTEGER NOT NULL DEFAULT 0,
    credit_van TEXT, heropen INTEGER NOT NULL DEFAULT 0, verstuurd INTEGER,
    definitief INTEGER, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, UNIQUE (maker, nummer)
  );
  CREATE INDEX IF NOT EXISTS facturen_user ON facturen(user_id, datum);
  CREATE INDEX IF NOT EXISTS facturen_klant ON facturen(klant_id);
  CREATE INDEX IF NOT EXISTS facturen_credit ON facturen(credit_van);
  CREATE TABLE IF NOT EXISTS factuur_bron (
    soort TEXT NOT NULL, ding TEXT NOT NULL, -- uur | rit: hetzelfde uur staat nooit op twee facturen
    factuur_id TEXT NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (soort, ding)
  );
  CREATE INDEX IF NOT EXISTS factuur_bron_factuur ON factuur_bron(factuur_id);
  CREATE TABLE IF NOT EXISTS factuur_betalingen (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, factuur_id TEXT NOT NULL, dag TEXT NOT NULL, bedrag INTEGER NOT NULL, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS factuur_betalingen_factuur ON factuur_betalingen(factuur_id);
  CREATE TABLE IF NOT EXISTS factuur_bedrijf (user_id INTEGER PRIMARY KEY, gegevens TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS factuur_logos (
    maker INTEGER NOT NULL, sha TEXT NOT NULL, user_id INTEGER NOT NULL, jpeg TEXT NOT NULL, breed INTEGER NOT NULL, hoog INTEGER NOT NULL, PRIMARY KEY (maker, sha)
  );
  CREATE TABLE IF NOT EXISTS klant_factuur (klant_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, gegevens TEXT NOT NULL);
` };
