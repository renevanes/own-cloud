export default { name: "Voorstellen en regels voor het archief", sql: `
  CREATE TABLE IF NOT EXISTS archief_regels (         -- hoe iemand het wil: wanneer iets naar het archief mag (src/opslag/archief/regels.ts). Zonder rij geldt de standaard
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    soort TEXT NOT NULL,                              -- alles | map | type
    ding TEXT NOT NULL,                               -- leeg, het nummer van de map, of film | foto | geluid | document | zip
    dagen INTEGER NOT NULL,                           -- zo lang niet geopend
    wijze TEXT NOT NULL,                              -- archief | diep
    hoe TEXT NOT NULL,                                -- voorstel | vanzelf | niets
    gezet INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS archief_regels_uniek ON archief_regels(user_id, soort, ding);
  CREATE TABLE IF NOT EXISTS archief_nee (            -- voorgesteld en overgeslagen: dit bestand of deze map tot dan niet meer
    file_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, tot INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS archief_nee_user ON archief_nee(user_id);
  CREATE TABLE IF NOT EXISTS archief_stand (          -- wat er bij de laatste ronde klaarlag om goed te keuren
    user_id INTEGER PRIMARY KEY, op INTEGER NOT NULL, aantal INTEGER NOT NULL, bytes INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS offline_houd (           -- wat iemand op een toestel offline bewaart: dat gaat niet zomaar naar het archief. sessie hoort bij auth_sessions
    sessie TEXT NOT NULL, file_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (sessie, file_id)
  );
  CREATE INDEX IF NOT EXISTS offline_houd_user ON offline_houd(user_id);
` };
