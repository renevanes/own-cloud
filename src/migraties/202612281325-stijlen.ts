export default { name: "Losse stijlen uit de winkel", sql: `
  CREATE TABLE IF NOT EXISTS stijlen (
    id TEXT PRIMARY KEY, versie INTEGER NOT NULL, opgehaald INTEGER NOT NULL,
    inhoud BLOB NOT NULL                     -- het pakket zoals het uitgegeven is (src/stijlen/pakket.ts, uitpakken)
  );
` };
