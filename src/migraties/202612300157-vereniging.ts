export default { name: "Vereniging: leden en bestuur", sql: `
  -- Een vereniging hangt aan een groep: het bestuur. Zo is alles van de vereniging en nooit van één persoon. gegevens: adres, rekening, boekjaar en opzegtermijn als JSON.
  CREATE TABLE IF NOT EXISTS verenigingen (groep_id INTEGER PRIMARY KEY, naam TEXT NOT NULL, gegevens TEXT NOT NULL DEFAULT '{}', gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL);
  -- Wat er te doen is in het bestuur. mag: waar iemand met deze functie bij kan (src/vereniging/basis.ts).
  CREATE TABLE IF NOT EXISTS vereniging_functies (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, naam TEXT NOT NULL, mag TEXT NOT NULL DEFAULT '[]', volgorde INTEGER NOT NULL DEFAULT 0, weg INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS vereniging_functies_groep ON vereniging_functies(groep_id);
  -- Wie een functie heeft of had. tot: wanneer iemand aftreedt. einde: gestopt, en dan mag hij niets meer. De naam blijft, ook als het account weg is.
  CREATE TABLE IF NOT EXISTS vereniging_termijnen (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, functie_id INTEGER NOT NULL, user_id INTEGER, naam TEXT NOT NULL, van TEXT NOT NULL, tot TEXT, einde TEXT);
  CREATE INDEX IF NOT EXISTS vereniging_termijnen_groep ON vereniging_termijnen(groep_id, einde);
  CREATE INDEX IF NOT EXISTS vereniging_termijnen_wie ON vereniging_termijnen(user_id, einde);
  -- Soorten lidmaatschap, met wat het per keer innen kost (in centen) en voor welke leeftijd.
  CREATE TABLE IF NOT EXISTS vereniging_soorten (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, naam TEXT NOT NULL, bedrag INTEGER NOT NULL DEFAULT 0, vanaf INTEGER, tot INTEGER, volgorde INTEGER NOT NULL DEFAULT 0, weg INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS vereniging_soorten_groep ON vereniging_soorten(groep_id);
  CREATE TABLE IF NOT EXISTS vereniging_leden (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, nummer INTEGER NOT NULL,
    voor TEXT NOT NULL DEFAULT '', tussen TEXT NOT NULL DEFAULT '', achter TEXT NOT NULL DEFAULT '', geboren TEXT,
    mail TEXT NOT NULL DEFAULT '', telefoon TEXT NOT NULL DEFAULT '', ouder TEXT NOT NULL DEFAULT '', oudermail TEXT NOT NULL DEFAULT '', oudertelefoon TEXT NOT NULL DEFAULT '', -- ouder of verzorger, bij een kind
    straat TEXT NOT NULL DEFAULT '', postcode TEXT NOT NULL DEFAULT '', plaats TEXT NOT NULL DEFAULT '', land TEXT NOT NULL DEFAULT '',
    soort_id INTEGER, teams TEXT NOT NULL DEFAULT '[]', sinds TEXT NOT NULL, opgezegd TEXT, tot TEXT, reden TEXT NOT NULL DEFAULT '', -- opgezegd: de dag dat het kwam; tot: de laatste dag als lid
    iban TEXT NOT NULL DEFAULT '', tenaam TEXT NOT NULL DEFAULT '', wijze TEXT NOT NULL DEFAULT 'zelf', mandaat TEXT NOT NULL DEFAULT '', mandaat_op TEXT, mandaat_laatst TEXT, -- wijze: zelf | incasso
    nieuws INTEGER NOT NULL DEFAULT 1, notitie TEXT NOT NULL DEFAULT '', velden TEXT NOT NULL DEFAULT '{}', gewist INTEGER, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL); -- gewist: alleen nog cijfers, geen gegevens meer
  CREATE UNIQUE INDEX IF NOT EXISTS vereniging_leden_nummer ON vereniging_leden(groep_id, nummer);
  CREATE INDEX IF NOT EXISTS vereniging_leden_naam ON vereniging_leden(groep_id, achter, voor);
  -- Wat er gebeurde, zodat een opvolger het kan nalezen. gegevens: korte feiten, nooit de oude waarde van iets persoonlijks.
  CREATE TABLE IF NOT EXISTS vereniging_logboek (id INTEGER PRIMARY KEY AUTOINCREMENT, groep_id INTEGER NOT NULL, lid_id INTEGER, wie TEXT NOT NULL DEFAULT '', wat TEXT NOT NULL, gegevens TEXT NOT NULL DEFAULT '{}', tijd INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS vereniging_logboek_groep ON vereniging_logboek(groep_id, tijd);
  CREATE INDEX IF NOT EXISTS vereniging_logboek_lid ON vereniging_logboek(lid_id) WHERE lid_id IS NOT NULL;
` };
