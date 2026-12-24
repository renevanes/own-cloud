export default { name: "Agenda's volgen", sql: `
  CREATE TABLE IF NOT EXISTS agenda_volgen (
    calendar_id INTEGER PRIMARY KEY REFERENCES calendars(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
    soort TEXT NOT NULL,                  -- adres, vakanties, feestdagen of verjaardagen
    bron TEXT NOT NULL DEFAULT '',        -- het webadres, of de regio van de schoolvakanties
    hash TEXT NOT NULL DEFAULT '', gelukt INTEGER, volgende INTEGER NOT NULL DEFAULT 0, fout TEXT, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agenda_volgen_volgende ON agenda_volgen(volgende);
  CREATE INDEX IF NOT EXISTS agenda_volgen_user ON agenda_volgen(user_id);
` };
