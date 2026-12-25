export default { name: "Soorten uren, vaste afspraken, urenbriefjes en abonnementen", sql: `
  CREATE TABLE IF NOT EXISTS uren_soort (uren_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, soort TEXT NOT NULL); -- reis | admin | werving; zonder regel is het gewoon werk
  CREATE INDEX IF NOT EXISTS uren_soort_user ON uren_soort(user_id);
  CREATE TABLE IF NOT EXISTS klant_afspraken (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL, project_id TEXT, -- zonder project telt alles voor deze klant
    soort TEXT NOT NULL, naam TEXT NOT NULL,    -- maand | kaart
    minuten INTEGER,                            -- op de kaart, of inbegrepen per maand; NULL = alles inbegrepen
    bedrag INTEGER NOT NULL, begin TEXT NOT NULL, eind TEXT, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS klant_afspraken_klant ON klant_afspraken(user_id, klant_id);
  CREATE TABLE IF NOT EXISTS uren_dekking (uren_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL, afspraak_id TEXT NOT NULL); -- deze uren vallen onder een vaste afspraak
  CREATE INDEX IF NOT EXISTS uren_dekking_klant ON uren_dekking(user_id, klant_id);
  CREATE INDEX IF NOT EXISTS uren_dekking_afspraak ON uren_dekking(afspraak_id);
  CREATE TABLE IF NOT EXISTS urenbriefjes (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, klant_id TEXT NOT NULL, van TEXT NOT NULL, tot TEXT NOT NULL,
    minuten INTEGER NOT NULL, inhoud TEXT NOT NULL, -- de uren zoals ze waren toen je het briefje maakte
    status TEXT NOT NULL DEFAULT 'open',        -- open | akkoord | nee
    token TEXT, door TEXT NOT NULL DEFAULT '', bericht TEXT NOT NULL DEFAULT '', antwoord INTEGER, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS urenbriefjes_klant ON urenbriefjes(user_id, klant_id);
  CREATE UNIQUE INDEX IF NOT EXISTS urenbriefjes_token ON urenbriefjes(token) WHERE token IS NOT NULL;
  CREATE TABLE IF NOT EXISTS inkoop_los (user_id INTEGER NOT NULL, leverancier_id TEXT NOT NULL, PRIMARY KEY (user_id, leverancier_id)); -- jij zei: dit is geen abonnement (meer)
` };
