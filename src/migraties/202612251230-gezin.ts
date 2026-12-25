/** Gezin (src/gezin): alles is van de groep, dus user_id is hier het nummer van de groep en niet van een persoon. */
export default { name: "Gezin: boodschappen, eten, klusjes, zakgeld en prikbord", sql: `
  CREATE TABLE IF NOT EXISTS boodschappen (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, aantal TEXT NOT NULL DEFAULT '', gang TEXT NOT NULL, af INTEGER, door INTEGER NOT NULL, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS boodschappen_groep ON boodschappen(user_id, af);
  -- Wat jullie eerder kochten: hoe vaak, en in welke gang jullie het zetten.
  CREATE TABLE IF NOT EXISTS boodschap_eerder (user_id INTEGER NOT NULL, sleutel TEXT NOT NULL, naam TEXT NOT NULL, gang TEXT NOT NULL, keer INTEGER NOT NULL DEFAULT 0, laatst INTEGER NOT NULL, PRIMARY KEY (user_id, sleutel));
  CREATE TABLE IF NOT EXISTS recepten (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, personen INTEGER NOT NULL, nodig TEXT NOT NULL DEFAULT '', maken TEXT NOT NULL DEFAULT '', bron TEXT NOT NULL DEFAULT '', gewijzigd INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS recepten_groep ON recepten(user_id, naam);
  CREATE TABLE IF NOT EXISTS weekmenu (user_id INTEGER NOT NULL, dag TEXT NOT NULL, recept_id TEXT, tekst TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, dag));
  -- wie: nummers van de mensen die om de beurt gaan. dagen: 0 is maandag. beloning in centen of sterren.
  CREATE TABLE IF NOT EXISTS klusjes (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, ritme TEXT NOT NULL, dagen TEXT NOT NULL DEFAULT '[]', wie TEXT NOT NULL DEFAULT '[]', start TEXT NOT NULL, centen INTEGER NOT NULL DEFAULT 0, sterren INTEGER NOT NULL DEFAULT 0, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS klusjes_groep ON klusjes(user_id);
  CREATE TABLE IF NOT EXISTS klus_gedaan (klus_id TEXT NOT NULL, dag TEXT NOT NULL, user_id INTEGER NOT NULL, wie INTEGER NOT NULL, goed INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (klus_id, dag));
  CREATE INDEX IF NOT EXISTS klus_gedaan_groep ON klus_gedaan(user_id, goed);
  CREATE TABLE IF NOT EXISTS zakgeld (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, wie INTEGER NOT NULL, centen INTEGER NOT NULL DEFAULT 0, sterren INTEGER NOT NULL DEFAULT 0, wat TEXT NOT NULL, door INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS zakgeld_wie ON zakgeld(user_id, wie, at);
  CREATE TABLE IF NOT EXISTS zakgeld_vast (user_id INTEGER NOT NULL, wie INTEGER NOT NULL, centen INTEGER NOT NULL, weekdag INTEGER NOT NULL, volgende TEXT NOT NULL, PRIMARY KEY (user_id, wie));
  CREATE TABLE IF NOT EXISTS prikbord (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, tekst TEXT NOT NULL, door INTEGER NOT NULL, tot TEXT, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS prikbord_groep ON prikbord(user_id);
  CREATE TABLE IF NOT EXISTS gezin_gegevens (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, soort TEXT NOT NULL, naam TEXT NOT NULL, waarde TEXT NOT NULL DEFAULT '', notitie TEXT NOT NULL DEFAULT '', ouders INTEGER NOT NULL DEFAULT 0, gewijzigd INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS gezin_gegevens_groep ON gezin_gegevens(user_id);
` };
