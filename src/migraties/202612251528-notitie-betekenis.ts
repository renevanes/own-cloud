export default { name: "Notities zoeken op betekenis", sql: `
  CREATE TABLE IF NOT EXISTS notitie_betekenis (
    note_id INTEGER NOT NULL REFERENCES user_notes(id) ON DELETE CASCADE,
    stuk INTEGER NOT NULL,          -- een lange notitie gaat in stukken
    versie INTEGER NOT NULL,        -- user_notes.updated waar dit bij hoort
    model TEXT NOT NULL,
    vector TEXT NOT NULL,           -- getallen in base64; leeg = er viel niets te lezen
    PRIMARY KEY (note_id, stuk)
  );
` };
