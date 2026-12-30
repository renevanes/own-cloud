export default { name: "Vereniging: overdracht van het bestuur", sql: `
  -- Een functie gaat over van de een naar de ander. van_termijn en naar_termijn wijzen naar vereniging_termijnen; daar staat ook wie het zijn en of iemand al gestopt is.
  -- dag: wanneer ze wisselen. af: wat met de hand is afgevinkt (JSON, src/vereniging/overdracht.ts). stand: bezig | klaar | terug (gaat toch niet door).
  -- erbij: de opvolger kwam hierdoor in de groep van het bestuur; gaat het niet door, dan gaat hij er ook weer uit.
  CREATE TABLE IF NOT EXISTS vereniging_overdrachten (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, functie_id INTEGER NOT NULL, van_termijn INTEGER NOT NULL, naar_termijn INTEGER NOT NULL,
    dag TEXT NOT NULL, af TEXT NOT NULL DEFAULT '{}', stand TEXT NOT NULL DEFAULT 'bezig', erbij INTEGER NOT NULL DEFAULT 0, begonnen INTEGER NOT NULL, klaar INTEGER);
  CREATE INDEX IF NOT EXISTS vereniging_overdrachten_groep ON vereniging_overdrachten(groep_id, stand);
  -- Goed om te weten, bij een functie: wie hem heeft schrijft het op, en wie hem daarna krijgt leest het.
  CREATE TABLE IF NOT EXISTS vereniging_tips (functie_id INTEGER PRIMARY KEY, groep_id INTEGER NOT NULL, tekst TEXT NOT NULL, wie TEXT NOT NULL DEFAULT '', tijd INTEGER NOT NULL);
` };
