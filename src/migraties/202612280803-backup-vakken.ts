/** Welk deel van de bestanden wanneer is nagekeken, per opslagplaats (src/cluster/backupheel.ts). */
export default { name: "Back-uptests: een deel per dag", sql: `
  CREATE TABLE IF NOT EXISTS backup_vakken (opslag TEXT NOT NULL, vak INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (opslag, vak));
` };
