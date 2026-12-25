/** Eén bak voor de persoonlijke onderdelen (src/persoonlijk): pakketten, parkeerplekken, routes, signalen. Uitleg: src/persoonlijk/bak.ts. */
export default { name: "Persoonlijke onderdelen", sql: `
  CREATE TABLE IF NOT EXISTS persoonlijk (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, deel TEXT NOT NULL, soort TEXT NOT NULL, sleutel TEXT NOT NULL DEFAULT '', moment INTEGER NOT NULL DEFAULT 0, kort TEXT NOT NULL DEFAULT '{}', data TEXT NOT NULL DEFAULT '', gemaakt INTEGER NOT NULL, bijgewerkt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_persoonlijk_lijst ON persoonlijk(user_id, deel, soort, moment);
  CREATE INDEX IF NOT EXISTS idx_persoonlijk_soort ON persoonlijk(deel, soort);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_persoonlijk_sleutel ON persoonlijk(user_id, deel, soort, sleutel) WHERE sleutel <> '';
` };
