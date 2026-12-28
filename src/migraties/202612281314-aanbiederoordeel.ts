/**
 * Wat er veranderde aan de beoordeling van aanbieders (src/cluster/toets/ronde.ts). Niets hiervan hoort bij een persoon; het gaat over
 * bedrijven, en de feiten zelf staan met hun bron in de code.
 */
export default { name: "Wijzigingen in de beoordeling van aanbieders", sql: `
  CREATE TABLE IF NOT EXISTS aanbieder_wijzigingen (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    aanbieder TEXT NOT NULL,
    criterium TEXT NOT NULL,
    oud TEXT NOT NULL,                   -- 'goed', 'redelijk', 'zwak' of 'onbekend'
    nieuw TEXT NOT NULL,
    punten TEXT NOT NULL DEFAULT '[]'    -- JSON: [{ id, oud, nieuw }], met 'ja', 'deels', 'nee' of null
  );
  CREATE INDEX IF NOT EXISTS aanbieder_wijzigingen_at ON aanbieder_wijzigingen(at);
` };
