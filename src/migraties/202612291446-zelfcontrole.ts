/** Wat de laatste zelfcontrole op elke telefoon opleverde (src/zelfcontrole). Eén rij per toestel; `delen` is een lijst als JSON. */
export default { name: "Zelfcontrole per toestel", sql: `
  CREATE TABLE IF NOT EXISTS zelfcontroles (toestel TEXT PRIMARY KEY, user_id INTEGER NOT NULL, versie TEXT NOT NULL, op INTEGER NOT NULL, delen TEXT NOT NULL);
` };
