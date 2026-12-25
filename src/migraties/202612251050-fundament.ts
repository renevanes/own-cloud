/** Het fundament voor meer mensen in een cloud: rollen, logboek, groepen en gasten. Uitleg: FUNDAMENT.md. */
export default { name: "Rollen, logboek, groepen en gasten", sql: `
  CREATE TABLE IF NOT EXISTS rollen (user_id INTEGER PRIMARY KEY, rol TEXT NOT NULL, tot INTEGER, sinds INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS cloud_log (id TEXT PRIMARY KEY, at INTEGER NOT NULL, wie INTEGER NOT NULL, soort TEXT NOT NULL, over INTEGER, detail TEXT NOT NULL DEFAULT '', van_buiten TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS idx_cloud_log_at ON cloud_log(at);
  CREATE INDEX IF NOT EXISTS idx_cloud_log_over ON cloud_log(over, at);
  CREATE TABLE IF NOT EXISTS groepen (user_id INTEGER PRIMARY KEY, soort TEXT NOT NULL DEFAULT 'groep', delen TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS groep_leden (groep_id INTEGER NOT NULL, user_id INTEGER NOT NULL, beheer INTEGER NOT NULL DEFAULT 0, sinds INTEGER NOT NULL, PRIMARY KEY (groep_id, user_id));
  CREATE INDEX IF NOT EXISTS idx_groep_leden_user ON groep_leden(user_id);
  CREATE TABLE IF NOT EXISTS gasten (user_id INTEGER PRIMARY KEY, email TEXT NOT NULL, tot INTEGER, door INTEGER NOT NULL, created INTEGER NOT NULL);
` };
