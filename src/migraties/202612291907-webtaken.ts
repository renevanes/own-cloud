/**
 * Webtaken (src/webtaken): wat iemand op een website voordeed, hoe het herhalen ging en wat dat opleverde. `webtaak_sessies` zit op slot: daarin staat waarmee je
 * server bij een website ingelogd blijft. Een wachtwoord staat hier nergens.
 */
export default { name: "Webtaken", sql: `
  CREATE TABLE IF NOT EXISTS webtaken (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL, adres TEXT NOT NULL, waar TEXT NOT NULL, breed INTEGER NOT NULL DEFAULT 0, domeinen TEXT NOT NULL DEFAULT '[]', stappen TEXT NOT NULL DEFAULT '[]',
    schema TEXT, map TEXT NOT NULL DEFAULT '', gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, geprobeerd INTEGER, gelukt INTEGER, reden TEXT NOT NULL DEFAULT '', stap INTEGER NOT NULL DEFAULT 0, mis INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS webtaken_user ON webtaken(user_id);
  CREATE TABLE IF NOT EXISTS webtaak_keren (
    id TEXT PRIMARY KEY, taak_id TEXT NOT NULL, user_id INTEGER NOT NULL, begon INTEGER NOT NULL, duur INTEGER NOT NULL, waar TEXT NOT NULL, door TEXT NOT NULL, reden TEXT NOT NULL, stap INTEGER NOT NULL DEFAULT 0, nieuw INTEGER NOT NULL DEFAULT 0, gelezen TEXT NOT NULL DEFAULT '{}');
  CREATE INDEX IF NOT EXISTS webtaak_keren_taak ON webtaak_keren(taak_id, begon);
  CREATE TABLE IF NOT EXISTS webtaak_bestanden (user_id INTEGER NOT NULL, taak_id TEXT NOT NULL, sha256 TEXT NOT NULL, file_id INTEGER, gemaakt INTEGER NOT NULL, PRIMARY KEY (user_id, taak_id, sha256));
  CREATE TABLE IF NOT EXISTS webtaak_sessies (user_id INTEGER NOT NULL, site TEXT NOT NULL, inhoud TEXT NOT NULL, gemaakt INTEGER NOT NULL, gebruikt INTEGER NOT NULL, PRIMARY KEY (user_id, site));
` };
