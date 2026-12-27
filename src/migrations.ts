import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type Database from "better-sqlite3";
import { bijBotsing, schema } from "./schema.js";

interface Migratie { id: number; name: string; sql: string }

/** Migraties met een eigen bestand: <nummer>-<onderwerp>.ts, met als nummer het tijdstip (src/migraties/LEESMIJ.md). */
export async function laadMigraties(map: string): Promise<Migratie[]> {
  if (!fs.existsSync(map)) return [];
  const uit: Migratie[] = [];
  for (const f of fs.readdirSync(map).filter((n) => /\.(ts|js)$/.test(n) && !n.endsWith(".d.ts")).sort()) {
    const id = Number(/^(\d{12})-[a-z0-9-]+\.(?:ts|js)$/.exec(f)?.[1]);
    const { name, sql } = (await import(pathToFileURL(path.join(map, f)).href)).default ?? {};
    if (!id || !name || !sql) throw new Error(`Migratie ${f} klopt niet: zie src/migraties/LEESMIJ.md`);
    if (uit.some((m) => m.id === id)) throw new Error(`Twee migraties met nummer ${id}: geef er één een ander tijdstip`);
    uit.push({ id, name, sql });
  }
  return uit;
}
const LOSSE = await laadMigraties(path.join(import.meta.dirname, "migraties"));

/** DDL runs before replication on every node and before replaying restored entries. */
export const SCHEMA_CAPABILITY = "review-v1";
export function migrateFeatures(db: Database.Database) {
  schema(db, `CREATE TABLE IF NOT EXISTS _schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL);`);
  // Deze lijst groeit niet meer: een nieuwe migratie krijgt een eigen bestand in src/migraties/.
  const migrations: Migratie[] = [{ id: 1, name: "Veilige accounts en uitbreidingen", sql: `
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, generation INTEGER NOT NULL, created INTEGER NOT NULL,
      expires INTEGER NOT NULL, last_used INTEGER NOT NULL, label TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions(user_id, expires);
    CREATE TABLE IF NOT EXISTS user_mfa (
      user_id INTEGER PRIMARY KEY, secret TEXT, pending TEXT, last_step INTEGER NOT NULL DEFAULT -1,
      recovery TEXT NOT NULL DEFAULT '[]', updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_credentials (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
      scopes TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, generation INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, email TEXT, phone TEXT,
      vcard TEXT NOT NULL, revision INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS contacts_user ON contacts(user_id, name);
    CREATE TABLE IF NOT EXISTS dav_resources (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
      filename TEXT NOT NULL, data TEXT NOT NULL, etag TEXT NOT NULL, updated INTEGER NOT NULL,
      UNIQUE(user_id, calendar_id, filename)
    );
    CREATE TABLE IF NOT EXISTS resource_shares (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, resource_id INTEGER NOT NULL, owner_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL,
      UNIQUE(kind, resource_id, member_id)
    );
    CREATE INDEX IF NOT EXISTS resource_shares_member ON resource_shares(member_id, status);
    CREATE TABLE IF NOT EXISTS mail_drafts (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, mail TEXT NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mail_outbox (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, request_hash TEXT NOT NULL, mail TEXT NOT NULL,
      raw_path TEXT NOT NULL, message_id TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL,
      updated INTEGER NOT NULL, next_attempt INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
      error TEXT, sent_id INTEGER, UNIQUE(user_id, request_hash)
    );
    CREATE INDEX IF NOT EXISTS mail_outbox_due ON mail_outbox(status, next_attempt);
    CREATE TABLE IF NOT EXISTS mail_delivery (
      outbox_id TEXT NOT NULL REFERENCES mail_outbox(id) ON DELETE CASCADE, address TEXT NOT NULL,
      status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, updated INTEGER NOT NULL,
      PRIMARY KEY(outbox_id, address)
    );
    CREATE TABLE IF NOT EXISTS mail_rules (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, field TEXT NOT NULL, pattern TEXT NOT NULL,
      folder TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS import_uploads (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL,
      received INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS import_chunks (
      upload_id TEXT NOT NULL REFERENCES import_uploads(id) ON DELETE CASCADE, offset INTEGER NOT NULL,
      path TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY(upload_id, offset)
    );
    CREATE TABLE IF NOT EXISTS import_jobs (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, uploads TEXT NOT NULL, status TEXT NOT NULL,
      progress TEXT NOT NULL, error TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL,
      finished INTEGER, cancelled INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS import_jobs_user ON import_jobs(user_id, created);
    CREATE TABLE IF NOT EXISTS photo_tags (
      photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE, tag TEXT NOT NULL,
      PRIMARY KEY(photo_id, tag)
    );
    CREATE TABLE IF NOT EXISTS photo_text (
      photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE, text TEXT NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS api_operations (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, method TEXT NOT NULL, url TEXT NOT NULL,
      request_hash TEXT NOT NULL, status INTEGER NOT NULL, response TEXT, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS _resource_reservations (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, bytes INTEGER NOT NULL, expires INTEGER NOT NULL
    );
  ` }, { id: 2, name: "DAV-adressen en mailcontroles", sql: `
    CREATE TABLE IF NOT EXISTS dav_collections (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, slug TEXT NOT NULL,
      calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE, UNIQUE(user_id,slug)
    );
    CREATE TABLE IF NOT EXISTS mail_security (
      message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      status TEXT NOT NULL, score REAL, action TEXT, details TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS contact_resources (
      id TEXT PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
      filename TEXT NOT NULL, UNIQUE(user_id,filename)
    );
  ` }, { id: 3, name: "Fotoverwerking", sql: `
    CREATE TABLE IF NOT EXISTS media_jobs (
      id TEXT PRIMARY KEY, photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL, status TEXT NOT NULL, error TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS media_jobs_due ON media_jobs(status, created);
  ` }, { id: 4, name: "Opslaggebruik van postvak uit", sql: `
    ALTER TABLE mail_outbox ADD COLUMN size INTEGER NOT NULL DEFAULT 0;
  ` }, { id: 5, name: "Passkeys", sql: `
    CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, public_key TEXT NOT NULL, alg INTEGER NOT NULL,
      sign_count INTEGER NOT NULL DEFAULT 0, label TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER
    );
    CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys(user_id);
  ` }, { id: 6, name: "Directe meldingen", sql: `
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      label TEXT NOT NULL, created INTEGER NOT NULL, last_ok INTEGER, failures INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id);
  ` }, { id: 7, name: "Mailprogramma's (IMAP)", sql: `
    CREATE TABLE IF NOT EXISTS imap_folders (
      user_id INTEGER NOT NULL, folder TEXT NOT NULL, uidvalidity INTEGER NOT NULL, uidnext INTEGER NOT NULL,
      PRIMARY KEY (user_id, folder)
    );
    CREATE TABLE IF NOT EXISTS imap_uids (
      user_id INTEGER NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL, message_id INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, folder, uid), UNIQUE (user_id, folder, message_id)
    );
  ` }, { id: 8, name: "Gezichtsherkenning", sql: `
    CREATE TABLE IF NOT EXISTS face_users (user_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS face_people (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE (user_id, name)
    );
    CREATE TABLE IF NOT EXISTS face_scans (
      photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, status TEXT NOT NULL,
      faces INTEGER NOT NULL DEFAULT 0, error TEXT, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS face_scans_user ON face_scans(user_id);
    CREATE TABLE IF NOT EXISTS faces (
      id INTEGER PRIMARY KEY AUTOINCREMENT, photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
      x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, score REAL NOT NULL, embedding TEXT NOT NULL,
      cluster INTEGER, person_id INTEGER REFERENCES face_people(id) ON DELETE SET NULL, manual INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS faces_photo ON faces(photo_id);
    CREATE INDEX IF NOT EXISTS faces_user ON faces(user_id, cluster);
    CREATE INDEX IF NOT EXISTS faces_person ON faces(person_id);
  ` }, { id: 9, name: "Foutlogboek van de app", sql: `
    CREATE TABLE IF NOT EXISTS app_errors (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, device TEXT NOT NULL, android TEXT NOT NULL, version TEXT NOT NULL,
      soort TEXT NOT NULL, text TEXT NOT NULL, groep TEXT NOT NULL, at INTEGER NOT NULL, received INTEGER NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS app_errors_user ON app_errors(user_id, at);
  ` }, { id: 10, name: "Bestanden", sql: `
    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      parent_id INTEGER,                    -- de map waar het in staat; NULL = bovenste niveau
      is_folder INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0, sha256 TEXT, path TEXT,
      created INTEGER NOT NULL, updated INTEGER NOT NULL,
      deleted_at INTEGER, trash_root INTEGER -- prullenbak: met welk item dit is weggegooid (zichzelf of een map erboven)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS files_name ON files(user_id, COALESCE(parent_id, 0), name) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS files_parent ON files(user_id, parent_id);
    CREATE INDEX IF NOT EXISTS files_path ON files(path);
    CREATE INDEX IF NOT EXISTS files_trash ON files(trash_root);
    CREATE TABLE IF NOT EXISTS file_links (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, file_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      password_hash TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL, opened INTEGER NOT NULL DEFAULT 0, last_opened INTEGER
    );
    CREATE INDEX IF NOT EXISTS file_links_file ON file_links(file_id);
  ` }, { id: 11, name: "Gemak in mail en agenda", sql: `
    CREATE TABLE IF NOT EXISTS mail_prefs (
      user_id INTEGER PRIMARY KEY, signature TEXT NOT NULL DEFAULT '', away_on INTEGER NOT NULL DEFAULT 0,
      away_from INTEGER NOT NULL DEFAULT 0, away_until INTEGER NOT NULL DEFAULT 0, away_text TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mail_away_log (
      user_id INTEGER NOT NULL, address TEXT NOT NULL, sent INTEGER NOT NULL, PRIMARY KEY (user_id, address)
    );
    CREATE TABLE IF NOT EXISTS mail_snooze (
      message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
      until INTEGER NOT NULL, returned INTEGER
    );
    CREATE INDEX IF NOT EXISTS mail_snooze_due ON mail_snooze(returned, until);
    CREATE INDEX IF NOT EXISTS mail_snooze_user ON mail_snooze(user_id, returned);
    CREATE TABLE IF NOT EXISTS mail_invites (
      user_id INTEGER NOT NULL, uid TEXT NOT NULL, recurrence TEXT NOT NULL DEFAULT '', answer TEXT NOT NULL,
      sequence INTEGER NOT NULL, organizer TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL,
      PRIMARY KEY (user_id, uid, recurrence)
    );
  ` }, { id: 12, name: "Notities en taken", sql: `
    CREATE TABLE IF NOT EXISTS user_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, deleted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS user_notes_user ON user_notes(user_id, deleted_at, updated);
    CREATE TABLE IF NOT EXISTS task_lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS task_lists_user ON task_lists(user_id);
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      list_id INTEGER,                      -- NULL = "Mijn taken"
      title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
      due TEXT,                             -- kalenderdag, JJJJ-MM-DD
      remind_at INTEGER, reminded_at INTEGER,
      repeat TEXT NOT NULL DEFAULT '', repeat_day INTEGER, tz TEXT NOT NULL,
      done_at INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL, deleted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS tasks_user ON tasks(user_id, done_at, due);
    CREATE INDEX IF NOT EXISTS tasks_list ON tasks(list_id);
    CREATE INDEX IF NOT EXISTS tasks_remind ON tasks(remind_at) WHERE reminded_at IS NULL;
  ` }, { id: 13, name: "Beveiligingslogboek", sql: `
    CREATE TABLE IF NOT EXISTS security_events (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, at INTEGER NOT NULL, soort TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '', apparaat TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', aantal INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS security_events_user ON security_events(user_id, at);
  ` }, { id: 14, name: "Meldingen", sql: `
    CREATE TABLE IF NOT EXISTS meldingen (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, soort TEXT NOT NULL, sleutel TEXT,
      titel TEXT NOT NULL, tekst TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
      bericht INTEGER,                      -- mail: gelezen of uit de inbox = melding vervalt
      lijst INTEGER NOT NULL, telefoon INTEGER NOT NULL, computer INTEGER NOT NULL,
      wekker INTEGER NOT NULL DEFAULT 0,    -- de telefoon zet hiervoor zelf de wekker
      wacht INTEGER NOT NULL DEFAULT 0,     -- kwam binnen in stille uren; nog niet samengevat
      gemaakt INTEGER NOT NULL, gelezen INTEGER, UNIQUE (user_id, sleutel)
    );
    CREATE INDEX IF NOT EXISTS meldingen_user ON meldingen(user_id, id);
    CREATE INDEX IF NOT EXISTS meldingen_wacht ON meldingen(user_id) WHERE wacht = 1;
    CREATE TABLE IF NOT EXISTS melding_instellingen (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL, bijgewerkt INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS melding_apparaten (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, soort TEXT NOT NULL);
  ` }, { id: 15, name: "Uitgebreide mailregels en eigen labels", sql: `
    CREATE TABLE IF NOT EXISTS mail_rule_extra (
      rule_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
      more TEXT NOT NULL DEFAULT '[]',      -- de voorwaarden na de eerste
      moves INTEGER NOT NULL DEFAULT 1,     -- 0 = niet verplaatsen
      label TEXT, mark_read INTEGER NOT NULL DEFAULT 0, star INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS mail_labels (
      user_id INTEGER NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (user_id, name)
    );
  ` }, { id: 16, name: "Kluis", sql: `
    -- Alles hierin is op het apparaat van de gebruiker versleuteld (src/kluis, web/kluis/geheim.js).
    CREATE TABLE IF NOT EXISTS kluizen (
      user_id INTEGER PRIMARY KEY, id TEXT NOT NULL,
      sleutels TEXT NOT NULL,               -- de hoofdsleutel, versleuteld met het wachtwoord en met de herstelcode
      bewijs TEXT NOT NULL,                 -- hash van een bewijs dat alleen een open kluis kan geven
      versie INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS kluis_items (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kop TEXT NOT NULL, versie INTEGER NOT NULL,
      delen INTEGER NOT NULL, klaar INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, deleted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS kluis_items_user ON kluis_items(user_id, id);
    CREATE TABLE IF NOT EXISTS kluis_delen (
      item_id TEXT NOT NULL, n INTEGER NOT NULL, user_id INTEGER NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
      PRIMARY KEY (item_id, n)
    );
    CREATE INDEX IF NOT EXISTS kluis_delen_user ON kluis_delen(user_id);
    CREATE INDEX IF NOT EXISTS kluis_delen_path ON kluis_delen(path);
  ` }, { id: 17, name: "Gasten bij afspraken", sql: `
    CREATE TABLE IF NOT EXISTS event_meetings (
      event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
      sequence INTEGER NOT NULL DEFAULT 0, hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS event_guests (
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, address TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (event_id, address)
    );
  ` }, { id: 20, name: "Extra en gedeelde postvakken", sql: `
    CREATE TABLE IF NOT EXISTS postvakken (
      user_id INTEGER PRIMARY KEY,          -- het nummer in users (zonder wachtwoord)
      kind TEXT NOT NULL,                   -- adres | kopie
      address TEXT,                         -- bij een kopie: het adres bij de andere aanbieder
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS postvak_leden (
      postvak_id INTEGER NOT NULL, user_id INTEGER NOT NULL, notify INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL,
      PRIMARY KEY (postvak_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS postvak_leden_user ON postvak_leden(user_id);
    CREATE TABLE IF NOT EXISTS mail_sent_by (
      message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, user_id INTEGER NOT NULL
    );
  ` }];
  for (const m of [...migrations, ...LOSSE]) {
    const gedaan = () => !!db.prepare("SELECT 1 FROM _schema_migrations WHERE id = ?").get(m.id);
    // Een ander proces (een opdracht naast de draaiende cloud) kan net hetzelfde doen: pas kijken als wij aan de beurt zijn. Botst het toch, dan is er niets half gedaan.
    const doe = db.transaction(() => {
      if (gedaan()) return;
      db.exec(m.sql);
      db.prepare("INSERT INTO _schema_migrations VALUES (?, ?)").run(m.id, m.name);
    });
    bijBotsing(() => { if (!gedaan()) doe.immediate(); });
  }
}
