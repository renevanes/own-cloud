/**
 * De eigen prijslijst van de cloud (src/cluster/prijzen.ts) en wat er bij elke aanbieder verbruikt is (src/cluster/verbruik.ts). Niets
 * hiervan hoort bij een persoon; het gaat over de accounts van de eigenaar bij zijn aanbieders.
 */
export default { name: "Prijzen en verbruik bij aanbieders", sql: `
  CREATE TABLE IF NOT EXISTS prijslijsten (
    aanbieder TEXT NOT NULL,
    regio TEXT NOT NULL,
    soort TEXT NOT NULL,                 -- 'servers' of 'opslag'
    nagekeken INTEGER NOT NULL,          -- wanneer deze prijzen klopten; 0 = nog nooit gelukt
    gevraagd INTEGER NOT NULL,           -- wanneer het voor het laatst is geprobeerd
    fout TEXT,                           -- 'sleutel' of 'weg' als het de laatste keer niet lukte
    inhoud TEXT NOT NULL,                -- JSON
    PRIMARY KEY (aanbieder, regio, soort)
  );
  CREATE TABLE IF NOT EXISTS prijs_wijzigingen (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    aanbieder TEXT NOT NULL,
    regio TEXT NOT NULL,
    soort TEXT NOT NULL,
    wat TEXT NOT NULL,                   -- formaat van de server, of de soort opslag
    oud REAL NOT NULL,
    nieuw REAL NOT NULL
  );
  CREATE INDEX IF NOT EXISTS prijs_wijzigingen_at ON prijs_wijzigingen(at);
  CREATE TABLE IF NOT EXISTS verbruik (
    aanbieder TEXT NOT NULL,
    maand TEXT NOT NULL,                 -- '2026-12'
    bedrag REAL,                         -- euro; NULL = gevraagd, maar de aanbieder weet het niet
    posten TEXT NOT NULL DEFAULT '[]',   -- JSON: [{ naam, bedrag }]
    geschat INTEGER NOT NULL DEFAULT 0,  -- 1 = zelf uitgerekend, omdat de aanbieder het niet laat zien
    gehaald INTEGER NOT NULL,
    klaar INTEGER NOT NULL DEFAULT 0,    -- 1 = de maand is voorbij en verandert niet meer
    PRIMARY KEY (aanbieder, maand)
  );
  CREATE TABLE IF NOT EXISTS aanbieder_rekening (
    aanbieder TEXT PRIMARY KEY,
    tegoed REAL,
    gelezen INTEGER NOT NULL DEFAULT 0,  -- wanneer het voor het laatst lukte
    gevraagd INTEGER NOT NULL DEFAULT 0,
    uitleg TEXT                          -- waarom het verbruik er niet is
  );
` };
