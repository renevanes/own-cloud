export default { name: "Back-ups van andere apps", sql: `
  CREATE TABLE IF NOT EXISTS appbackups (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    pad TEXT NOT NULL,                    -- "Pixel 8/Versleuteld/backup.rtb": eerst de telefoon, dan de mappen van de app
    grootte INTEGER NOT NULL, delen INTEGER NOT NULL,
    klaar INTEGER NOT NULL DEFAULT 0,     -- alle delen zijn binnen
    dicht INTEGER NOT NULL DEFAULT 0,     -- de app versleutelde het zelf
    gewijzigd INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, deleted_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS appbackups_user ON appbackups(user_id, id);
  CREATE TABLE IF NOT EXISTS appbackup_delen (
    item_id TEXT NOT NULL, n INTEGER NOT NULL, user_id INTEGER NOT NULL,
    path TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY (item_id, n)
  );
  CREATE INDEX IF NOT EXISTS appbackup_delen_user ON appbackup_delen(user_id);
  CREATE INDEX IF NOT EXISTS appbackup_delen_path ON appbackup_delen(path);
` };
