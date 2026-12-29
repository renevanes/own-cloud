/** Wat iemand mag, per persoon en per groep, en rollen die de eigenaar zelf maakt (src/rechten). In `rechten` is user_id 0 iedereen. */
export default { name: "Rechten", sql: `
  CREATE TABLE IF NOT EXISTS rechten (user_id INTEGER PRIMARY KEY, keuzes TEXT NOT NULL DEFAULT '{}', gewijzigd INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS eigen_rollen (id TEXT PRIMARY KEY, naam TEXT NOT NULL, uitleg TEXT NOT NULL DEFAULT '', keuzes TEXT NOT NULL DEFAULT '{}', gewijzigd INTEGER NOT NULL);
` };
