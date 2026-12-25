export default { name: "Gebruikscijfers", sql: `
  -- Alleen van wie het zelf aanzette: welke functies iemand in een maand opende. Niet hoe vaak, wanneer of waarmee.
  CREATE TABLE IF NOT EXISTS gebruikscijfers (
    user_id INTEGER NOT NULL, maand TEXT NOT NULL, functie TEXT NOT NULL,
    PRIMARY KEY (user_id, maand, functie)
  );
` };
