export default { name: "Klanten, uren en ritten", sql: `
  CREATE TABLE IF NOT EXISTS klanten (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL,
    soort TEXT NOT NULL DEFAULT 'bedrijf',   -- bedrijf | persoon
    status TEXT NOT NULL DEFAULT 'actief',   -- nieuw | actief | archief
    adressen TEXT NOT NULL DEFAULT '[]',     -- mailadressen, of @domein voor een heel bedrijf
    telefoon TEXT NOT NULL DEFAULT '', plaats TEXT NOT NULL DEFAULT '', kvk TEXT NOT NULL DEFAULT '', btw TEXT NOT NULL DEFAULT '',
    nummer TEXT NOT NULL DEFAULT '',         -- hoe je boekhouding deze klant kent
    tarief INTEGER,                          -- centen per uur; NULL = je gewone tarief
    notitie TEXT NOT NULL DEFAULT '', map_id INTEGER,
    contact_dagen INTEGER,                   -- seintje als er zo lang geen contact was
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS klanten_user ON klanten(user_id, status);
  CREATE TABLE IF NOT EXISTS klant_projecten (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL, naam TEXT NOT NULL,
    budget INTEGER,                          -- minuten
    tarief INTEGER, klaar INTEGER, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS klant_projecten_klant ON klant_projecten(klant_id);
  CREATE TABLE IF NOT EXISTS klant_contact (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL, moment INTEGER NOT NULL,
    soort TEXT NOT NULL,                     -- bellen | bezoek | bericht | anders
    tekst TEXT NOT NULL DEFAULT '', gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS klant_contact_klant ON klant_contact(klant_id, moment);
  CREATE TABLE IF NOT EXISTS klant_koppelingen (
    klant_id TEXT NOT NULL, soort TEXT NOT NULL, ding INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (klant_id, soort, ding)
  );
  CREATE INDEX IF NOT EXISTS klant_koppelingen_ding ON klant_koppelingen(user_id, soort, ding);
  CREATE TABLE IF NOT EXISTS uren (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT, project_id TEXT,
    dag TEXT NOT NULL, minuten INTEGER NOT NULL, tekst TEXT NOT NULL DEFAULT '',
    declarabel INTEGER NOT NULL DEFAULT 1,
    tarief INTEGER,                          -- zoals het was toen je de uren schreef
    gefactureerd INTEGER,                    -- moment; alles met hetzelfde moment ging samen
    bron TEXT,                               -- agenda:12@1766… of taak:3: dezelfde afspraak telt nooit twee keer
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, UNIQUE (user_id, bron)
  );
  CREATE INDEX IF NOT EXISTS uren_dag ON uren(user_id, dag);
  CREATE INDEX IF NOT EXISTS uren_klant ON uren(klant_id);
  CREATE TABLE IF NOT EXISTS uren_overslaan (user_id INTEGER NOT NULL, bron TEXT NOT NULL, PRIMARY KEY (user_id, bron));
  CREATE TABLE IF NOT EXISTS uren_klok (
    user_id INTEGER PRIMARY KEY, begin INTEGER NOT NULL, klant_id TEXT, project_id TEXT, tekst TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS ritten (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT, dag TEXT NOT NULL, van TEXT NOT NULL, naar TEXT NOT NULL,
    meters INTEGER NOT NULL, retour INTEGER NOT NULL DEFAULT 0, tekst TEXT NOT NULL DEFAULT '',
    tarief INTEGER NOT NULL,                 -- centen per kilometer
    gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ritten_dag ON ritten(user_id, dag);
  CREATE INDEX IF NOT EXISTS messages_van ON messages(user_id, lower(from_addr), date);
` };
