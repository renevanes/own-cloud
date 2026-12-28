import type Database from "better-sqlite3";

type DB = Database.Database;

/**
 * Schema voor meerdere gebruikers (gezin en extra gebruikers).
 *
 * Alleen DDL: deze functie schrijft nooit rijen. Daardoor kan hij veilig op elke node draaien (ook op een volger,
 * waar schrijven geblokkeerd is) en vóór het toepassen van wijzigingen bij herstel uit een back-up.
 *
 * - messages, calendars: kolom user_id via ALTER TABLE ... ADD COLUMN met DEFAULT 1 (bestaande rijen → eigenaar).
 * - events, photos, albums: tabel opnieuw opbouwen (lokaal, zonder triggers), omdat de oude UNIQUE-beperking op
 *   uid / sha256 / name per gebruiker moet gelden. Rij-id's blijven gelijk, er komt niets in de changelog.
 * - users: nieuwe tabel. De eigenaar (id 1) staat er niet in: zijn wachtwoord en adres staan zoals altijd in
 *   settings (password_hash, mail_from), zodat bestaande clouds, de console en set-password blijven werken.
 *
 * Idempotent: een tweede keer doet niets.
 */
export function migrateUserSchema(db: DB) {
  const cols = (t: string) => (db.prepare(`PRAGMA table_info("${t}")`).all() as { name: string }[]).map((c) => c.name);
  const exists = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id             INTEGER PRIMARY KEY,          -- 2, 3, …  (1 = eigenaar, niet in deze tabel)
      localpart      TEXT UNIQUE,                  -- deel vóór de @; NULL na verwijderen
      name           TEXT NOT NULL,
      password_hash  TEXT,
      status         TEXT NOT NULL DEFAULT 'active', -- invited | active | disabled | removed
      invite_hash    TEXT,                         -- sha256 van de uitnodigingscode
      invite_expires INTEGER,
      session_gen    INTEGER NOT NULL DEFAULT 0,   -- ophogen = alle sessies van deze gebruiker ongeldig
      created        INTEGER NOT NULL,
      updated        INTEGER NOT NULL
    );
  `);

  // Eerst op slot, dan pas kijken: een tweede proces (wachtwoord zetten tijdens het opstarten) kan hier tegelijk mee bezig zijn.
  const zonder = (t: string) => exists(t) && !cols(t).includes("user_id");
  for (const t of ["messages", "calendars"]) if (zonder(t)) {
    db.transaction(() => { if (zonder(t)) db.exec(`ALTER TABLE ${t} ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1`); }).immediate();
  }
  if (exists("messages")) {
    db.exec(`
      DROP INDEX IF EXISTS messages_msgid;
      CREATE UNIQUE INDEX IF NOT EXISTS messages_user_msgid ON messages(user_id, message_id) WHERE message_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS messages_user_folder_date ON messages(user_id, folder, date DESC);
      CREATE INDEX IF NOT EXISTS messages_msgid_any ON messages(message_id);
      CREATE INDEX IF NOT EXISTS messages_van ON messages(user_id, lower(from_addr), date);
      CREATE INDEX IF NOT EXISTS messages_ruimte ON messages(user_id, size);
      -- Welke mail kan worden ingepakt: elke server vraagt dit elk uur, ook als er niets te doen is.
      CREATE INDEX IF NOT EXISTS messages_inpakken ON messages(size, raw_path) WHERE raw_path IS NOT NULL;
      -- Tellen per map, met de kleine kolommen erbij. In de tabel staan die achter de tekst van het bericht: zonder deze index leest tellen alle mail.
      CREATE INDEX IF NOT EXISTS messages_tellen ON messages(user_id, folder, date DESC, is_read, size);
      -- Hoeveel er ongelezen is, vraagt elk open scherm steeds opnieuw (src/postvakken/routes.ts). Alleen de ongelezen berichten, met het gesprek erbij:
      -- eerst las dat de hele map, en dat duurde tellen lang als de schijf het druk had.
      CREATE INDEX IF NOT EXISTS messages_ongelezen ON messages(user_id, folder, thread_key) WHERE is_read = 0;
      CREATE INDEX IF NOT EXISTS messages_labels ON messages(user_id, date DESC, labels) WHERE labels <> '[]';
      -- Eén gesprek openen: zonder deze koos de database de index hierboven en las hij alle mail van je om er een paar te vinden.
      CREATE INDEX IF NOT EXISTS messages_gesprek ON messages(user_id, thread_key, date);
      CREATE INDEX IF NOT EXISTS messages_ster ON messages(user_id, date DESC) WHERE is_starred = 1;
    `);
  }
  if (exists("attachments")) db.exec("CREATE INDEX IF NOT EXISTS attachments_ruimte ON attachments(message_id, size)");
  if (exists("calendars")) db.exec("CREATE INDEX IF NOT EXISTS calendars_user ON calendars(user_id)");

  const rebuild: { table: string; create: string; indexes: string }[] = [
    {
      table: "events",
      create: `CREATE TABLE events_new (
        id           INTEGER PRIMARY KEY,
        uid          TEXT NOT NULL,
        calendar_id  INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
        title        TEXT NOT NULL,
        description  TEXT,
        location     TEXT,
        start        INTEGER NOT NULL,
        end          INTEGER NOT NULL,
        all_day      INTEGER NOT NULL DEFAULT 0,
        tz           TEXT,
        rrule        TEXT,
        exdates      TEXT NOT NULL DEFAULT '[]',
        reminder_min INTEGER,
        updated      INTEGER NOT NULL,
        user_id      INTEGER NOT NULL DEFAULT 1,
        UNIQUE (user_id, uid)
      )`,
      indexes: `CREATE INDEX IF NOT EXISTS events_range ON events(start, end);
        CREATE INDEX IF NOT EXISTS events_agenda_eind ON events(calendar_id, end) WHERE rrule IS NULL;
        CREATE INDEX IF NOT EXISTS events_agenda_reeks ON events(calendar_id, start) WHERE rrule IS NOT NULL;
        CREATE INDEX IF NOT EXISTS events_user_range ON events(user_id, start, end);`,
    },
    {
      table: "photos",
      create: `CREATE TABLE photos_new (
        id          INTEGER PRIMARY KEY,
        sha256      TEXT NOT NULL,
        filename    TEXT NOT NULL,
        mime        TEXT,
        size        INTEGER,
        width       INTEGER,
        height      INTEGER,
        taken_at    INTEGER NOT NULL,
        lat         REAL,
        lon         REAL,
        camera      TEXT,
        description TEXT,
        is_video    INTEGER NOT NULL DEFAULT 0,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        path        TEXT NOT NULL,
        thumb_path  TEXT,
        added       INTEGER NOT NULL,
        deleted_at  INTEGER,
        user_id     INTEGER NOT NULL DEFAULT 1,
        UNIQUE (user_id, sha256)
      )`,
      indexes: `CREATE INDEX IF NOT EXISTS photos_taken ON photos(taken_at DESC);
        CREATE INDEX IF NOT EXISTS photos_user_taken ON photos(user_id, taken_at DESC);
        CREATE INDEX IF NOT EXISTS photos_path ON photos(path);
        CREATE INDEX IF NOT EXISTS photos_thumb_path ON photos(thumb_path);
        CREATE INDEX IF NOT EXISTS photos_ruimte ON photos(user_id, size, deleted_at, is_video);
        CREATE INDEX IF NOT EXISTS photos_plek ON photos(user_id, lat, lon, deleted_at) WHERE lat IS NOT NULL;`,
    },
    {
      table: "albums",
      create: `CREATE TABLE albums_new (
        id      INTEGER PRIMARY KEY,
        name    TEXT NOT NULL,
        user_id INTEGER NOT NULL DEFAULT 1,
        UNIQUE (user_id, name)
      )`,
      indexes: "",
    },
  ];

  const todo = rebuild.filter((r) => exists(r.table) && !cols(r.table).includes("user_id"));
  if (todo.length) {
    // Volgens de SQLite-procedure voor schemawijzigingen: zonder foreign keys, alles in één transactie.
    const fk = db.pragma("foreign_keys", { simple: true });
    db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        for (const r of todo) {
          const old = cols(r.table);
          if (old.includes("user_id")) continue;
          db.exec(`DROP TABLE IF EXISTS ${r.table}_new`);
          db.exec(r.create);
          const keep = old.map((c) => `"${c}"`).join(", ");
          db.exec(`INSERT INTO ${r.table}_new (${keep}) SELECT ${keep} FROM ${r.table}`);
          db.exec(`DROP TABLE ${r.table}`);
          db.exec(`ALTER TABLE ${r.table}_new RENAME TO ${r.table}`);
        }
      }).immediate();
    } finally {
      if (fk) db.pragma("foreign_keys = ON");
    }
  }
  for (const r of rebuild) if (exists(r.table) && r.indexes) db.exec(r.indexes);
}
