/** Iemand gaat weg en zijn gegevens gaan naar een ander: wat er gevraagd is en wat diegene ervan vindt. Uitleg: src/vertrek/overdracht.ts. */
export default { name: "Vertrek en overdracht", sql: `
  CREATE TABLE IF NOT EXISTS vertrek (
    user_id INTEGER PRIMARY KEY, naar INTEGER NOT NULL,
    delen TEXT NOT NULL,                  -- wat er overgaat, als lijst
    adres INTEGER NOT NULL DEFAULT 1,     -- 1 = mail naar het oude adres blijft binnenkomen, bij de ander
    stand TEXT NOT NULL,                  -- gevraagd, akkoord of geweigerd
    gevraagd INTEGER NOT NULL
  );
` };
