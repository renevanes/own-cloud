export default { name: "Slimmer bewaren", sql: `
  CREATE TABLE IF NOT EXISTS bestand_gebruik (        -- wanneer iemand een bestand voor het laatst opende (src/opslag/gebruik.ts)
    rel TEXT PRIMARY KEY, laatst INTEGER NOT NULL,
    dagen INTEGER NOT NULL DEFAULT 0                  -- op hoeveel verschillende dagen
  );
  CREATE TABLE IF NOT EXISTS opslag_vast (            -- een map of bestand waar iemand zelf de plek van koos (src/opslag/vast.ts)
    file_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, wijze TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS opslag_klein (           -- ingepakt in de opslag: zo groot is het daar (src/cluster/klein.ts)
    rel TEXT PRIMARY KEY, bytes INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gdrive_bekeken (         -- wanneer iemand een bestand bij Google voor het laatst opende
    koppeling_id TEXT NOT NULL, drive_id TEXT NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (koppeling_id, drive_id)
  );
` };
