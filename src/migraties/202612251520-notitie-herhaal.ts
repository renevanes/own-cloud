export default { name: "Lijstjes die vanzelf weer opengaan", sql: `
  CREATE TABLE IF NOT EXISTS notitie_herhaal (
    note_id INTEGER PRIMARY KEY REFERENCES user_notes(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL,             -- de eigenaar van de notitie
    elke TEXT NOT NULL,                   -- dag, werkdag, week of maand
    tz TEXT NOT NULL, volgende TEXT NOT NULL -- de dag waarop alle vinkjes weer weggaan
  );
  CREATE INDEX IF NOT EXISTS notitie_herhaal_user ON notitie_herhaal(user_id);
` };
