export default { name: "Ruimtes en spullen reserveren", sql: `
  CREATE TABLE IF NOT EXISTS ruimtes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    soort TEXT NOT NULL DEFAULT 'ruimte',  -- ruimte | ding
    naam TEXT NOT NULL,
    plekken INTEGER,                       -- hoeveel mensen erin passen
    uitleg TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS event_ruimtes (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    ruimte_id INTEGER NOT NULL,
    door INTEGER NOT NULL,                 -- wie reserveerde
    created INTEGER NOT NULL,
    PRIMARY KEY (event_id, ruimte_id)
  );
  CREATE INDEX IF NOT EXISTS event_ruimtes_ruimte ON event_ruimtes(ruimte_id);
` };
