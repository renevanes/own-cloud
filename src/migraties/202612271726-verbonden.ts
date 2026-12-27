/**
 * Delen met iemand in een andere cloud (src/verbonden). Elke kennis heeft hier een schaduw: een rij in `users` en `gasten` zonder wachtwoord,
 * zodat delen, intrekken en een einddatum werken zoals met iemand in de eigen cloud, en een oudere server hem niet voor een gebruiker aanziet.
 */
export default { name: "Delen met andere clouds", sql: `
  CREATE TABLE IF NOT EXISTS verbonden_mensen (
    id TEXT PRIMARY KEY,                  -- zo noemt de andere cloud iemand hier; alleen zij kennen dit nummer
    user_id INTEGER NOT NULL,             -- wie hier diegene kent
    schaduw INTEGER NOT NULL UNIQUE,      -- het nummer in users
    host TEXT NOT NULL,                   -- cloud.voorbeeld.nl
    extern TEXT NOT NULL,                 -- zo noemen wij diegene bij de andere cloud
    naam TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
    sleutel TEXT NOT NULL,                -- openbare sleutel van de andere cloud, vastgelegd bij het kennismaken
    adres TEXT NOT NULL,                  -- het adres van deze cloud dat zij kennen
    gestopt INTEGER NOT NULL DEFAULT 0,   -- 1 = daar is de verbinding beëindigd
    fout TEXT, gezien INTEGER, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS verbonden_mensen_user ON verbonden_mensen(user_id);
  CREATE TABLE IF NOT EXISTS verbonden_uitnodigingen (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE, tot INTEGER NOT NULL, gemaakt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS verbonden_uit (   -- wat iemand hier met een kennis deelt, en wat zijn cloud daarvan weet
    share_id TEXT PRIMARY KEY, mens_id TEXT NOT NULL, soort TEXT NOT NULL, verteld TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS verbonden_uit_mens ON verbonden_uit(mens_id);
  CREATE TABLE IF NOT EXISTS verbonden_delingen (   -- wat een kennis met iemand hier deelt
    id TEXT PRIMARY KEY, mens_id TEXT NOT NULL, user_id INTEGER NOT NULL, soort TEXT NOT NULL,
    extern TEXT NOT NULL,                 -- het nummer van de deling bij de andere cloud
    naam TEXT NOT NULL, rol TEXT NOT NULL, kleur TEXT, tot INTEGER,
    stand TEXT NOT NULL,                  -- open | ja | nee | weg
    verteld INTEGER NOT NULL DEFAULT 1,   -- weet de andere cloud deze stand al?
    ding INTEGER,                         -- de agenda of lijst hier
    merk TEXT, gelukt INTEGER, fout TEXT, gemaakt INTEGER NOT NULL, UNIQUE (mens_id, extern)
  );
  CREATE INDEX IF NOT EXISTS verbonden_delingen_user ON verbonden_delingen(user_id, stand);
  CREATE TABLE IF NOT EXISTS verbonden_dingen (     -- per afspraak of taak: hoe hij bij beide kanten heet, en hoe hij de vorige keer was
    deling_id TEXT NOT NULL, sleutel TEXT NOT NULL, ding INTEGER,
    versie TEXT NOT NULL DEFAULT '', hier TEXT NOT NULL DEFAULT '', PRIMARY KEY (deling_id, sleutel)
  );
` };
