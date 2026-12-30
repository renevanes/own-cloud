export default { name: "Vereniging: contributie", sql: `
  -- Eén keer innen. van en tot: het boekjaar waar het over gaat. keuze: hoe het is uitgerekend (JSON, src/vereniging/contributie.ts).
  CREATE TABLE IF NOT EXISTS vereniging_rondes (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, naam TEXT NOT NULL, van TEXT NOT NULL, tot TEXT NOT NULL, keuze TEXT NOT NULL DEFAULT '{}', gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS vereniging_rondes_groep ON vereniging_rondes(groep_id, van);
  -- Wat één lid moet betalen, in centen. betaald is de som van zijn betalingen. De naam en de soort staan er los bij, zodat een oud jaar blijft kloppen.
  CREATE TABLE IF NOT EXISTS vereniging_posten (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, ronde_id INTEGER NOT NULL, lid_id INTEGER NOT NULL, kenmerk TEXT NOT NULL, naam TEXT NOT NULL, soort TEXT NOT NULL DEFAULT '',
    termijn INTEGER NOT NULL DEFAULT 1, termijnen INTEGER NOT NULL DEFAULT 1, bedrag INTEGER NOT NULL, kwijt INTEGER NOT NULL DEFAULT 0, betaald INTEGER NOT NULL DEFAULT 0, reden TEXT NOT NULL DEFAULT '',
    verval TEXT NOT NULL, wijze TEXT NOT NULL DEFAULT 'zelf', incasso_id INTEGER, herinnerd INTEGER NOT NULL DEFAULT 0, herinnerd_op TEXT, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS vereniging_posten_kenmerk ON vereniging_posten(groep_id, kenmerk);
  CREATE INDEX IF NOT EXISTS vereniging_posten_ronde ON vereniging_posten(ronde_id);
  CREATE INDEX IF NOT EXISTS vereniging_posten_lid ON vereniging_posten(lid_id);
  CREATE INDEX IF NOT EXISTS vereniging_posten_incasso ON vereniging_posten(incasso_id) WHERE incasso_id IS NOT NULL;
  -- hoe: bank | contant | incasso | storno (teruggeboekt, onder nul) | anders. regel: de regel van het bankafschrift waar hij vandaan komt.
  CREATE TABLE IF NOT EXISTS vereniging_betalingen (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, post_id INTEGER NOT NULL, dag TEXT NOT NULL, bedrag INTEGER NOT NULL, hoe TEXT NOT NULL, regel TEXT, door TEXT NOT NULL DEFAULT '', tijd INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS vereniging_betalingen_post ON vereniging_betalingen(post_id);
  CREATE INDEX IF NOT EXISTS vereniging_betalingen_regel ON vereniging_betalingen(groep_id, regel) WHERE regel IS NOT NULL;
  -- Wat er op het bankafschrift binnenkwam. stand: open (nog uitzoeken) | klaar | niet (hoort niet bij de contributie; dan blijven alleen dag en bedrag).
  CREATE TABLE IF NOT EXISTS vereniging_bankregels (groep_id INTEGER NOT NULL, id TEXT NOT NULL, dag TEXT NOT NULL, bedrag INTEGER NOT NULL, naam TEXT NOT NULL DEFAULT '', iban TEXT NOT NULL DEFAULT '', tekst TEXT NOT NULL DEFAULT '', stand TEXT NOT NULL DEFAULT 'open', gemaakt INTEGER NOT NULL, PRIMARY KEY (groep_id, id));
  CREATE INDEX IF NOT EXISTS vereniging_bankregels_open ON vereniging_bankregels(groep_id, dag) WHERE stand = 'open';
  CREATE INDEX IF NOT EXISTS vereniging_bankregels_iban ON vereniging_bankregels(groep_id, iban) WHERE stand = 'klaar';
  -- Een bestand waarmee de bank in één keer afschrijft. regels: wat er per lid in staat (JSON). gedaan: wanneer het is afgeschreven.
  CREATE TABLE IF NOT EXISTS vereniging_incassos (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, kenmerk TEXT NOT NULL, dag TEXT NOT NULL, aantal INTEGER NOT NULL, bedrag INTEGER NOT NULL, regels TEXT NOT NULL DEFAULT '[]', gemaakt INTEGER NOT NULL, gedaan TEXT);
  CREATE INDEX IF NOT EXISTS vereniging_incassos_groep ON vereniging_incassos(groep_id, dag);
` };
