/** Losse back-ups: met een naam, een reden en een einddatum, buiten het bewaarschema (src/cluster/lossebackups.ts). */
export default { name: "Losse back-ups", sql: `
  CREATE TABLE IF NOT EXISTS losse_backups (
    id TEXT PRIMARY KEY, naam TEXT NOT NULL, reden TEXT NOT NULL DEFAULT '', door INTEGER, gevraagd INTEGER NOT NULL,
    bron TEXT NOT NULL DEFAULT '', bestand TEXT NOT NULL DEFAULT '', moment INTEGER NOT NULL DEFAULT 0, grootte INTEGER NOT NULL DEFAULT 0,
    tot INTEGER NOT NULL DEFAULT 0, laag TEXT NOT NULL DEFAULT 'gewoon', slot INTEGER NOT NULL DEFAULT 0, weg INTEGER NOT NULL DEFAULT 0,
    plekken TEXT NOT NULL DEFAULT '{}'
  );
` };
