/** Terughalen uit de kopie op je NAS of eigen machine (src/zekerheid/terughalen.ts, kopiemap.ts): naar een eerder moment, en als een deel overschreven, gewist of nagemaakt is. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "terughalen-moment-")), root = path.resolve(import.meta.dirname, "..");
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "moment.test", MAIL_FROM: "rene@moment.test" });
const { buildApp } = await import("../src/server.js"), { db } = await import("../src/db.js"), { keysFor } = await import("../src/cluster/config.js");
const { entriesAfter, installReplication, lastSeq, setLease, setTerm } = await import("../src/cluster/changelog.js"), { makeSnapshot, uploadSegment } = await import("../src/cluster/backup.js");
const { encryptBuffer } = await import("../src/cluster/crypto.js"), { FsStore } = await import("../src/cluster/stores.js"), { storeRawMessage } = await import("../src/mail/store.js");
const { terughalen, voorWanneer } = await import("../src/zekerheid/terughalen.js");

const DAG = 864e5, UUR = 36e5, MASTER = crypto.randomBytes(32).toString("hex"), keys = keysFor({ masterKey: MASTER }), DAGEN = 8;
/** De dag waarop back-up `d` gemaakt is (1 is de oudste); alles van die dag is een uur ouder. */
const EERSTE = Math.floor(Date.now() / DAG) * DAG - (DAGEN + 1) * DAG, toen = (d: number) => EERSTE + d * DAG, bron = path.join(tmp, "bron");
let app: Awaited<ReturnType<typeof buildApp>>, blob = "", n = 0;
const ouder = (f: string, at: number) => fs.utimesSync(f, at / 1000, at / 1000), rommel = () => crypto.randomBytes(500);
const dbBestanden = (map: string, wat: string) => fs.readdirSync(path.join(map, "db", wat)).sort().map((x) => `db/${wat}/${x}`);

before(async () => {
  app = await buildApp(); db.exec("CREATE TABLE dagboek(id INTEGER PRIMARY KEY)"); installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 3600_000);
  await storeRawMessage(Buffer.from("From: a@b.nl\r\nTo: rene@moment.test\r\nSubject: Bewaar mij\r\nMessage-ID: <1@b.nl>\r\n\r\nHallo"), { mailbox: "inbox" });
  const store = new FsStore({ name: "bron", type: "fs", purpose: "backup", dir: bron }); let tot = 0;
  for (let d = 1; d <= DAGEN; d++) {
    db.prepare("INSERT INTO dagboek VALUES (?)").run(d); const e = entriesAfter(db, tot).map((x) => ({ ...x, ts: toen(d) - UUR })); await uploadSegment([store], keys.db!, e); tot = lastSeq(db);
    const s = await makeSnapshot(db, keys.db!, tmp); await store.put(s.key.replace(/\d+\.snap$/, `${toen(d)}.snap`), fs.readFileSync(s.file)); s.cleanup();
    for (const wat of ["segments", "snapshots"]) ouder(path.join(bron, dbBestanden(bron, wat).at(-1)!), toen(d));
  }
  const rel = db.prepare("SELECT raw_path FROM messages").pluck().get() as string; blob = `blobs/${rel}`;
  await store.put(blob, await encryptBuffer(keys.blobs!, fs.readFileSync(path.join(process.env.DATA_DIR!, rel))));
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Een verse map met de kopie; `eigen`: van een eigen machine, die ook bewaart wat overschreven werd. */
function kopie(eigen = false) { const map = path.join(tmp, `kopie-${++n}`); fs.cpSync(bron, map, { recursive: true, preserveTimestamps: true }); if (eigen) fs.writeFileSync(path.join(map, ".instelling.json"), "{}"); return map; }
/** Zoals de eigen machine het doet: de eerste inhoud van die dag gaat opzij, daarna staat er iets anders of niets. */
function over(map: string, key: string, inhoud: Buffer | null, dag = Date.now()) {
  const f = path.join(map, key), oud = path.join(map, ".oud", new Date(dag).toISOString().slice(0, 10), key); fs.mkdirSync(path.dirname(oud), { recursive: true });
  if (!fs.existsSync(oud)) fs.renameSync(f, oud); if (inhoud) { fs.writeFileSync(f, inhoud); ouder(f, dag); }
}
/** Haalt terug en zegt tot welke dag het dagboek loopt. */
async function terug(map: string, o: { voor?: number; ookLater?: boolean } = {}) {
  const naar = path.join(tmp, `naar-${++n}`), r = await terughalen(map, naar, MASTER, o), d = new Database(path.join(naar, "eigen-cloud.sqlite"), { readonly: true });
  try { return { dag: d.prepare("SELECT MAX(id) FROM dagboek").pluck().get(), mail: r.bestanden.checked, mis: r.bestanden.missing + r.bestanden.damaged, letOp: r.letOp.join("\n"), naar }; } finally { d.close(); }
}

test("een dag kiezen, zoals iemand hem typt", () => {
  const winter = Date.UTC(2026, 11, 19, 23); assert.equal(voorWanneer(""), undefined); assert.equal(voorWanneer("  "), undefined);
  for (const x of ["20-12-2026", "2026-12-20", "20/12/2026", " 20.12.2026 "]) assert.equal(voorWanneer(x), winter, x);
  assert.equal(voorWanneer("20-12-2026 14:30"), winter + 14.5 * UUR); assert.equal(voorWanneer("2026-12-20T14.30"), winter + 14.5 * UUR); assert.equal(voorWanneer("1-7-2026"), Date.UTC(2026, 5, 30, 22), "in de zomer schuift de klok");
  for (const x of ["gisteren", "31-2-2026", "20-13-2026", "20-12-2026 25:00", "20-12-26"]) assert.throws(() => voorWanneer(x), /Dit is geen dag/, x);
});

test("zonder keuze het nieuwste, met een dag zoals het vlak daarvoor was", async () => {
  const map = kopie(); assert.deepEqual(await terug(map).then((r) => [r.dag, r.mail, r.mis, r.letOp]), [DAGEN, 1, 0, ""]);
  assert.deepEqual(await terug(map, { voor: toen(5) + UUR }).then((r) => [r.dag, r.letOp]), [5, ""]);
  assert.equal((await terug(map, { voor: toen(5) - UUR / 2 })).dag, 5, "ook de wijzigingen na de laatste volledige back-up"); assert.equal((await terug(map, { voor: toen(5) - UUR })).dag, 4, "op het moment zelf hoort er niet bij");
  await assert.rejects(terug(map, { voor: toen(0) }), /De oudste is van /); await assert.rejects(terughalen(map, path.join(tmp, "x"), "a".repeat(64)), /Klopt de herstelsleutel/); assert.ok(!fs.existsSync(path.join(tmp, "x")));
});

test("een eigen machine: wat overschreven of weggegooid is, komt uit wat hij opzij zette", async () => {
  const map = kopie(true);
  for (const k of [...dbBestanden(map, "snapshots"), ...dbBestanden(map, "segments")]) { over(map, k, rommel()); over(map, k, rommel(), Date.now() - DAG); }
  // Een goed versleuteld bestand met andere inhoud telt ook niet: de naam zegt wat erin hoort.
  over(map, blob, await encryptBuffer(keys.blobs!, Buffer.from("iets anders")));
  assert.deepEqual(await terug(map).then((r) => [r.dag, r.mail, r.mis, r.letOp]), [DAGEN, 1, 0, ""]); assert.equal((await terug(map, { voor: toen(3) + UUR })).dag, 3);
  const weg = kopie(true); over(weg, blob, null); assert.deepEqual(await terug(weg).then((r) => [r.mail, r.mis]), [1, 0]);
  const zonder = kopie(); fs.writeFileSync(path.join(zonder, blob), rommel()); assert.deepEqual(await terug(zonder).then((r) => [r.mail, r.mis]), [0, 1], "zonder vorige inhoud is het eerlijk stuk");
});

test("één onleesbaar deel houdt de rest niet tegen", async () => {
  const map = kopie(), laatste = dbBestanden(map, "snapshots").slice(-2), delen = dbBestanden(map, "segments").slice(-2);
  for (const k of [...laatste, delen[0]]) fs.writeFileSync(path.join(map, k), rommel());
  const r = await terug(map); assert.equal(r.dag, DAGEN - 2); assert.match(r.letOp, /niet te openen. Dit is het nieuwste dat wel klopt/);
});

test("een back-up die pas later binnenkwam telt niet voor een eerdere dag, tenzij er niets anders is", async () => {
  const nagemaakt = (map: string) => { const l = dbBestanden(map, "snapshots"), nep = `db/snapshots/${l.at(-1)!.split("/")[2].replace(/\d+\.snap$/, `${toen(4) + UUR}.snap`)}`; fs.copyFileSync(path.join(map, l.at(-1)!), path.join(map, nep)); };
  for (const eigen of [true, false]) {
    const map = kopie(eigen), voor = toen(5) - 2 * UUR; nagemaakt(map);
    const r = await terug(map, { voor }); assert.equal(r.dag, 4); assert.match(r.letOp, /kwam hier pas na die dag aan/); assert.equal((await terug(map, { voor, ookLater: true })).dag, DAGEN);
  }
  // Een map die later in zijn geheel is overgezet: dan is niet meer te zien wanneer iets binnenkwam.
  const over_ = kopie(); for (const k of [...dbBestanden(over_, "snapshots"), ...dbBestanden(over_, "segments")]) ouder(path.join(over_, k), Date.now());
  const r = await terug(over_, { voor: toen(5) + UUR }); assert.equal(r.dag, 5); assert.match(r.letOp, /Kijk goed of alles klopt/);
});

test("het echte programma vraagt van welke dag, en vraagt het nog eens als het geen dag is", async () => {
  const map = kopie(), naar = path.join(tmp, "echt"), d = new Date(toen(6) + UUR), dag = `${d.getUTCDate()}-${d.getUTCMonth() + 1}-${d.getUTCFullYear()} 12:00`;
  const kind = spawn(process.execPath, ["--import", "./scripts/ts.mjs", "src/zekerheid/terughalen.ts", map, naar], { cwd: root, env: { ...process.env, HERSTELSLEUTEL: "", ALLEEN_TERUGHALEN: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  let uit = ""; const klaar = new Promise((k) => kind.on("exit", k)), beurten: [RegExp, string][] = [[/Herstelsleutel: $/, MASTER], [/voor het nieuwste\): $/, "ooit"], [/geen dag[\s\S]*voor het nieuwste\): $/, dag]];
  kind.stdout.on("data", (x) => { uit += x; if (beurten.length && beurten[0][0].test(uit)) kind.stdin.write(`${beurten.shift()![1]}\n`); }); kind.stderr.on("data", (x) => { uit += x; });
  assert.equal(await klaar, 0, uit); assert.match(uit, /volledige back-ups van [\s\S]*Teruggehaald tot en met /);
  const x = new Database(path.join(naar, "eigen-cloud.sqlite"), { readonly: true }); try { assert.equal(x.prepare("SELECT MAX(id) FROM dagboek").pluck().get(), 6); } finally { x.close(); }
});
