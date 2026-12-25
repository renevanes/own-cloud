/** Een tablet in de keuken met het scherm van het gezin (src/gezin/keuken.ts). Eerst een code van een kwartier, daarna een eigen sleutel; van allebei alleen de hash. */
export default { name: "Keukenscherm", sql: `
  CREATE TABLE IF NOT EXISTS keukenschermen (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, door INTEGER NOT NULL, code_hash TEXT, code_tot INTEGER, sleutel_hash TEXT, gemaakt INTEGER NOT NULL, laatst INTEGER);
  CREATE INDEX IF NOT EXISTS keukenschermen_groep ON keukenschermen(user_id);
  CREATE UNIQUE INDEX IF NOT EXISTS keukenschermen_sleutel ON keukenschermen(sleutel_hash);
` };
