export default { name: "Vereniging: mail aan leden", sql: `
  -- Een bericht aan leden. aan: wie het krijgen (JSON, src/vereniging/post.ts). soort: nieuws (alleen wie dat wil) | nodig (iedereen).
  -- stand: concept | bezig (er gaan steeds een paar weg) | gestopt | weg | zelf (met een eigen mailprogramma of op papier verstuurd).
  CREATE TABLE IF NOT EXISTS vereniging_post (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, onderwerp TEXT NOT NULL DEFAULT '', tekst TEXT NOT NULL DEFAULT '', aan TEXT NOT NULL DEFAULT '{}', soort TEXT NOT NULL DEFAULT 'nieuws',
    stand TEXT NOT NULL DEFAULT 'concept', reden TEXT NOT NULL DEFAULT '', door INTEGER NOT NULL, taal TEXT NOT NULL DEFAULT 'nl', basis TEXT NOT NULL DEFAULT '', gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, verstuurd INTEGER);
  CREATE INDEX IF NOT EXISTS vereniging_post_groep ON vereniging_post(groep_id, gewijzigd);
  CREATE INDEX IF NOT EXISTS vereniging_post_bezig ON vereniging_post(id) WHERE stand = 'bezig';
  -- Eén rij per mailadres: een gezin met één adres krijgt het bericht één keer. leden: de nummers van de leden (JSON). stand: wacht | weg | mislukt | over (geen lid meer).
  CREATE TABLE IF NOT EXISTS vereniging_post_aan (id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL, groep_id INTEGER NOT NULL, adres TEXT NOT NULL, leden TEXT NOT NULL, stand TEXT NOT NULL DEFAULT 'wacht', reden TEXT NOT NULL DEFAULT '', bericht TEXT, token TEXT NOT NULL, tijd INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS vereniging_post_aan_een ON vereniging_post_aan(post_id, adres);
  CREATE UNIQUE INDEX IF NOT EXISTS vereniging_post_aan_token ON vereniging_post_aan(token);
  CREATE INDEX IF NOT EXISTS vereniging_post_aan_wacht ON vereniging_post_aan(post_id, id) WHERE stand = 'wacht';
` };
