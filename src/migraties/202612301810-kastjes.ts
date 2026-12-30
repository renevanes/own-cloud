export default { name: "Kastjes thuis die zich bij deze cloud aanmelden", sql: `
  -- Een kastje dat de eigenaar van hemzelf noemde (src/kastjes). geheim: SHA-256 van wat het kastje zelf bedacht. rol leeg: het mag nog nergens bij.
  -- schijf: JSON met de schijf die de eigenaar koos, en of die gewist mag worden. stand: JSON met wat het kastje over zichzelf vertelt.
  CREATE TABLE IF NOT EXISTS kastjes (id TEXT PRIMARY KEY, naam TEXT NOT NULL, vinger TEXT NOT NULL, geheim TEXT NOT NULL, gemaakt INTEGER NOT NULL, gezien INTEGER,
    rol TEXT, schijf TEXT, rol_op INTEGER, nu TEXT, -- nu: de eigenaar vroeg om meteen te kopiëren
    stand TEXT NOT NULL DEFAULT '{}', ingetrokken INTEGER);
  -- Eén code laat één kastje toe. geheim: het kastje dat hem gebruikte, zodat hetzelfde kastje het nog eens mag vragen als het antwoord niet aankwam.
  CREATE TABLE IF NOT EXISTS kastje_codes (hash TEXT PRIMARY KEY, vinger TEXT NOT NULL, tot INTEGER NOT NULL, geheim TEXT, kastje TEXT);
` };
