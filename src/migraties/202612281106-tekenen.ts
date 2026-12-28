export default { name: "Ondertekenen", sql: `
  -- Een pdf of contract dat je door anderen laat ondertekenen (src/tekenen).
  CREATE TABLE IF NOT EXISTS teken_stukken (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    klant_id TEXT,                           -- hoort het bij een klant uit Werk
    titel TEXT NOT NULL, bericht TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'concept',  -- concept | open | maken (iedereen tekende, de pdf komt eraan) | klaar | nee | ingetrokken
    taal TEXT NOT NULL DEFAULT 'nl',         -- van het contract en van de bewijspagina
    file_id INTEGER, sha256 TEXT, grootte INTEGER NOT NULL DEFAULT 0,
    bladen TEXT NOT NULL DEFAULT '[]',       -- [[breed, hoog], …] zoals je ze ziet, in punten
    had INTEGER NOT NULL DEFAULT 0,          -- er stond al een digitale handtekening in
    dagen INTEGER, code INTEGER NOT NULL DEFAULT 0,
    klaar_id INTEGER, klaar_sha TEXT, klaar_op INTEGER,
    fout TEXT NOT NULL DEFAULT '',           -- waarom de getekende pdf nog niet gemaakt kon worden
    contract TEXT,                           -- de tekst en de gegevens waar wij de pdf van maakten
    basis TEXT NOT NULL DEFAULT '',          -- het adres van deze cloud toen je het klaarzette, voor op de bewijspagina
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS teken_stukken_user ON teken_stukken(user_id, gewijzigd);
  CREATE INDEX IF NOT EXISTS teken_stukken_klaar ON teken_stukken(klaar_sha);
  CREATE TABLE IF NOT EXISTS teken_mensen (
    id TEXT PRIMARY KEY, stuk_id TEXT NOT NULL, user_id INTEGER NOT NULL, nr INTEGER NOT NULL,
    naam TEXT NOT NULL, mail TEXT NOT NULL DEFAULT '',
    ik INTEGER NOT NULL DEFAULT 0,           -- de eigenaar zelf: die tekent in de app, zonder link
    veld TEXT,                               -- waar de handtekening komt: {blad,x,y,b,h} in delen van de bladzijde; leeg = op de bewijspagina
    token_hash TEXT UNIQUE,
    link TEXT,                               -- de link en de code, op slot met de sleutel van deze cloud
    password_hash TEXT, expires INTEGER NOT NULL DEFAULT 0,
    opened INTEGER NOT NULL DEFAULT 0, first_opened INTEGER, last_opened INTEGER,
    status TEXT NOT NULL DEFAULT 'wacht',    -- wacht | getekend | nee
    op INTEGER, tekende TEXT NOT NULL DEFAULT '', lijnen TEXT, reden TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '', toestel TEXT NOT NULL DEFAULT '', code INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS teken_mensen_stuk ON teken_mensen(stuk_id, nr);
  CREATE TABLE IF NOT EXISTS teken_log (
    id TEXT PRIMARY KEY, stuk_id TEXT NOT NULL, user_id INTEGER NOT NULL, op INTEGER NOT NULL,
    wat TEXT NOT NULL, wie TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS teken_log_stuk ON teken_log(stuk_id, op);
  -- Je eigen voorbeeldteksten voor contracten.
  CREATE TABLE IF NOT EXISTS teken_teksten (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, soort TEXT NOT NULL, taal TEXT NOT NULL,
    tekst TEXT NOT NULL, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS teken_teksten_user ON teken_teksten(user_id);
` };
