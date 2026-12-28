export default { name: "Bestelformulier", sql: `
  -- Een formulier waarmee klanten zelf iets bestellen of aanvragen (src/bestellen). Bedragen in centen.
  CREATE TABLE IF NOT EXISTS bestelformulieren (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    maker INTEGER NOT NULL,                  -- welk bedrijf, net als bij facturen (src/omgevingen/zaken.ts)
    token TEXT NOT NULL UNIQUE,              -- staat op iemands website en is dus niet geheim
    titel TEXT NOT NULL, aan INTEGER NOT NULL DEFAULT 0,
    inhoud TEXT NOT NULL,                    -- producten, vragen en keuzes als json (src/bestellen/formulier.ts)
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bestelformulieren_user ON bestelformulieren(user_id);
  CREATE TABLE IF NOT EXISTS bestellingen (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, maker INTEGER NOT NULL, formulier_id TEXT NOT NULL,
    titel TEXT NOT NULL,                     -- van het formulier, zoals het toen heette
    soort TEXT NOT NULL,                     -- bestelling | aanvraag
    nummer TEXT NOT NULL,
    status TEXT NOT NULL,                    -- verdacht | nieuw | bezig | klaar | nee | herroepen | terug
    naam TEXT NOT NULL, mail TEXT NOT NULL,
    inhoud TEXT NOT NULL,                    -- wat je klant koos en invulde, zoals het op dat moment was
    excl INTEGER NOT NULL, btw INTEGER NOT NULL, incl INTEGER NOT NULL,
    klant_id TEXT, offerte_id TEXT, factuur_id TEXT,
    toon INTEGER NOT NULL DEFAULT 0,         -- staan de offerte en factuur op de pagina van je klant
    bericht TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL UNIQUE,         -- de pagina waarop je klant ziet hoe het ervoor staat
    klaar_op INTEGER, herroepen INTEGER, herroep_tekst TEXT NOT NULL DEFAULT '',
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bestellingen_user ON bestellingen(user_id, gemaakt);
  CREATE INDEX IF NOT EXISTS bestellingen_formulier ON bestellingen(formulier_id, gemaakt);
  CREATE INDEX IF NOT EXISTS bestellingen_klant ON bestellingen(klant_id) WHERE klant_id IS NOT NULL;
` };
