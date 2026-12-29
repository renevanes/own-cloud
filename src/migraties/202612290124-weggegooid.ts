export default { name: "Sinds wanneer iets weg is", sql: `
  CREATE TABLE IF NOT EXISTS blob_los (             -- staat nog in een opslagplaats, maar er verwijst niets meer naar (src/cluster/weggegooid.ts)
    rel TEXT PRIMARY KEY, size INTEGER NOT NULL,
    sinds INTEGER NOT NULL,                        -- stand van de teller toen je cloud het voor het eerst zag
    weg INTEGER NOT NULL,                          -- het tijdstip daarvan
    van INTEGER NOT NULL DEFAULT 0                 -- wanneer het bestand er kwam; 0 = niet zeker
  );
  CREATE INDEX IF NOT EXISTS blob_los_sinds ON blob_los(sinds);
` };
