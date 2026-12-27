/**
 * Samen typen in een notitie (src/samen, src/taken/samen.ts). `staat` is de notitie zoals Yjs hem bijhoudt: daarmee komen wijzigingen van
 * mensen die tegelijk typen, of even geen verbinding hadden, weer bij elkaar. Als tekst (base64), want zo gaat hij mee naar de andere servers.
 */
export default { name: "Samen typen in notities", sql: `
  CREATE TABLE IF NOT EXISTS notitie_samen (
    note_id INTEGER PRIMARY KEY REFERENCES user_notes(id) ON DELETE CASCADE,
    reeks TEXT NOT NULL,             -- hoort een toestel nog bij deze staat? Anders voegt het de tekst samen
    staat TEXT NOT NULL,
    versie INTEGER NOT NULL          -- user_notes.updated waar deze staat bij hoort
  );
  CREATE TABLE IF NOT EXISTS notitie_versies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id INTEGER NOT NULL REFERENCES user_notes(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    versie INTEGER NOT NULL,         -- user_notes.updated van deze tekst: wanneer hij zo werd
    gemaakt INTEGER NOT NULL,        -- wanneer iemand hem ging wijzigen
    door TEXT NOT NULL DEFAULT '[]'  -- JSON: wie hem daarna wijzigden
  );
  CREATE INDEX IF NOT EXISTS notitie_versies_note ON notitie_versies(note_id, gemaakt);
` };
