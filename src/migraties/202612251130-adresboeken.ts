export default { name: "Gedeelde adresboeken", sql: `
  CREATE TABLE IF NOT EXISTS adresboeken (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS adresboeken_user ON adresboeken(user_id);
  -- Een contact in een adresboek is altijd van de eigenaar van dat adresboek. Zonder rij hier: gewoon in je eigen contacten.
  CREATE TABLE IF NOT EXISTS contact_boek (contact_id TEXT PRIMARY KEY, boek_id INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS contact_boek_boek ON contact_boek(boek_id);
` };
