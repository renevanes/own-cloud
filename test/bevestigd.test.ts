/**
 * Wat de cloud als opgeslagen heeft gemeld, blijft bij een leiderwissel bestaan. Ook als het op dat moment alleen in de opslag stond.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { uploadSegment, makeSnapshot } from "../src/cluster/backup.js";
import { applyEntries, ensureSequence, entriesAfter, installReplication, lastSeqTerm, setLease, setTerm } from "../src/cluster/changelog.js";
import { deriveKey, parseKey, randomKeyHex } from "../src/cluster/crypto.js";
import { haalIn, watMist } from "../src/cluster/inhalen.js";
import { RaftNode, type DataLog } from "../src/cluster/raft.js";
import { FsStore, S3Store } from "../src/cluster/stores.js";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const root = path.resolve(import.meta.dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bevestigd-"));
const key = deriveKey(parseKey(randomKeyHex()), "db");
let teller = 0;
function maakDb() {
  const db = new Database(path.join(tmp, `${++teller}.sqlite`));
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT)");
  installReplication(db);
  return db;
}
const opslag = () => new FsStore({ name: `opslag-${++teller}`, type: "fs", purpose: "replica", dir: path.join(tmp, `opslag-${teller}`) });
const schrijf = (db: Database.Database, term: number, ...titels: string[]) => {
  setTerm(db, term); ensureSequence(db, lastSeqTerm(db).seq); setLease(db, Date.now() + 60_000);
  for (const t of titels) db.prepare("INSERT INTO notes (title) VALUES (?)").run(t);
};
const kopieer = (van: Database.Database, naar: Database.Database) => { const l = lastSeqTerm(naar); applyEntries(naar, l.seq, l.term, entriesAfter(van, l.seq)); };
const titels = (db: Database.Database) => db.prepare("SELECT title FROM notes ORDER BY id").pluck().all();
const altijd = { maxMs: 3000, mag: () => true };

test("inhalen: een nieuwe leider neemt over wat alleen nog in de opslag stond, en niets van een afgezette leider", async () => {
  const oud = maakDb(), nieuw = maakDb(), a = opslag(), b = opslag();
  schrijf(oud, 1, "een", "twee"); kopieer(oud, nieuw);
  assert.deepEqual(await haalIn(nieuw, [a, b], key, altijd), { aantal: 0, gemist: [] }, "lege opslag: niets te doen");
  schrijf(oud, 1, "drie", "vier");
  await uploadSegment([a], key, entriesAfter(oud, 0, 3));
  await uploadSegment([b], key, entriesAfter(oud, 0));
  assert.deepEqual(await haalIn(nieuw, [a, b], key, altijd), { aantal: 2, gemist: [] });
  assert.deepEqual(titels(nieuw), ["een", "twee", "drie", "vier"]);
  assert.deepEqual(lastSeqTerm(nieuw), { seq: 4, term: 1 }, "met dezelfde nummers, dus de oude leider sluit zo weer aan");

  // De nieuwe leider schrijft door; de oude zette nog iets in de opslag wat nooit bevestigd is.
  schrijf(nieuw, 2, "vijf"); schrijf(oud, 1, "verweesd", "verweesd 2");
  await uploadSegment([a], key, entriesAfter(oud, 4));
  assert.equal((await watMist(a, key, lastSeqTerm(nieuw))).soort, "niets");
});

test("inhalen: een teruggekeerde oude leider ziet dat de opslag verder is en herstelt zich", async () => {
  const oud = maakDb(), nieuw = maakDb(), s = opslag();
  schrijf(oud, 1, "een"); kopieer(oud, nieuw);
  schrijf(oud, 1, "verweesd"); schrijf(nieuw, 2, "bevestigd");
  await uploadSegment([s], key, entriesAfter(nieuw, 1));
  const r = await haalIn(oud, [s], key, altijd);
  assert.match(r.herstel?.reden ?? "", /nieuwere wijziging 2/);
  assert.deepEqual(titels(oud), ["een", "verweesd"], "zelf verandert hij niets");

  // Ook als er alleen een volledige back-up is.
  const t = opslag(), snap = await makeSnapshot(nieuw, key, tmp);
  await t.put(snap.key, snap.open(), snap.size); snap.cleanup();
  assert.match((await haalIn(oud, [t], key, altijd)).herstel?.reden ?? "", /nieuwere back-up/);
});

test("inhalen: een opslag die geen antwoord geeft houdt de cloud niet blijvend op", async () => {
  const oud = maakDb(), nieuw = maakDb(), s = opslag(), stuk = opslag();
  schrijf(oud, 1, "een"); kopieer(oud, nieuw); schrijf(oud, 1, "twee");
  await uploadSegment([s], key, entriesAfter(oud, 0));
  stuk.list = async () => { throw new Error("storing"); };
  const r = await haalIn(nieuw, [stuk, s], key, { ...altijd, maxMs: 700 });
  assert.deepEqual(r, { aantal: 1, gemist: [stuk.name] }, "wat de andere opslag heeft komt wel mee");
  let keer = 0; const hapert = opslag(), echt = hapert.list.bind(hapert);
  hapert.list = async (p, na) => { if (!keer++) throw new Error("even weg"); return echt(p, na); };
  assert.deepEqual((await haalIn(nieuw, [hapert], key, altijd)).gemist, [], "een korte hapering wordt opnieuw geprobeerd");
});

test("opslag: een lijst vanaf een bepaalde plek geeft bij S3 en op de schijf hetzelfde", async (t) => {
  const s3 = fakeS3(), poort = await s3.listening;
  t.after(() => s3.close());
  await fetch(`http://127.0.0.1:${poort}/emmer`, { method: "PUT" });
  const s = new S3Store({ name: "s3", type: "s3", purpose: "replica", endpoint: `http://127.0.0.1:${poort}`, bucket: "emmer", region: "x", accessKeyId: "a", secretAccessKey: "b", prefix: "mijn" }), f = opslag();
  for (const o of [s, f]) {
    for (const n of ["01", "02", "03"]) await o.put(`db/segments/${n}-x`, Buffer.from(n));
    assert.deepEqual((await o.list("db/segments/", "db/segments/02")).map((x) => x.key), ["db/segments/02-x", "db/segments/03-x"], o.name);
  }
});

test("een nieuwe leider schrijft pas als hij alles heeft", async () => {
  let klaar!: (ok: boolean) => void, lease = -1;
  const log = { last: () => ({ seq: 1, term: 0 }), setTerm() {}, ensureSequence() {}, setLease: (u: number) => { lease = u; } } as unknown as DataLog;
  const n = new RaftNode({ id: "a", kind: "data", clusterUrl: "http://127.0.0.1:1", voter: true }, key, path.join(tmp, "stand.json"), log, { voorSchrijven: () => new Promise((r) => { klaar = r; }) });
  n.start({ seeds: [], bootstrapLeader: true });
  try {
    await new Promise((r) => setTimeout(r, 700)); // een hartslag later is hij nog steeds op slot
    assert.deepEqual([n.role, n.isLeader(), lease], ["leader", false, 0]);
    klaar(true); await new Promise((r) => setImmediate(r));
    assert.ok(n.isLeader() && lease > Date.now());
  } finally { n.stop(); }
});

test("bevestigd met alleen de opslag als tweede plek, daarna valt de leider weg: niets kwijt", { skip: process.env.SKIP_CLUSTER === "1", timeout: 240_000 }, async (t) => {
  const PW = "slakkenhuis-geheim", h = await startFirstNode(path.join(tmp, "cluster"), { autoReplaceAfterMin: 1440 });
  let opnieuw: number | undefined;
  t.after(() => { killAll(h); if (opnieuw) try { process.kill(-opnieuw, "SIGKILL"); } catch { /* al weg */ } });
  type Rij = { id: string; kind: string; status: string; api_url: string; cluster_url: string };
  const rijen = () => readDb(path.join(h.first.dir, "data"), (db) => db.prepare("SELECT * FROM nodes WHERE status = 'ready'").all() as Rij[]) ?? [];
  await waitFor("3 servers klaar", () => rijen().length === 3, 120_000, 1000);
  await zetWachtwoord(h, PW);
  const login = (url: string) => waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r.json.token as string; });
  const eerste = `http://127.0.0.1:${h.first.http}`, token = await login(eerste);
  const leider = await waitFor("leider", async () => { const s = (await api(eerste, "/api/cluster/local", { token })).json; return s?.leaderId as string; });
  const nu = rijen().find((r) => r.id === leider)!, reserve = rijen().find((r) => r.kind === "data" && r.id !== leider)!;
  const map = nodeDirs(h)[reserve.id];

  // De reserve valt uit; de leider bevestigt nu met de opslag als tweede plek.
  process.kill(-pidOf(h, reserve.id)!, "SIGKILL");
  const start = Date.UTC(2026, 10, 3, 9);
  await waitFor("bevestigd", async () => { const r = await api(nu.api_url, "/api/events", { method: "POST", token, body: { title: "Alleen in de opslag", start, end: start + 3600e3 } }); return r.status === 200; }, 30_000);
  // Meteen daarna valt ook de leider uit, en komt de reserve terug met zijn oude stand.
  process.kill(-pidOf(h, leider)!, "SIGKILL");
  assert.equal(readDb(map, (db) => db.prepare("SELECT 1 FROM events WHERE title = 'Alleen in de opslag'").get()), undefined, "de reserve heeft hem niet");
  const log = fs.openSync(path.join(path.dirname(map), "node.log"), "a");
  const kind = spawn(process.execPath, [path.join(root, "scripts/supervise.mjs"), path.join(root, "src/main.ts")], {
    env: { ...process.env, DATA_DIR: map, HTTP_PORT: new URL(reserve.api_url).port, CLUSTER_PORT: new URL(reserve.cluster_url).port, DISABLE_SMTP: "1", CLUSTER_CONFIG: "", CLUSTER_FAST: "1", NODE_ID: "" },
    detached: true, stdio: ["ignore", log, log], cwd: root,
  });
  kind.unref(); opnieuw = kind.pid;
  await waitFor("de reserve leidt en schrijft", async () => (await api(reserve.api_url, "/api/events", { method: "POST", token, body: { title: "Na de wissel", start, end: start + 1800e3 } })).status === 200, 60_000);
  const titelsNu = (await api(reserve.api_url, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token })).json.map((e: { title: string }) => e.title).sort();
  assert.deepEqual(titelsNu, ["Alleen in de opslag", "Na de wissel"]);

  // Een wachtwoord dat nergens anders kan komen te staan, wordt niet als gelukt gemeld.
  process.kill(-opnieuw!, "SIGSTOP");
  const r = spawnSync(process.execPath, ["--import", "./scripts/ts.mjs", "src/setPassword.ts", "een-ander-lang-geheim"], { cwd: root, env: { ...process.env, DATA_DIR: map, CLUSTER_CONFIG: "" }, encoding: "utf8" });
  process.kill(-opnieuw!, "SIGCONT");
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stderr, /NIET_BEVESTIGD|NOT_LEADER|locked/);
});
