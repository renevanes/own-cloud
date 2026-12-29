/** Een bestand staat eerst op een tweede plek, daarna pas gaat de wijziging die ernaar verwijst de server uit (src/cluster/bestandeerst.ts). */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bestandeerst-"));
process.env.DATA_DIR = path.join(tmp, "a"); process.env.CLUSTER_FAST = "1";
const { db } = await import("../src/db.js");
const { installReplication, setLease, setTerm, lastSeq } = await import("../src/cluster/changelog.js");
const { makeStore } = await import("../src/cluster/stores.js");
const { ClusterService } = await import("../src/cluster/service.js");
const { RaftNode } = await import("../src/cluster/raft.js");
const { GEDULD } = await import("../src/cluster/bestandeerst.js");
const { eersteDieLukt } = await import("../src/cluster/service/eerstekopie.js");
const { unqueueBlob } = await import("../src/cluster/service/bestanden.js");
const { alleenDaar } = await import("../src/cluster/alleendaar.js");
const { blobWritten } = await import("../src/blobs.js");
const { freePort } = await import("./helpers/cluster.js");

const key = crypto.randomBytes(32).toString("hex"), poortA = await freePort(), poortB = await freePort();
const dbB = new Database(path.join(tmp, "b.sqlite")); dbB.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)");
for (const d of [db, dbB]) { installReplication(d); setTerm(d, 1); setLease(d, Date.now() + 600_000); }
const leden = [{ id: "a", kind: "data", clusterUrl: `http://127.0.0.1:${poortA}` }, { id: "b", kind: "data", clusterUrl: `http://127.0.0.1:${poortB}` }];
const dienst = (id: string, poort: number, d: Database.Database) => {
  const s = new ClusterService({ cluster: "proef", nodeId: id, kind: "data", masterKey: key, stores: [], clusterPort: poort, advertise: { clusterUrl: `http://127.0.0.1:${poort}` } } as any, path.join(tmp, `${id}.json`), path.join(tmp, id));
  s.db = d;
  s.raft = { role: id === "a" ? "leader" : "follower", term: 1, isLeader: () => id === "a", leader: () => leden[0], members: leden, peers: new Map([["b", { lastContact: Date.now() + 3600_000, ackSeq: 0 }]]), waitDurable: async () => false, handle: (m: any) => (s as any).onMessage(m) } as any;
  return s;
};
const a = dienst("a", poortA, db), b = dienst("b", poortB, dbB);
await (a as any).startRpcServer(); await (b as any).startRpcServer();
/** Een opslag die het even niet doet, of onthoudt in welke volgorde alles kwam. */
const volgorde: string[] = [];
const opslag = (naam: string) => { const s = makeStore({ name: naam, type: "fs", purpose: "replica", dir: path.join(tmp, `opslag-${naam}`) }) as any, put = s.put.bind(s); s.kapot = false; s.traag = 0;
  s.put = async (k: string, ...r: any[]) => { if (s.kapot) throw new Error("stuk"); await new Promise((x) => setTimeout(x, s.traag)); await put(k, ...r); volgorde.push(k); }; return s; };
const even = (ms: number) => new Promise((r) => setTimeout(r, ms));
after(async () => { await a.rpcServer!.close(); await b.rpcServer!.close(); db.close(); dbB.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let n = 0;
const maak = (wat: string, map = "a") => { const inhoud = Buffer.from(`${wat} ${++n}`), sha = crypto.createHash("sha256").update(inhoud).digest("hex"), rel = `mail/attachments/${sha.slice(0, 2)}/${sha}`, f = path.join(tmp, map, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, inhoud); return rel; };
/** Een mail met een bijlage, zoals storeRawMessage hem opslaat: in één keer. */
const mail = () => { const raw = maak("mail"), bijlage = maak("bijlage"); db.transaction(() => {
  const id = db.prepare("INSERT INTO messages(message_id,thread_key,folder,labels,to_addrs,cc_addrs,subject,date,raw_path,size,user_id) VALUES (?,?,'inbox','[]','[]','[]','test',1,?,1,1)").run(raw, raw, raw).lastInsertRowid; blobWritten(raw);
  db.prepare("INSERT INTO attachments (message_id, filename, mime, size, path) VALUES (?, 'x', 'x', 1, ?)").run(id, bijlage); blobWritten(bijlage); })(); return { raw, bijlage }; };
const zet = (v: string) => { a.setSettingRaw("proef", v); a.eerst.isAf(); };
const weg = (na: number) => a.eerst.wijzigingen(na).map((e) => e.tbl);

beforeEach(async () => {
  a.stores = []; b.stores = []; a.kopie.start = () => {}; // per proef zelf wegbrengen
  db.exec("DELETE FROM blob_queue"); a.safeBlobs.clear(); a.opServer.clear(); a.fetchQueue.clear(); a.zoektocht = new (a.zoektocht.constructor as any)(); (a as any).storePause.clear(); volgorde.length = 0; a.eerst.isAf();
});

test("een mail gaat pas de server uit als al zijn bestanden een tweede plek hebben, en altijd met zijn bijlagen", () => {
  const van = lastSeq(db); zet("ervoor"); const m = mail(); a.eerst.isAf(); zet("erna");
  assert.deepEqual(weg(van), ["settings"]); assert.deepEqual(weg(van + 1), []);
  assert.equal(a.eerst.tot(lastSeq(db)), van + 1, "verder kan een nieuwe server nu niet bij zijn");
  a.safeBlobs.add(m.raw); assert.deepEqual(weg(van), ["settings"], "niet de mail zonder de lijst met bijlagen");
  a.safeBlobs.add(m.bijlage); assert.deepEqual(weg(van), ["settings", "messages", "attachments", "settings"]); assert.equal(a.eerst.tot(lastSeq(db)), lastSeq(db));
  assert.deepEqual(a.eerst.wijzigingen(van, 2).map((e) => e.tbl), ["settings"], "ook een vol pakketje stopt niet midden in een mail");
  assert.deepEqual(a.eerst.wijzigingen(van + 1, 1).map((e) => e.tbl), ["messages"], "tenzij het echt niet past");
});

test("het wachten heeft een einde, maar niet zolang er nergens iets heen kan", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const van = lastSeq(db); mail(); a.eerst.isAf(); a.eerst.tik();
  t.mock.timers.tick(GEDULD - 1000); assert.deepEqual(weg(van), []);
  (a.raft.peers.get("b") as any).lastContact = 0; t.mock.timers.tick(20 * GEDULD); a.eerst.tik(); assert.deepEqual(weg(van), [], "geen reserve en geen opslag: wachten");
  (a.raft.peers.get("b") as any).lastContact = Date.now() + 36e5; a.eerst.tik(); t.mock.timers.tick(GEDULD - 1000); assert.deepEqual(weg(van), [], "weer verbinding: eerst het bestand");
  t.mock.timers.tick(2000); assert.deepEqual(weg(van).slice(0, 2), ["messages", "attachments"]);
});

test("wat steeds geweigerd wordt houdt de rest niet op, ook niet als de opslag daar telkens van moet bijkomen", async (t) => {
  const s = opslag("weigert"); s.kapot = true; a.stores = [s]; (a.raft.peers.get("b") as any).lastContact = 0;
  const van = lastSeq(db), m = mail(); a.eerst.isAf(); fs.rmSync(path.join(tmp, "a", m.bijlage));
  const b0 = a.raft.members; (a.raft as any).members = [leden[0]];
  assert.equal(await a.kopie.breng(m.raw), "nergens"); assert.ok(a.eerst.geweigerd.has(m.raw)); assert.deepEqual(weg(van), []);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }); a.pauseStore("weigert");
  for (let i = 0; i < 61; i++) { a.pauseStore("weigert"); t.mock.timers.tick(1000); (a as any).storePause.set("weigert", Date.now() + 500); a.eerst.tik(); }
  assert.deepEqual(weg(van).slice(0, 1), ["messages"]);
  (a.raft as any).members = b0; (a.raft.peers.get("b") as any).lastContact = Date.now() + 36e5;
});

test("doet de opslag het niet, dan bewaart de andere server het bestand; die mag pas weg als het ook in de opslag staat", async () => {
  const s = opslag("stuk"); s.kapot = true; a.stores = [s];
  const m = mail(), ndB = { id: "b", kind: "data", cluster_url: leden[1].clusterUrl } as any;
  assert.equal(await a.kopie.breng(m.raw), "ok"); assert.ok(fs.existsSync(path.join(tmp, "b", m.raw)), "staat nu bij de andere server");
  assert.equal(await a.kopie.breng(m.bijlage), "ok"); assert.equal(a.kopie.aantal(), 0); assert.equal(await alleenDaar(a, ndB), 2);
  s.kapot = false; await even(1100); await a.uploadBlobs();
  assert.equal(a.blobQueueLength(), 0); assert.equal(await alleenDaar(a, ndB), 0);
});

test("wat alleen nog op een andere server staat haalt de leider daar op, en brengt het naar de opslag", async () => {
  const s = opslag("leeg"); a.stores = [s];
  const rel = maak("alleen bij b", "b"), nergens = maak("weg", "b"); fs.rmSync(path.join(tmp, "b", nergens));
  a.fetchQueue.add(rel).add(nergens);
  assert.equal(await alleenDaar(a, { id: "b", kind: "data", cluster_url: leden[1].clusterUrl } as any), 1, "opgehaald, maar nog niet in de opslag");
  assert.ok(fs.existsSync(path.join(tmp, "a", rel))); assert.ok(a.zoektocht.gezocht(nergens, "b"), "wat die server ook niet heeft houdt hem niet tegen");
  await a.uploadBlobs(); assert.ok(await s.head(`blobs/${rel}`)); assert.equal(await alleenDaar(a, { id: "b", kind: "data", cluster_url: leden[1].clusterUrl } as any), 0);
});

test("een vorige leider brengt zelf nog weg wat hij had, en zegt tot dan dat het alleen daar staat", async () => {
  const s = opslag("van-b"); s.traag = 300; b.stores = [s];
  const rel = maak("restje", "b"); dbB.prepare("INSERT INTO blob_queue VALUES (?, ?)").run(rel, Date.now());
  assert.equal(await alleenDaar(a, { id: "b", kind: "data", cluster_url: leden[1].clusterUrl } as any), 1);
  b.kopie.start(); await even(800); b.kopie.overal(); await even(200);
  assert.ok(await s.head(`blobs/${rel}`)); assert.equal(b.blobQueueLength(), 0);
  assert.equal(await alleenDaar(a, { id: "b", kind: "data", cluster_url: leden[1].clusterUrl } as any), 0);
});

test("een volledige back-up komt na de bestanden die erin genoemd worden", async () => {
  const s = opslag("backup"); s.traag = 50; a.stores = [s]; const m = mail(); delete (a.kopie as any).start;
  await a.snapshot();
  const plek = (x: string) => volgorde.findIndex((k) => k.includes(x)); assert.ok(plek("db/snapshots/") > Math.max(plek(m.raw), plek(m.bijlage)) && plek(m.raw) >= 0, volgorde.join(" "));
});

test("schrijft er vlak na jouw wijziging iets anders een bestand, dan wordt die van jou gewoon bevestigd", async () => {
  const s = opslag("vlak-erna"); a.stores = [s]; await a.snapshot();
  a.setSettingRaw("proef", "van jou"); const klaar = a.waitDurable(); mail(); // die mail staat nog nergens anders
  assert.equal(await klaar, true); assert.equal(a.storeProgress.get("vlak-erna"), lastSeq(db) - 2, "en de mail wacht nog op zijn bestanden");
});

test("vóór een geplande wissel gaan de bestanden eerst, terwijl er nog geschreven mag worden", async () => {
  const stappen: string[] = [], r = new RaftNode({ id: "a", kind: "data", clusterUrl: "http://127.0.0.1:1", voter: true } as any, Buffer.alloc(32), path.join(tmp, "raft.json"), null, { voorOverdracht: async () => { stappen.push(`overdracht:${(r as any).transferring}`); } }) as any;
  r.role = "leader"; r.members = [{ id: "b", kind: "data", clusterUrl: "http://127.0.0.1:1", voter: true }]; r.peers.set("b", { ackSeq: 0 });
  assert.equal(await r.transferTo("b", 200), false); assert.deepEqual(stappen, ["overdracht:false"]);
});

test("een bestand dat overal al staat komt niet steeds opnieuw aan de beurt", async () => {
  a.stores = [opslag("snel")]; const { raw } = mail(); a.eerst.voorrang.clear(); a.eerst.voorrang.add(raw);
  const volgende = () => (a.kopie as any).volgende(Date.now() + 1000);
  assert.equal(volgende(), raw, "er wacht iets op: eerst dit bestand");
  assert.equal(await a.kopie.breng(raw), "ok"); unqueueBlob(a, raw);
  assert.ok(a.eerst.voorrang.has(raw)); assert.notEqual(volgende(), raw, "anders blijft de server hier eindeloos mee bezig");
});

test("een trage plek houdt niets op: na een tijdje begint de volgende ook", async () => {
  const t0 = Date.now(), nooit = () => new Promise<void>(() => {}), fout = () => Promise.reject(new Error("x"));
  assert.equal(await eersteDieLukt([nooit, async () => {}], 50), true); assert.ok(Date.now() - t0 < 1000);
  assert.equal(await eersteDieLukt([fout, fout], 5000), false); assert.equal(await eersteDieLukt([], 50), false); assert.equal(await eersteDieLukt([fout, async () => {}], 5000), true);
});
