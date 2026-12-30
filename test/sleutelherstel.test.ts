/**
 * Servers die al verschilden omdat een andere sleutel niet doorkwam (src/cluster/sleutelherstel.ts). Beide servers draaien eerst met de triggers
 * van versie 1.361, en de leiding wisselt: zowel de server die het goed heeft als de andere kan nu leiden.
 */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-herstel-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "herstel.test"; process.env.MAIL_FROM = "owner@herstel.test";
const { db: leeg } = await import("../src/db.js"), { migrateFeatures } = await import("../src/migrations.js");
const { applyEntries, entriesAfter, ensureSequence, installReplication, lastSeq, lastSeqTerm, replicatedTables, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { FUNCTIE, KLAAR, TABELLEN, gelijkRonde, maakGelijk, maat, sleutelsHier } = await import("../src/cluster/sleutelherstel.js"), { FEATURES } = await import("../src/cluster/updates.js");
type DB = Database.Database; type Vraag = Parameters<typeof sleutelsHier>[1];
migrateFeatures(leeg);
/** Alleen de tabellen waar het hier om gaat, met hun echte opzet: 365 tabellen klaarzetten kost elke keer seconden. */
await leeg.backup(path.join(tmp, "mal.sqlite"));
const mal = (() => {
  const d = new Database(path.join(tmp, "mal.sqlite")), blijft = [...Object.keys(TABELLEN), "users", "messages", "koppelingen", "gdrive_bron", "settings"]; d.pragma("foreign_keys = OFF"); d.pragma("journal_mode = DELETE");
  d.transaction(() => { for (const t of replicatedTables(d)) if (!blijft.includes(t.name)) d.exec(`DROP TABLE "${t.name}"`); })(); const uit = d.serialize(); d.close(); return uit;
})();
after(() => { leeg.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** De triggers zoals ze waren: bij een wijziging alleen de nieuwe rij. */
function oudeVersie(d: DB) {
  for (const t of replicatedTables(d)) {
    const nu = d.prepare("SELECT sql FROM sqlite_master WHERE name = ?").pluck().get(`_rc_${t.name}_U`) as string;
    const oud = nu.replace(/INSERT INTO _changelog [^;]*, 'D', [^;]*;/, "").replace(/iif\(OLD\..*?, 'I', 'U'\)/s, "'U'");
    assert.ok(!oud.includes("OLD."), oud);
    d.exec(`DROP TRIGGER "_rc_${t.name}_U"; ${oud}`);
  }
}
let servers: DB[] = [], term = 0;
const leidt = (d: DB) => { for (const s of servers) setLease(s, 0); setTerm(d, ++term); ensureSequence(d, lastSeq(d)); setLease(d, Date.now() + 600_000); };
const geefDoor = (van: DB) => { for (const naar of servers) if (naar !== van) for (;;) { const l = lastSeqTerm(naar), e = entriesAfter(van, l.seq, 5000); if (!e.length) break; applyEntries(naar, l.seq, l.term, e); } };
const nieuweVersie = () => servers.forEach(installReplication);
const rijen = (d: DB, t: string) => (d.prepare(`SELECT * FROM ${t}`).all() as object[]).map((r) => JSON.stringify(r)).sort();
const verschil = () => Object.keys(TABELLEN).filter((t) => servers.some((s) => JSON.stringify(rijen(s, t)) !== JSON.stringify(rijen(servers[0], t))));
const VAN = 2, VAK = 3, TIM = 4;
function begin(n = 2) {
  servers.forEach((s) => s.close()); servers = []; term = 0;
  for (let i = 0; i < n; i++) { const d = new Database(mal); d.pragma("foreign_keys = ON"); servers.push(d); }
  nieuweVersie(); servers.forEach(oudeVersie); leidt(servers[0]); const a = servers[0];
  for (const id of [VAN, VAK, TIM]) a.prepare("INSERT INTO users (id, name, localpart, status, created, updated) VALUES (?,?,?,'active',1,1)").run(id, `m${id}`, `m${id}`);
  a.prepare("INSERT INTO koppelingen (id, user_id, dienst, naam, velden, gemaakt) VALUES ('k',4,'dropbox','Dropbox','',1)").run(); a.prepare("INSERT INTO gdrive_bron (koppeling_id, user_id, mapnaam, fase, token, pas, gemaakt) VALUES ('k',4,'Dropbox','bij','t',5,1)").run();
  for (let i = 1; i <= 7; i++) { bericht(a, i, VAN); a.prepare("INSERT INTO imap_uids VALUES (?,'inbox',?,?,0,?)").run(VAN, i, i, i === 7 ? 1 : 0); }
  a.prepare("INSERT INTO imap_folders VALUES (?,'inbox',77,8)").run(VAN); a.prepare("INSERT INTO mail_labels VALUES (?,'Werk',1),(?,'Thuis',1)").run(VAN, VAN); a.prepare("INSERT INTO mail_afzender (user_id, adres, geblokkeerd) VALUES (?,'x@y.test',5)").run(VAN); a.prepare("INSERT INTO spam_model VALUES (?,1,2,3,'model')").run(VAN);
  bericht(a, 20, TIM, "oud"); a.prepare("INSERT INTO gesprek_team VALUES (?,'oud',2,NULL,111)").run(TIM); ding(a, "oud", 50); ding(a, "blijft", 51); geefDoor(a);
}
const bericht = (d: DB, id: number, wie: number, gesprek = `g${id}`) => d.prepare("INSERT INTO messages (id, user_id, message_id, thread_key, folder, subject, date) VALUES (?,?,?,?,'inbox','x',?)").run(id, wie, `<${id}@x>`, gesprek, id);
const ding = (d: DB, nr: string, file: number | null) => d.prepare("INSERT INTO gdrive_ding (koppeling_id, drive_id, user_id, naam, soort, is_map, versie, pas, file_id) VALUES ('k',?,4,'n','map',1,'1',5,?)").run(nr, file);
/** Iemand vertrekt, twee gesprekken worden er één, en een map krijgt een nieuw nummer: alleen de leider heeft het goed. */
function sleutelsAnders(d: DB) {
  d.transaction(() => { for (const t of ["messages", "mail_labels", "mail_afzender", "spam_model", "imap_uids", "imap_folders"]) d.prepare(`UPDATE ${t} SET user_id = ? WHERE user_id = ?`).run(VAK, VAN); d.prepare("UPDATE users SET status = 'removed' WHERE id = ?").run(VAN); })();
  d.exec("UPDATE messages SET thread_key = 'nieuw' WHERE id = 20; UPDATE gesprek_team SET thread_key = 'nieuw'; UPDATE gdrive_ding SET drive_id = 'nieuw' WHERE drive_id = 'oud'"); geefDoor(d);
}
const stuurNaar = (d: DB, v: Vraag) => JSON.parse(JSON.stringify(sleutelsHier({ db: d } as never, JSON.parse(JSON.stringify(v)))));
/** Zoals de ronde van de leider: tot er niets meer verschilt. */
async function herstel(leider: DB, tussendoor?: (v: Vraag) => void) {
  const anderen = servers.filter((s) => s !== leider).map((s) => ({ id: String(servers.indexOf(s)), cluster_url: "" }));
  for (let keer = 1; keer < 9; keer++) {
    const t = await maakGelijk(leider, anderen, async (n, v) => { tussendoor?.(v); if (!("sleutels" in v)) geefDoor(leider); const a = stuurNaar(servers[Number(n.id)], v); if ("wacht" in a) geefDoor(leider); return a; }, () => {});
    geefDoor(leider); assert.ok(t); if (!t.hersteld && !t.later) return { keer, ...t };
  }
  throw new Error("komt niet tot rust");
}
beforeEach(() => { Object.assign(maat, { blad: 3, stuk: 2, wacht: 2000 }); });

for (const [wie, leider] of [["de server die het goed heeft leidt", 0], ["de andere server leidt", 1]] as const) for (const n of [2, 3]) test(`${wie}, met ${n} servers: daarna is alles overal gelijk en goed`, async () => {
  begin(n); sleutelsAnders(servers[0]); assert.deepEqual(verschil(), Object.keys(TABELLEN)); const goed = Object.fromEntries(Object.keys(TABELLEN).map((t) => [t, rijen(servers[0], t)]));
  nieuweVersie(); leidt(servers[leider]); assert.equal((await herstel(servers[leider])).anders, 0); assert.deepEqual(verschil(), []);
  for (const t of Object.keys(TABELLEN)) if (t !== "gdrive_ding") assert.deepEqual(rijen(servers[leider], t), goed[t], t);
  // Welk nummer van de map nog bestaat zegt de dienst zelf: allebei blijven staan en de lijst wordt opnieuw gelezen.
  assert.deepEqual(servers[1].prepare("SELECT drive_id FROM gdrive_ding ORDER BY 1").pluck().all(), ["blijft", "nieuw", "oud"]); const b = servers[1].prepare("SELECT fase, token, pas FROM gdrive_bron").get() as { fase: string; token: null; pas: number }; assert.deepEqual([b.fase, b.token], ["lijst", null]); assert.ok(b.pas > 5);
  const seq = lastSeq(servers[leider]); await herstel(servers[leider]); assert.equal(lastSeq(servers[leider]), seq, "nog een keer kijken schrijft niets");
});

test("wat er op de andere server intussen bij kwam of veranderde, blijft", async () => {
  begin(); sleutelsAnders(servers[0]); const [goed, nu] = servers; leidt(nu);
  // Op de server die de overdracht miste: een mailprogramma opent het postvak en alles krijgt een nieuw nummer, op één bericht na dat later komt.
  nu.exec(`INSERT INTO imap_folders VALUES (${VAK},'inbox',99,1)`); for (let i = 1; i <= 6; i++) nu.prepare("INSERT INTO imap_uids VALUES (?,'inbox',?,?,0,0)").run(VAK, i, 7 - i); nu.exec("UPDATE imap_folders SET uidnext = 9");
  nu.exec(`INSERT INTO mail_labels VALUES (${VAK},'Later',9); INSERT INTO mail_labels VALUES (${VAK},'Werk',9); INSERT INTO spam_model VALUES (${VAK},9,9,9,'nieuwer'); INSERT INTO gesprek_team VALUES (${TIM},'nieuw',4,NULL,999)`);
  assert.throws(() => goed.transaction(() => { goed.exec("UPDATE _repl_meta SET applying = 1"); goed.exec(`INSERT INTO imap_uids VALUES (${VAK},'inbox',1,6,0,0) ON CONFLICT (user_id, folder, uid) DO UPDATE SET message_id = 6`); })(), /UNIQUE/, "hier kwam een reserve nooit meer voorbij");
  nieuweVersie(); setLease(nu, Date.now() + 600_000); geefDoor(nu); assert.equal(lastSeq(goed), lastSeq(nu), "nu loopt hij gewoon weer bij");
  await herstel(nu); assert.deepEqual(verschil(), []);
  assert.deepEqual(nu.prepare("SELECT name, created FROM mail_labels WHERE user_id = ? ORDER BY name").raw().all(VAK), [["Later", 9], ["Thuis", 1], ["Werk", 9]]); assert.equal(nu.prepare("SELECT inhoud FROM spam_model WHERE user_id = ?").pluck().get(VAK), "nieuwer"); assert.equal(nu.prepare("SELECT wie FROM gesprek_team WHERE thread_key = 'nieuw'").pluck().get(), 4);
  // Zes nummers die een mailprogramma nu kent veranderen niet. Het zevende bericht krijgt het volgende (nooit een lager, dat ziet het niet) en blijft beantwoord.
  assert.deepEqual(nu.prepare("SELECT message_id, uid, answered FROM imap_uids WHERE user_id = ? ORDER BY message_id").raw().all(VAK), [[1, 6, 0], [2, 5, 0], [3, 4, 0], [4, 3, 0], [5, 2, 0], [6, 1, 0], [7, 9, 1]]);
  assert.deepEqual(nu.prepare("SELECT uidvalidity, uidnext FROM imap_folders WHERE user_id = ?").raw().get(VAK), [99, 10]); assert.equal(nu.prepare("SELECT COUNT(*) FROM imap_uids WHERE user_id = ?").pluck().get(VAN), 0);
});

test("verandert een rij tijdens het vergelijken, dan telt de nieuwste", async () => {
  begin(); sleutelsAnders(servers[0]); nieuweVersie(); const nu = servers[1]; leidt(nu); let n = 0;
  const { keer } = await herstel(nu, (v) => {
    if (!("sleutels" in v) || v.tabel !== "mail_labels" || n++) return;
    nu.prepare("INSERT INTO mail_labels VALUES (?,'Werk',42)").run(VAK); nu.prepare("INSERT INTO mail_labels VALUES (?,'Thuis',42)").run(VAK); nu.prepare("DELETE FROM mail_labels WHERE user_id = ? AND name = 'Thuis'").run(VAK);
  });
  assert.ok(keer > 1); assert.deepEqual(verschil(), []); assert.deepEqual(nu.prepare("SELECT name, created FROM mail_labels WHERE user_id = ?").raw().all(VAK), [["Werk", 42]], "wat net is weggehaald komt niet terug");
});

test("een andere inhoud laten we staan, en een oud gesprek zonder bewijs ook", async () => {
  begin(); const [a, b] = servers; b.exec("UPDATE _repl_meta SET applying = 1; UPDATE mail_labels SET created = 5 WHERE name = 'Werk'; INSERT INTO gesprek_team VALUES (4,'leeg',2,NULL,5); UPDATE _repl_meta SET applying = 0"); nieuweVersie(); leidt(a);
  assert.equal((await herstel(a)).anders, 1); assert.deepEqual(verschil(), ["mail_labels"]); assert.equal(b.prepare("SELECT created FROM mail_labels WHERE name = 'Werk'").pluck().get(), 5); assert.equal(a.prepare("SELECT COUNT(*) FROM gesprek_team").pluck().get(), 2);
});

test("willekeurig door elkaar, met wisselende leiding: gelijk, en er is niets verdwenen", async () => {
  let zaad = 7; const kies = (n: number) => (zaad = (zaad * 1103515245 + 12345) % 2 ** 31) % n;
  for (let keer = 0; keer < 12; keer++) {
    begin(2 + (keer % 2)); let l = servers[0];
    for (let i = 0; i < 60; i++) {
      const naam = `L${kies(12)}`, wie = [VAK, TIM][kies(2)];
      if (kies(8) === 0) { geefDoor(l); l = servers[kies(servers.length)]; leidt(l); }
      else if (kies(3)) l.prepare("INSERT INTO mail_labels VALUES (?,?,?) ON CONFLICT DO UPDATE SET created = excluded.created").run(wie, naam, i);
      else if (kies(2)) l.prepare("UPDATE OR IGNORE mail_labels SET user_id = ? WHERE user_id = ? AND name = ?").run(VAK + TIM - wie, wie, naam);
      else l.prepare("DELETE FROM mail_labels WHERE user_id = ? AND name = ?").run(wie, naam);
    }
    geefDoor(l); const had = new Set(servers.flatMap((s) => s.prepare("SELECT user_id || name FROM mail_labels").pluck().all())); nieuweVersie(); l = servers[kies(servers.length)]; leidt(l);
    assert.equal((await herstel(l)).anders, 0); assert.deepEqual(verschil(), []); assert.deepEqual(new Set(l.prepare("SELECT user_id || name FROM mail_labels").pluck().all()), had);
  }
});

test("de ronde wacht tot elke server het kent, slaat een vreemde vraag af, en kijkt een nieuwe server ook na", async () => {
  begin(); const [a, b] = servers; assert.ok(FEATURES.includes(FUNCTIE)); assert.deepEqual(sleutelsHier({ db: b } as never, { tabel: "users", kol: ["id"], sleutels: [[1]], vanaf: 0 }), { anders: true }); assert.deepEqual(sleutelsHier({ db: b } as never, { tabel: "mail_labels", kol: ["name"], sleutels: [], vanaf: 0 }), { anders: true });
  assert.equal(await maakGelijk(a, [{ id: "1", cluster_url: "" }], async () => ({ anders: true }), () => {}), false); await assert.rejects(maakGelijk(a, [{ id: "1", cluster_url: "" }], async () => { throw new Error("Onbekend bericht"); }, () => {}), /Onbekend/);
  let gevraagd = 0; const nodes = [{ id: "a", status: "ready", cluster_url: "x" }, { id: "b", status: "ready", cluster_url: "x" }], peers = new Map([["b", { lastContact: 0 }]]), kan: Record<string, unknown> = { b: { features: [] } };
  const svc = { db: a, self: { id: "a" }, keys: { get cluster() { gevraagd++; throw new Error("vraagt het"); } }, raft: { isLeader: () => true, peers }, nodes: () => nodes, getSetting: (k: string) => (k === "node_info" ? JSON.stringify(kan) : a.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(k)) } as never;
  await gelijkRonde(svc); assert.equal(gevraagd, 0, "b draait nog een oudere versie"); kan.b = { features: [FUNCTIE] }; nodes[1].status = "syncing"; await gelijkRonde(svc); assert.equal(gevraagd, 0, "b haalt de gegevens nog op");
  nodes[1].status = "ready"; await gelijkRonde(svc); assert.equal(gevraagd, 0, "b antwoordt even niet"); peers.set("b", { lastContact: Date.now() }); await assert.rejects(gelijkRonde(svc), /vraagt het/); a.prepare("INSERT INTO settings (key, value) VALUES (?, '[\"a\",\"b\"]')").run(KLAAR); await gelijkRonde(svc); assert.equal(gevraagd, 1); nodes[1].id = "c"; kan.c = kan.b; peers.set("c", { lastContact: Date.now() }); await assert.rejects(gelijkRonde(svc), /vraagt het/);
});
