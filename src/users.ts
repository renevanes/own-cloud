/**
 * Gebruikers van deze cloud (gezin en extra gebruikers).
 *
 * De eigenaar (OWNER_ID, meestal gebruiker 1; zie src/eigenaar) staat níet in de tabel users: zijn wachtwoord en adres staan zoals altijd in
 * settings (password_hash, mail_from). Daardoor werkt een bestaande cloud na het bijwerken precies als voorheen.
 * Extra gebruikers (id 2, 3, …) staan in users. Verwijderde gebruikers blijven als lege rij staan (status 'removed'),
 * zodat een id nooit opnieuw wordt uitgedeeld en oude sessies nooit bij een nieuwe gebruiker terechtkomen.
 */
import crypto from "node:crypto";
import path from "node:path";
import { config } from "./config.js";
import { db, getSetting } from "./db.js";
import { wisHier } from "./ingepakt.js";
import { ruimBeeld } from "./opslag/archief/beeld.js";
import { extraDomein, onsDomein, wieHeeft } from "./domeinen/index.js";
import { wisAangemeld } from "./vertrek/index.js";
import { runtime } from "./cluster/runtime.js";
import { ownAddress } from "./mail/instellingen.js";

/**
 * Wie de eigenaar is. Verandert alleen als de cloud wordt overgedragen (src/eigenaar): gebruik hem altijd op het moment zelf en bewaar
 * hem niet bij het laden, en schrijf nooit een losse 1.
 */
export let OWNER_ID = 1;
/** Leest wie de eigenaar is; ook op de andere servers, die het via de kopie van de database horen. */
export function verversEigenaar() { OWNER_ID = Number(getSetting("owner_id")) || 1; }
try { verversEigenaar(); } catch { /* nog geen database: dan bij het eerste verzoek */ }

export type UserStatus = "invited" | "active" | "disabled" | "removed";

export interface UserRow {
  id: number; localpart: string | null; name: string; password_hash: string | null; status: UserStatus;
  invite_hash: string | null; invite_expires: number | null; session_gen: number; created: number; updated: number;
}

export interface User {
  id: number;
  name: string;
  address: string;
  localpart: string;
  owner: boolean;
  status: UserStatus;
  sessionGen: number;
}

export function mailDomain(): string {
  return (ownAddress().split("@")[1] ?? config.mailDomains[0] ?? "").toLowerCase();
}

function ownerUser(): User {
  const address = ownAddress().toLowerCase();
  const localpart = address.split("@")[0] ?? "";
  const name = getSetting("owner_name") || (localpart ? localpart[0].toUpperCase() + localpart.slice(1) : "Eigenaar");
  return { id: OWNER_ID, name, address, localpart, owner: true, status: "active", sessionGen: Number(getSetting("owner_session_gen") ?? 0) };
}

function fromRow(r: UserRow): User {
  return { id: r.id, name: r.name, address: r.localpart ? `${r.localpart}@${mailDomain()}` : "", localpart: r.localpart ?? "", owner: false, status: r.status, sessionGen: r.session_gen };
}

export function userRow(id: number): UserRow | undefined {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
}

export function getUser(id: number): User | null {
  if (id === OWNER_ID) return ownerUser();
  const r = userRow(id);
  return r && r.status !== "removed" ? fromRow(r) : null;
}

/** Doen we het vaste werk op de achtergrond voor deze persoon? Met `vooraf` ook als hij zijn uitnodiging nog niet gebruikte. */
export const doetMee = (id: number, vooraf = false) => { const s = getUser(id)?.status; return s === "active" || (vooraf && s === "invited"); };

/**
 * Een extra postvak staat ook in users, maar is geen mens: nooit om op in te loggen, uit te nodigen of mee te tellen. Een gast is
 * wel een mens, maar hoort niet bij de cloud (src/gasten): hij staat nergens tussen de gebruikers.
 */
const MENS = "status != 'removed' AND id NOT IN (SELECT user_id FROM postvakken) AND id NOT IN (SELECT user_id FROM gasten)";

/** Alle gebruikers (zonder verwijderde en zonder extra postvakken), eigenaar eerst. */
export function listUsers(): User[] {
  const rows = db.prepare(`SELECT * FROM users WHERE ${MENS} ORDER BY id`).all() as UserRow[];
  return [ownerUser(), ...rows.map(fromRow)];
}

export function hasExtraUsers(): boolean {
  return !!db.prepare("SELECT 1 FROM users WHERE status != 'removed' AND id NOT IN (SELECT user_id FROM postvakken) LIMIT 1").get(); // ook een gast vult zijn adres in
}

/** Een wegwerpadres (mail/wegwerp.ts), ook als het uitstaat. */
export const wegwerpadres = (local: string) => db.prepare("SELECT localpart, user_id, aan FROM wegwerpadressen WHERE localpart = ?").get(local.toLowerCase()) as { localpart: string; user_id: number; aan: number } | undefined;

/**
 * Bij wie hoort een adres? Een extra gebruiker op zijn eigen adres; alles wat verder op onze domeinen binnenkomt
 * gaat zoals altijd naar de eigenaar (catch-all). null = niet aannemen (uitgeschakelde gebruiker of vreemd domein).
 */
export function recipientUser(address: string): number | null {
  const [local, domain] = address.toLowerCase().trim().split("@");
  if (!local || !domain || !onsDomein(domain)) return null;
  const extra = wieHeeft(address);
  if (extra !== undefined) return getUser(extra)?.status === "disabled" ? null : extra;
  if (!config.mailDomains.includes(domain)) return null; // op een extra domein alleen adressen die bestaan
  const los = wegwerpadres(local);
  if (los) return los.aan && getUser(los.user_id)?.status === "active" ? los.user_id : null;
  const r = db.prepare("SELECT id, status FROM users WHERE localpart = ?").get(local.split("+")[0]) as { id: number; status: UserStatus } | undefined;
  if (!r) return OWNER_ID;
  if (r.status === "disabled") return null;
  return r.id;
}

const LOCALPART = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
/** Adressen die bij de eigenaar blijven (meldingen van andere mailservers, DMARC-rapporten, …). */
const RESERVED = new Set(["postmaster", "abuse", "hostmaster", "webmaster", "mailer-daemon", "noreply", "no-reply", "dmarc", "tls-rapporten", "root", "admin", "security"]);
/** Waarom een nieuw adres (deel vóór de @) niet kan, of null. */
export function adresFout(localpart: string, domein = mailDomain()): string | null {
  if (!LOCALPART.test(localpart)) return "Kies een adres met alleen kleine letters, cijfers, punt, streepje of liggend streepje";
  if (RESERVED.has(localpart)) return `${localpart}@${domein} is gereserveerd voor meldingen aan de eigenaar. Kies een ander adres.`;
  if (wieHeeft(`${localpart}@${domein}`) !== undefined) return `${localpart}@${domein} is al in gebruik`;
  if (domein !== mailDomain() && extraDomein(domein)) return null;
  if (localpart === ownerUser().localpart || db.prepare("SELECT 1 FROM users WHERE localpart = ?").get(localpart) || wegwerpadres(localpart)) return `${localpart}@${mailDomain()} is al in gebruik`;
  return null;
}

/** Inloggen met naam, deel vóór de @ of het hele adres. */
export function findLogin(login: string): User | null {
  const l = login.trim().toLowerCase();
  if (!l) return null;
  const extra = l.includes("@") ? wieHeeft(l) : undefined;
  if (extra !== undefined) return listUsers().find((u) => u.id === extra) ?? null;
  const owner = ownerUser();
  if (l === owner.address || l === owner.localpart || l === owner.name.toLowerCase()) return owner;
  const local = l.includes("@") ? (l.endsWith("@" + mailDomain()) || config.mailDomains.includes(l.split("@")[1]) ? l.split("@")[0] : null) : l;
  const rows = db.prepare(`SELECT * FROM users WHERE ${MENS}`).all() as UserRow[];
  const r = rows.find((x) => x.localpart === local) ?? (!l.includes("@") ? rows.find((x) => x.name.toLowerCase() === l) : undefined);
  if (r || !l.includes("@")) return r ? fromRow(r) : null;
  const g = db.prepare("SELECT u.* FROM gasten g JOIN users u ON u.id = g.user_id AND u.status != 'removed' WHERE g.email = ?").get(l) as UserRow | undefined; // een gast: met zijn eigen mailadres
  return g ? fromRow(g) : null;
}

// ───────── Limiet ─────────

/** Maximum aantal gebruikers (inclusief de eigenaar) uit de instelling max_users; 0 = onbeperkt. */
export function maxUsers(): number {
  const n = Number(getSetting("max_users") ?? "0");
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Telt mee voor de limiet: iedereen behalve verwijderde gebruikers (ook uitgeschakelde en uitgenodigde). */
export function countUsers(): number {
  return 1 + (db.prepare(`SELECT COUNT(*) AS n FROM users WHERE ${MENS}`).get() as { n: number }).n;
}

export function limitMessage(n: number) {
  return `Je abonnement heeft ruimte voor ${n} ${n === 1 ? "gebruiker" : "gebruikers"}. Extra gebruikers regel je bij je abonnement.`;
}

// ───────── Opslag ─────────

export interface Usage { mail: number; photos: number; files: number; total: number }

export function storageUsage(): Map<number, Usage> {
  const out = new Map<number, Usage>();
  const get = (id: number) => { let u = out.get(id); if (!u) out.set(id, (u = { mail: 0, photos: 0, files: 0, total: 0 })); return u; };
  // Deze twee komen helemaal uit indexen (messages_ruimte en attachments_ruimte, userSchema.ts): de tabel zelf lezen, met alle teksten, zette een grote cloud secondenlang stil.
  for (const r of db.prepare("SELECT user_id, COALESCE(SUM(size), 0) AS n FROM messages GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).mail += r.n;
  for (const r of db.prepare("SELECT m.user_id, COALESCE(SUM(a.size), 0) AS n FROM messages m CROSS JOIN attachments a ON a.message_id = m.id GROUP BY m.user_id").all() as { user_id: number; n: number }[]) get(r.user_id).mail += r.n;
  for (const r of db.prepare("SELECT user_id, COALESCE(SUM(size), 0) AS n FROM photos GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).photos += r.n;
  for (const r of db.prepare("SELECT user_id, COALESCE(SUM(length(CAST(mail AS BLOB))),0) AS n FROM mail_drafts GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).mail += r.n;
  // Terwijl een import loopt telt wat eruit komt, niet ook nog het archief zelf: anders past een groot archief pas in een dubbel zo groot account.
  for (const r of db.prepare("SELECT user_id, COALESCE(SUM(received),0) AS n FROM import_uploads u WHERE NOT EXISTS (SELECT 1 FROM import_jobs j WHERE j.status='running' AND instr(j.uploads, u.id)) GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).mail += r.n;
  for (const r of db.prepare("SELECT user_id, COALESCE(SUM(size),0) AS n FROM mail_outbox GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).mail += r.n;
  // Dezelfde inhoud op twee plekken telt twee keer: zo is te zien wat elk bestand kost, net als bij Google Drive.
  for (const r of db.prepare("SELECT user_id, COALESCE(SUM(size),0) AS n FROM file_versions GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).files += r.n;
  for (const r of db.prepare("SELECT user_id, COALESCE(SUM(size),0) AS n FROM files GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).files += r.n;
  for (const r of db.prepare("SELECT user_id, SUM(n) AS n FROM (SELECT user_id, size AS n FROM kluis_delen UNION ALL SELECT user_id, length(kop) FROM kluis_items UNION ALL SELECT user_id, length(kort) + length(data) FROM persoonlijk UNION ALL SELECT user_id, grootte FROM later_lezen) GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).files += r.n;
  for (const r of db.prepare("SELECT user_id, SUM(size) AS n FROM appbackup_delen GROUP BY user_id").all() as { user_id: number; n: number }[]) get(r.user_id).files += r.n;
  for (const u of out.values()) u.total = u.mail + u.photos + u.files;
  return out;
}

/** Hoeveel iemand mag bewaren, in bytes; 0 = geen limiet. Zonder eigen limiet geldt de standaard van de cloud. */
export function storageLimit(userId: number): number {
  return Number(getSetting(`storage_limit:${userId}`) ?? getSetting("storage_limit_bytes") ?? 0) || 0;
}

// ───────── Uitnodigingen ─────────

export const INVITE_DAYS = 7;
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export function newInviteCode() {
  return crypto.randomBytes(24).toString("base64url");
}
export function userByInvite(code: string): UserRow | null {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(code)) return null;
  const r = db.prepare("SELECT * FROM users WHERE invite_hash = ?").get(sha256(code)) as UserRow | undefined;
  if (!r || r.status === "removed" || r.status === "disabled" || !r.invite_expires || r.invite_expires < Date.now()) return null;
  return r;
}

// ───────── Cluster: pas extra gebruikers als alle servers het kennen ─────────

/** Reden waarom er (nog) geen gebruikers bij kunnen, of null. */
export function usersBlocked(): string | null {
  return runtime.usersBlocked();
}

// ───────── Verwijderen ─────────

/** Verwijdert alle gegevens van een gebruiker (mail, agenda, foto's, albums). Bestanden alleen als niemand anders ze gebruikt. */
export function deleteUserData(userId: number) {
  if (userId === OWNER_ID) throw new Error("De eigenaar kan niet worden verwijderd");
  const files = [
    ...(db.prepare("SELECT raw_path AS p FROM messages WHERE user_id = ? AND raw_path IS NOT NULL").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT a.path AS p FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.user_id = ?").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT path AS p FROM photos WHERE user_id = ?").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT thumb_path AS p FROM photos WHERE user_id = ? AND thumb_path IS NOT NULL").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT raw_path AS p FROM mail_outbox WHERE user_id = ?").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT raw_path AS p FROM mail_wacht WHERE user_id = ?").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT path AS p FROM files WHERE user_id = ? AND path IS NOT NULL").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT path AS p FROM file_versions WHERE user_id = ?").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT path AS p FROM kluis_delen WHERE user_id = ?").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT path AS p FROM appbackup_delen WHERE user_id = ?").all(userId) as { p: string }[]),
    ...(db.prepare("SELECT c.path AS p FROM import_chunks c JOIN import_uploads u ON u.id = c.upload_id WHERE u.user_id = ?").all(userId) as { p: string }[]),
  ].map((r) => r.p);
  const counts = db.transaction(() => {
    db.prepare("DELETE FROM resource_shares WHERE owner_id = ? OR member_id = ?").run(userId, userId);
    db.prepare("DELETE FROM settings WHERE key = ?").run(`storage_limit:${userId}`);
    db.prepare("DELETE FROM settings WHERE key = ?").run(`contacten_apart:${userId}`);
    db.prepare("DELETE FROM settings WHERE key = ?").run(`verjaardagen_uit:${userId}`);
    db.prepare("DELETE FROM settings WHERE key = ?").run(`assistent_mijn:${userId}`);
    db.prepare("DELETE FROM settings WHERE key = ?").run(`cost_budget:${userId}`);
    db.prepare("DELETE FROM settings WHERE key = ?").run(`mail_templates:${userId}`);
    for (const k of ["indeling", "herinneringen", "fototijd", "inrichten", "doen_weg", "veilig_gezien", "beleid:mij", "mailgedrag", "agendagedrag", "contactgedrag", "fotogedrag", "bestandengedrag", "takengedrag", "notitiegedrag", "kluisgedrag", "kluisplek", "assistentgedrag", "assistent_weg", "sneltoetsen", "thema", "watnieuw"]) db.prepare("DELETE FROM settings WHERE key = ?").run(`${k}:${userId}`);
    db.prepare("DELETE FROM settings WHERE key = ?").run(`overzetten_af:${userId}`);
    for (const k of ["werk", "werk-prive", "werktijd", "omgeving-terug", "omgeving-niet", "aanleveren", "inkoop", "boekhouden"]) db.prepare("DELETE FROM settings WHERE key = ?").run(`${k}:${userId}`);
    for (const table of ["file_labels", "file_links", "album_links", "ontvang_links", "file_versions", "file_text", "bijlage_tekst", "opslag_vast", "opslag_archief", "opslag_terug", "archief_regels", "archief_nee", "archief_stand", "offline_houd", "files", "faces", "face_scans", "face_people", "face_users", "foto_inhoud", "eigen_achterfoto", "auth_sessions", "user_mfa", "passkeys", "telefoon_sleutels", "push_subscriptions", "app_errors", "imap_uids", "imap_folders", "app_credentials", "contacts", "mail_drafts", "mail_outbox", "mail_rules", "mail_rule_extra", "mail_labels", "mail_lijst", "mail_afzender", "boekingspaginas", "boekingen", "event_guests", "event_meetings", "import_jobs", "import_uploads", "api_operations", "_resource_reservations", "mail_prefs", "mail_away_log", "mail_snooze", "mail_invites", "user_notes", "tasks", "task_lists", "security_events", "meldingen", "melding_instellingen", "melding_apparaten", "kluis_delen", "kluis_items", "kluizen", "rollen", "groepen", "gasten", "vertrek", "adressen"])
      db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
    // Blijven bezet en uit: anders kwam de mail voortaan bij de eigenaar.
    db.prepare("UPDATE wegwerpadressen SET aan = 0, doel = '' WHERE user_id = ?").run(userId);
    wisAangemeld(userId);
    db.prepare("DELETE FROM settings WHERE key IN (?, ?)").run(`beleid:mij:${userId}`, `beleid:groep:${userId}`);
    db.prepare("DELETE FROM groep_leden WHERE user_id = ? OR groep_id = ?").run(userId, userId);
    // Extra postvakken: een vertrokken lid gaat eruit; blijft er niemand over, dan gaat het postvak naar de eigenaar.
    const boxes = db.prepare("SELECT postvak_id FROM postvak_leden WHERE user_id = ?").pluck().all(userId) as number[];
    db.prepare("DELETE FROM postvak_leden WHERE user_id = ? OR postvak_id = ?").run(userId, userId);
    for (const id of boxes) if (!db.prepare("SELECT 1 FROM postvak_leden WHERE postvak_id = ?").get(id)) db.prepare("INSERT INTO postvak_leden (postvak_id, user_id, notify, created) VALUES (?,?,1,?)").run(id, OWNER_ID, Date.now());
    db.prepare("DELETE FROM postvakken WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM mail_sent_by WHERE message_id IN (SELECT id FROM messages WHERE user_id = ?)").run(userId);
    db.prepare("DELETE FROM attachments WHERE message_id IN (SELECT id FROM messages WHERE user_id = ?)").run(userId);
    const c = {
      messages: db.prepare("DELETE FROM messages WHERE user_id = ?").run(userId).changes,
      events: db.prepare("DELETE FROM events WHERE user_id = ?").run(userId).changes,
      calendars: db.prepare("DELETE FROM calendars WHERE user_id = ?").run(userId).changes,
      photos: 0,
      albums: 0,
    };
    db.prepare("DELETE FROM album_photos WHERE album_id IN (SELECT id FROM albums WHERE user_id = ?) OR photo_id IN (SELECT id FROM photos WHERE user_id = ?)").run(userId, userId);
    c.albums = db.prepare("DELETE FROM albums WHERE user_id = ?").run(userId).changes;
    c.photos = db.prepare("DELETE FROM photos WHERE user_id = ?").run(userId).changes;
    return c;
  })();
  removeUnreferencedFiles(files);
  return counts;
}

/** Lokale bestanden weghalen die door geen enkele rij meer gebruikt worden (inhoud-adressen kunnen gedeeld zijn). */
export function removeUnreferencedFiles(rels: string[]) {
  const used = (p: string) =>
    !!db.prepare("SELECT 1 FROM messages WHERE raw_path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM attachments WHERE path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM mail_outbox WHERE raw_path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM mail_wacht WHERE raw_path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM files WHERE path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM file_versions WHERE path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM kluis_delen WHERE path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM appbackup_delen WHERE path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM import_chunks WHERE path = ? LIMIT 1").get(p) ||
    !!db.prepare("SELECT 1 FROM photos WHERE path = ? OR thumb_path = ? LIMIT 1").get(p, p);
  for (const p of new Set(rels)) {
    if (!p || path.isAbsolute(p) || p.includes("..") || used(p)) continue;
    wisHier(path.join(config.dataDir, p)); ruimBeeld(p);
  }
}

/** Eerste agenda van een gebruiker (maakt er een als hij er nog geen heeft). */
export function defaultCalendar(userId: number): number {
  const r = db.prepare("SELECT id FROM calendars WHERE user_id = ? AND id NOT IN (SELECT calendar_id FROM agenda_volgen) ORDER BY id LIMIT 1").get(userId) as { id: number } | undefined;
  if (r) return r.id;
  return Number(db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?, ?, ?)").run("Persoonlijk", "#3f6f4a", userId).lastInsertRowid);
}
