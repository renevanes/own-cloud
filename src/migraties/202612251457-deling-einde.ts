/** Delen tot een einddatum (src/delen/einde.ts): per deling, met een persoon of een groep, wanneer het stopt. */
export default { name: "Einddatum bij delen", sql: `
  CREATE TABLE IF NOT EXISTS deling_einde (deling_id TEXT PRIMARY KEY, tot INTEGER NOT NULL);
` };
