import Database from "better-sqlite3";
import { paths } from "./config.js";
import { migrateUserSchema } from "./userSchema.js";
import { migrateFeatures } from "./migrations.js";
import { bijBotsing, schema } from "./schema.js";
import { eenmaal, vergeet } from "./momentopname.js";
import { opSlot, sluitAlles, vanSlot } from "./sloten.js";
import { meetVragen } from "./tragevragen.js";
import { plat } from "./plat.js";
import { weigerBytes } from "./cluster/changelog.js";

export const db = new Database(paths.db);
meetVragen(db);
// Zetten twee processen een nieuwe database tegelijk klaar, dan wacht SQLite bij deze ene stap niet zelf op de ander.
for (let keer = 0; ; keer++) try { db.pragma("journal_mode = WAL"); break; } catch (e) { if ((e as { code?: string }).code !== "SQLITE_BUSY" || keer >= 100) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }
db.pragma("foreign_keys = ON");
db.pragma("synchronous = FULL");
db.function("plat", { deterministic: true }, plat);

schema(db, `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ───────────── Mail ─────────────
CREATE TABLE IF NOT EXISTS messages (
  id            INTEGER PRIMARY KEY,
  message_id    TEXT,                 -- Message-ID header (dedup bij import)
  thread_key    TEXT,                 -- voor gesprekweergave
  folder        TEXT NOT NULL DEFAULT 'inbox', -- inbox | sent | archive | trash | spam | drafts
  labels        TEXT NOT NULL DEFAULT '[]',     -- JSON-array (Gmail-labels bij import)
  from_addr     TEXT,
  from_name     TEXT,
  to_addrs      TEXT,                 -- JSON
  cc_addrs      TEXT,                 -- JSON
  subject       TEXT,
  snippet       TEXT,
  body_text     TEXT,
  body_html     TEXT,
  date          INTEGER NOT NULL,     -- unix ms
  is_read       INTEGER NOT NULL DEFAULT 0,
  is_starred    INTEGER NOT NULL DEFAULT 0,
  raw_path      TEXT,                 -- origineel .eml op schijf
  size          INTEGER
);
CREATE INDEX IF NOT EXISTS messages_folder_date ON messages(folder, date DESC);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_key);
CREATE INDEX IF NOT EXISTS messages_raw_path ON messages(raw_path); -- is een bestand nog nodig? (removeUnreferencedFiles)

CREATE TABLE IF NOT EXISTS attachments (
  id          INTEGER PRIMARY KEY,
  message_id  INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  filename    TEXT,
  mime        TEXT,
  size        INTEGER,
  path        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS attachments_message ON attachments(message_id);
CREATE INDEX IF NOT EXISTS attachments_path ON attachments(path);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  subject, from_addr, from_name, body_text, content='messages', content_rowid='id'
);
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, subject, from_addr, from_name, body_text)
  VALUES (new.id, new.subject, new.from_addr, new.from_name, new.body_text);
END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF subject, from_addr, from_name, body_text ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_addr, from_name, body_text)
  VALUES ('delete', old.id, old.subject, old.from_addr, old.from_name, old.body_text);
  INSERT INTO messages_fts(rowid, subject, from_addr, from_name, body_text)
  VALUES (new.id, new.subject, new.from_addr, new.from_name, new.body_text);
END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_addr, from_name, body_text)
  VALUES ('delete', old.id, old.subject, old.from_addr, old.from_name, old.body_text);
END;

-- ───────────── Agenda ─────────────
CREATE TABLE IF NOT EXISTS calendars (
  id     INTEGER PRIMARY KEY,
  name   TEXT NOT NULL,
  color  TEXT NOT NULL DEFAULT '#3f6f4a'
);

CREATE TABLE IF NOT EXISTS events (
  id           INTEGER PRIMARY KEY,
  uid          TEXT NOT NULL UNIQUE,      -- iCal UID (dedup bij import)
  calendar_id  INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  description  TEXT,
  location     TEXT,
  start        INTEGER NOT NULL,          -- unix ms
  end          INTEGER NOT NULL,          -- unix ms
  all_day      INTEGER NOT NULL DEFAULT 0,
  tz           TEXT,                      -- IANA-tijdzone van het origineel
  rrule        TEXT,                      -- RFC 5545 RRULE, zonder 'RRULE:'
  exdates      TEXT NOT NULL DEFAULT '[]',-- JSON-array van unix ms
  reminder_min INTEGER,                   -- herinnering X minuten vooraf
  updated      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_range ON events(start, end);
-- Zien wanneer iemand bezet is, ook met tienduizenden afspraken (src/calendar/bezet.ts)
CREATE INDEX IF NOT EXISTS events_agenda_eind ON events(calendar_id, end) WHERE rrule IS NULL;
CREATE INDEX IF NOT EXISTS events_agenda_reeks ON events(calendar_id, start) WHERE rrule IS NOT NULL;

-- ───────────── Foto's ─────────────
CREATE TABLE IF NOT EXISTS photos (
  id          INTEGER PRIMARY KEY,
  sha256      TEXT NOT NULL UNIQUE,       -- dedup
  filename    TEXT NOT NULL,
  mime        TEXT,
  size        INTEGER,
  width       INTEGER,
  height      INTEGER,
  taken_at    INTEGER NOT NULL,           -- unix ms (EXIF, Takeout-JSON of bestandsdatum)
  lat         REAL,
  lon         REAL,
  camera      TEXT,
  description TEXT,
  is_video    INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  path        TEXT NOT NULL,
  thumb_path  TEXT,
  added       INTEGER NOT NULL,
  deleted_at  INTEGER                   -- prullenbak (zacht verwijderd)
);
CREATE INDEX IF NOT EXISTS photos_taken ON photos(taken_at DESC);

CREATE TABLE IF NOT EXISTS albums (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS album_photos (
  album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  PRIMARY KEY (album_id, photo_id)
);
`);

// Migratie oudere databases
const photoCols = (db.prepare("PRAGMA table_info(photos)").all() as { name: string }[]).map((c) => c.name);
if (!photoCols.includes("deleted_at")) db.exec("ALTER TABLE photos ADD COLUMN deleted_at INTEGER");
// Meerdere gebruikers: alleen schemawijzigingen (zie userSchema.ts en CLUSTER.md).
bijBotsing(() => migrateUserSchema(db));
migrateFeatures(db);

// ───────────── Cluster-register (gerepliceerd) ─────────────
schema(db, `
CREATE TABLE IF NOT EXISTS nodes (
  id          TEXT PRIMARY KEY,
  name        TEXT,
  kind        TEXT NOT NULL,                -- data | witness
  provider    TEXT NOT NULL,
  region      TEXT,
  country     TEXT,
  size        TEXT,
  server_id   TEXT,
  ipv4        TEXT,
  ipv6        TEXT,
  cluster_url TEXT,
  api_url     TEXT,
  status      TEXT NOT NULL,                -- provisioning | syncing | ready | removing | removed | failed
  join_token_hash TEXT,
  monthly_cost REAL,
  created     INTEGER NOT NULL,
  updated     INTEGER NOT NULL,
  last_error  TEXT
);
CREATE TABLE IF NOT EXISTS cluster_jobs (
  id       TEXT PRIMARY KEY,
  type     TEXT NOT NULL,
  params   TEXT NOT NULL DEFAULT '{}',
  state    TEXT NOT NULL DEFAULT '{}',
  status   TEXT NOT NULL DEFAULT 'pending', -- pending | running | done | failed
  after    TEXT,                            -- wacht op deze job
  error    TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created  INTEGER NOT NULL,
  updated  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cluster_events (
  id      INTEGER PRIMARY KEY,
  ts      INTEGER NOT NULL,
  level   TEXT NOT NULL DEFAULT 'info',
  kind    TEXT NOT NULL,
  message TEXT NOT NULL,
  data    TEXT
);
`);

const eigenaar = Number((db.prepare("SELECT value FROM settings WHERE key = 'owner_id'").get() as { value: string } | undefined)?.value) || 1;
if (!db.prepare("SELECT 1 FROM calendars WHERE user_id = ? LIMIT 1").get(eigenaar) && process.env.EIGEN_ROLE !== "replica") {
  try { db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?, ?, ?)").run("Persoonlijk", "#3f6f4a", eigenaar); } catch { /* replica: komt via replicatie */ }
}

export function getSetting(key: string): string | undefined {
  return eenmaal(`instelling:${key}`, () => vanSlot(key, (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value));
}
export function setSetting(key: string, value: string) {
  if (getSetting(key) === value) return;
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, opSlot(key, value));
  vergeet(`instelling:${key}`);
}
/** Een losse server, zonder andere servers om op te wachten. In een cluster doet de leider dit (cluster/updates.ts). */
export const sluitInstellingen = () => sluitAlles(db);

if (process.env.EIGEN_BYTES === "weiger") weigerBytes(db); // alleen in de tests
