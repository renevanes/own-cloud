/**
 * Op welke toestellen iemand is ingelogd (src/toestellen). Een toestel houdt zijn nummer als het opnieuw inlogt; een sessie duurt hooguit 30 dagen.
 * `sleutel` is een hash van het getal in de cookie `toestel`. Een afgesloten toestel blijft staan tot het gewist is, ook als het account weg is.
 */
export default { name: "Toestellen", sql: `
  CREATE TABLE IF NOT EXISTS toestellen (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    sleutel TEXT,
    model TEXT NOT NULL,
    naam TEXT NOT NULL DEFAULT '',
    soort TEXT NOT NULL,
    eerst INTEGER NOT NULL,
    gekoppeld INTEGER NOT NULL,
    dicht_op INTEGER,
    dicht_door INTEGER,
    gewist_op INTEGER
  );
  CREATE INDEX IF NOT EXISTS toestellen_user ON toestellen(user_id);
  CREATE INDEX IF NOT EXISTS toestellen_sleutel ON toestellen(sleutel);
  CREATE TABLE IF NOT EXISTS toestel_sessies (
    session_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    toestel TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS toestel_sessies_toestel ON toestel_sessies(toestel);
` };
