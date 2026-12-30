/**
 * Verandert de sleutel van een rij (iemands mail gaat naar een ander, twee gesprekken blijken er één), dan moet dat ook op de reserve en in een
 * teruggezette back-up zo zijn. Tot versie 1.361 miste de reserve dat zonder foutmelding (src/cluster/changelog.ts).
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-sleutel-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "sleutel.test"; process.env.MAIL_FROM = "owner@sleutel.test";
const { buildApp } = await import("../src/server.js"), { db } = await import("../src/db.js"), { setPassword, createToken } = await import("../src/auth.js");
const { applyEntries, entriesAfter, installReplication, lastSeqTerm, replicatedTables, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { storeRawMessage } = await import("../src/mail/store.js"), { syncMailbox } = await import("../src/mail/imap/mailbox.js");
const { FsStore } = await import("../src/cluster/stores.js"), { makeSnapshot, uploadSegment, restoreFromStore } = await import("../src/cluster/backup.js"), { deriveKey, parseKey, randomKeyHex } = await import("../src/cluster/crypto.js");
type DB = Database.Database;
const app = await buildApp(); setPassword("long-test-password"); const owner = createToken();
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const leidt = (d: DB) => { installReplication(d); setTerm(d, 1); setLease(d, Date.now() + 600_000); };
/** Geeft door wat de reserve nog niet heeft. */
const geefDoor = (van: DB, naar: DB) => { for (;;) { const l = lastSeqTerm(naar), e = entriesAfter(van, l.seq, 5000); if (!e.length) return; assert.ok(applyEntries(naar, l.seq, l.term, e) > 0); } };
const alles = (d: DB, t: { name: string; pk: string[] }) => d.prepare(`SELECT * FROM "${t.name}" ORDER BY ${t.pk.map((k) => `"${k}"`).join(", ")}`).all();
const anders = (a: DB, b: DB) => replicatedTables(a).filter((t) => JSON.stringify(alles(a, t)) !== JSON.stringify(alles(b, t))).map((t) => t.name);
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: { statusCode: number; body: string; json: () => any }) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };

function paar(sql: string) {
  const a = new Database(":memory:"), b = new Database(":memory:"); for (const d of [a, b]) { d.pragma("foreign_keys = ON"); d.exec(sql); } leidt(a); installReplication(b);
  return { a, b, gelijk: (wat: string) => { geefDoor(a, b); assert.deepEqual(anders(a, b), [], wat); } };
}

test("een andere sleutel komt op de reserve aan, bij elke soort sleutel", () => {
  const { a, b, gelijk } = paar(`CREATE TABLE een (k TEXT PRIMARY KEY, w TEXT); CREATE TABLE twee (x INTEGER, y TEXT, w TEXT, PRIMARY KEY (x, y)); CREATE TABLE kaal (x INTEGER, y INTEGER, PRIMARY KEY (x, y));
    CREATE TABLE nummer (id INTEGER PRIMARY KEY, w TEXT); CREATE TABLE letters (n TEXT COLLATE NOCASE PRIMARY KEY, w TEXT); CREATE TABLE uniek (x INTEGER, y INTEGER, m INTEGER, PRIMARY KEY (x, y), UNIQUE (x, m));
    CREATE TABLE ouder (id INTEGER PRIMARY KEY, w TEXT); CREATE TABLE kind (id INTEGER PRIMARY KEY, ouder INTEGER REFERENCES ouder(id) ON DELETE CASCADE);`);
  const doe = (sql: string) => { a.exec(sql); gelijk(sql); };
  doe("INSERT INTO een VALUES ('a','1'),('b','2'); INSERT INTO twee VALUES (1,'p','1'),(1,'q','2'),(2,'p','3'); INSERT INTO kaal VALUES (1,1),(1,2); INSERT INTO nummer VALUES (1,'x'),(2,'y'); INSERT INTO letters VALUES ('werk','1'); INSERT INTO uniek VALUES (1,1,10),(1,2,20)");
  doe("UPDATE een SET k = 'c' WHERE k = 'a'"); doe("UPDATE een SET k = 'd', w = 'anders' WHERE k = 'b'");
  doe("UPDATE twee SET x = 3 WHERE x = 1"); doe("UPDATE twee SET y = 'z' WHERE y = 'q'"); doe("UPDATE twee SET x = 9, y = 'n', w = 'n' WHERE x = 2");
  doe("UPDATE kaal SET x = 5"); doe("UPDATE nummer SET id = id + 100"); doe("UPDATE letters SET n = 'Werk'"); doe("UPDATE uniek SET y = y + 5");
  doe("UPDATE OR REPLACE een SET k = 'd' WHERE k = 'c'"); assert.equal(b.prepare("SELECT COUNT(*) FROM een").pluck().get(), 1);
  doe("INSERT INTO een VALUES ('e','5'); UPDATE OR IGNORE een SET k = 'd' WHERE k = 'e'"); assert.equal(b.prepare("SELECT w FROM een WHERE k = 'e'").pluck().get(), "5", "de plek was bezet: er verandert niets");
  // Van plek wisselen, en daarna gewoon verder wijzigen.
  doe("UPDATE een SET k = 'tijdelijk' WHERE k = 'd'; UPDATE een SET k = 'd' WHERE k = 'e'; UPDATE een SET k = 'e' WHERE k = 'tijdelijk'; UPDATE een SET w = w || '!'");
  // Hangt er iets onder, dan weigert de database een andere sleutel: op de reserve valt daar dus nooit iets weg.
  doe("INSERT INTO ouder VALUES (1,'o'); INSERT INTO kind VALUES (1,1)"); assert.throws(() => a.exec("UPDATE ouder SET id = 2"), /FOREIGN KEY/); doe("UPDATE ouder SET w = 'p'"); assert.equal(b.prepare("SELECT COUNT(*) FROM kind").pluck().get(), 1);
  const ops = (van: number) => entriesAfter(a, van).map((e) => e.op).join("");
  let van = lastSeqTerm(a).seq; a.exec("UPDATE een SET w = 'zelfde sleutel', k = k"); assert.equal(ops(van), "UU", "zonder andere sleutel verandert er niets aan wat er wordt doorgegeven");
  van = lastSeqTerm(a).seq; a.exec("UPDATE een SET k = 'nieuw' WHERE k = 'e'"); assert.equal(ops(van), "DI", "dit kent een server met een oudere versie ook"); a.close(); b.close();
});

test("in elke gedeelde tabel reist elke kolom van de sleutel mee", async () => {
  // Eén kopie, twee keer gebruikt: de app schrijft intussen door, dus twee kopieën kunnen verschillen.
  const f = path.join(tmp, "elke.sqlite"); await db.backup(f); fs.copyFileSync(f, `${f}2`);
  const a = new Database(f), b = new Database(`${f}2`); for (const d of [a, b]) { installReplication(d); d.pragma("foreign_keys = OFF"); d.pragma("ignore_check_constraints = ON"); } leidt(a);
  let n = 0; const mis: string[] = [];
  for (const t of replicatedTables(a)) {
    const cols = (a.prepare(`PRAGMA table_info("${t.name}")`).all() as { name: string; type: string }[]), tekst = (c: { type: string }) => !/INT|REAL|NUM/i.test(c.type);
    a.prepare(`INSERT INTO "${t.name}" (${cols.map((c) => `"${c.name}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...cols.map((c) => (tekst(c) ? "proef-a" : 987_654)));
    for (const k of t.pk) { const c = cols.find((x) => x.name === k)!; a.prepare(`UPDATE "${t.name}" SET "${k}" = ? WHERE "${k}" = ?`).run(tekst(c) ? "proef-b" : 987_655, tekst(c) ? "proef-a" : 987_654); n++; }
    geefDoor(a, b); if (JSON.stringify(alles(a, t)) !== JSON.stringify(alles(b, t))) mis.push(t.name);
  }
  assert.deepEqual(mis, []); assert.ok(n > 300); a.close(); b.close();
});

test("vertrek, samengevoegde gesprekken en een nieuw nummer bij Dropbox: de reserve en de teruggezette back-up zijn gelijk", async () => {
  const add = async (name: string) => ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number;
  const sanne = await add("Sanne"), tim = await add("Tim");
  await db.backup(path.join(tmp, "reserve.sqlite")); const reserve = new Database(path.join(tmp, "reserve.sqlite")); leidt(db); installReplication(reserve);
  const st = new FsStore({ name: "f", type: "fs", purpose: "backup", dir: path.join(tmp, "store") }), key = deriveKey(parseKey(randomKeyHex()), "db"), snap = await makeSnapshot(db, key); await st.put(snap.key, fs.createReadStream(snap.file), snap.size);
  // Kijkt welke tabellen echt een andere sleutel krijgen: precies die moet het herstel kennen.
  db.exec(`CREATE TEMP TABLE gezien (t TEXT PRIMARY KEY); ${replicatedTables(db).map((t) => `CREATE TEMP TRIGGER "gezien_${t.name}" AFTER UPDATE ON main."${t.name}" WHEN ${t.pk.map((k) => `OLD."${k}" IS NOT NEW."${k}"`).join(" OR ")} BEGIN INSERT OR IGNORE INTO gezien VALUES ('${t.name}'); END;`).join("\n")}`);

  const post = (wie: number, id: string, extra = "") => storeRawMessage(Buffer.from(`From: x@echt.test\r\nTo: y@sleutel.test\r\nSubject: ${id}\r\nMessage-ID: <${id}@x.test>\r\n${extra}Date: ${new Date().toUTCString()}\r\n\r\nHallo\r\n`), { userId: wie } as never);
  for (const x of ["een", "twee", "drie"]) await post(sanne, x); syncMailbox(sanne, "inbox");
  db.prepare("INSERT INTO mail_labels VALUES (?,'Werk',1)").run(sanne); db.prepare("INSERT INTO mail_afzender (user_id, adres, geblokkeerd) VALUES (?,'spam@x.test',1)").run(sanne); db.prepare("INSERT OR REPLACE INTO spam_model VALUES (?,1,2,3,'x')").run(sanne);
  const url = `/api/users/${sanne}/vertrek`, kan = ok(await call("GET", url)).delen.map((d: { id: string }) => d.id); ok(await call("POST", url, { naar: tim, delen: kan })); db.prepare("UPDATE vertrek SET stand = 'akkoord'").run();
  const { postvak } = ok(await call("POST", `${url}/uitvoeren`, { confirm: "sanne" }));
  // Het antwoord komt eerder binnen dan het bericht waar het op antwoordt.
  await post(postvak, "antwoord", "In-Reply-To: <vraag@x.test>\r\n"); db.prepare("INSERT INTO gesprek_team (postvak_id, thread_key, wie, updated) SELECT user_id, thread_key, ?, 1 FROM messages WHERE subject = 'antwoord'").run(tim);
  await post(postvak, "vraag", "In-Reply-To: <begin@x.test>\r\n"); assert.equal(db.prepare("SELECT t.wie FROM gesprek_team t JOIN messages m ON m.user_id = t.postvak_id AND m.thread_key = t.thread_key WHERE m.subject = 'vraag'").pluck().get(), tim);
  db.prepare("INSERT INTO gdrive_ding (koppeling_id, drive_id, user_id, naam, soort, is_map, versie, pas) VALUES ('k','oud',?,'Map','map',1,'1',1)").run(tim); db.prepare("UPDATE OR IGNORE gdrive_ding SET drive_id = 'nieuw' WHERE koppeling_id = 'k' AND drive_id = 'oud'").run();

  geefDoor(db, reserve); assert.deepEqual(anders(db, reserve), []); assert.equal(reserve.prepare("SELECT COUNT(*) FROM imap_uids WHERE user_id = ?").pluck().get(postvak), 3);
  // De app draait door: neem precies wat de reserve heeft.
  const tot = lastSeqTerm(reserve).seq; await uploadSegment([st], key, entriesAfter(db, snap.seq, 100_000).filter((e) => e.seq <= tot)); const terug = path.join(tmp, "terug.sqlite"); await restoreFromStore(st, key, terug);
  const back = new Database(terug); assert.deepEqual(anders(reserve, back), []); back.close(); reserve.close();
  assert.deepEqual(db.prepare("SELECT t FROM gezien ORDER BY t").pluck().all(), ["gdrive_ding", "gesprek_team", "imap_folders", "imap_uids", "mail_afzender", "mail_labels", "spam_model"]);
});
