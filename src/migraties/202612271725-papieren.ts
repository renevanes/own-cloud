/**
 * Het archief voor papieren (src/papieren). Een papier hoort bij een bestand of, tot je hem nakeek, bij een bijlage in je mail. `gehad` is de dag waarvoor je
 * al iets deed, `gemeld` en `taak_voor` de dag waarvoor er al een melding of taak is.
 */
export default { name: "Papieren", sql: `
  CREATE TABLE IF NOT EXISTS papieren (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, status TEXT NOT NULL, bron TEXT NOT NULL, ding INTEGER NOT NULL, message_id INTEGER, file_id INTEGER, naam TEXT NOT NULL,
    afzender TEXT NOT NULL DEFAULT '', soort TEXT NOT NULL DEFAULT 'anders', titel TEXT NOT NULL DEFAULT '', datum TEXT, begin TEXT, eind TEXT, opzeg TEXT NOT NULL DEFAULT '', verlengt TEXT NOT NULL DEFAULT '',
    bedrag INTEGER, per TEXT NOT NULL DEFAULT '', valuta TEXT NOT NULL DEFAULT 'EUR', kenmerk TEXT NOT NULL DEFAULT '', notitie TEXT NOT NULL DEFAULT '',
    vooraf INTEGER, gehad TEXT, opgezegd TEXT, vervangen TEXT, taak_id INTEGER, taak_voor TEXT, gemeld TEXT, gelezen TEXT NOT NULL DEFAULT '{}', gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS papieren_ding ON papieren(user_id, bron, ding);
  CREATE INDEX IF NOT EXISTS papieren_status ON papieren(user_id, status);
  CREATE INDEX IF NOT EXISTS papieren_file ON papieren(file_id);
  CREATE TABLE IF NOT EXISTS papier_gezien (soort TEXT NOT NULL, ding INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (user_id, soort, ding)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS papier_leer (user_id INTEGER NOT NULL, sleutel TEXT NOT NULL, leer TEXT NOT NULL, PRIMARY KEY (user_id, sleutel));
` };
