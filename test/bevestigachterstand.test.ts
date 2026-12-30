/**
 * Staat er veel tegelijk te wachten, dan wordt een wijziging toch bevestigd zodra alles op een tweede plek staat: de reserve en de opslag krijgen
 * het in stukken, en na elk stuk gaat het volgende meteen. Zonder tweede plek blijft het antwoord nee.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "achterstand-"));
process.env.DATA_DIR = path.join(tmp, "a"); process.env.CLUSTER_FAST = "1";
const { db } = await import("../src/db.js");
const { applyEntries, ensureSequence, entriesAfter, installReplication, lastSeq, lastSeqTerm, setLease, setTerm, termAt } = await import("../src/cluster/changelog.js");
const { restoreFromAny } = await import("../src/cluster/backup.js");
const { makeStore } = await import("../src/cluster/stores.js");
const { ClusterService } = await import("../src/cluster/service.js");
const { RaftNode } = await import("../src/cluster/raft.js");
const { openMsg, sealMsg } = await import("../src/cluster/transport.js");

const VEEL = 6000, even = (ms: number) => new Promise((r) => setTimeout(r, ms));
const zelf = { id: "a", kind: "data", clusterUrl: "http://127.0.0.1:1", voter: true }, reserve = { id: "b", kind: "data", clusterUrl: "http://127.0.0.1:1", voter: true };
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
const a = new ClusterService({ cluster: "proef", nodeId: "a", kind: "data", masterKey: crypto.randomBytes(32).toString("hex"), stores: [], advertise: { clusterUrl: zelf.clusterUrl } } as any, path.join(tmp, "a.json"), path.join(tmp, "a"));
a.db = db;
const opSluiten: (() => unknown)[] = [];
// Een lege telling begint met een volledige back-up in plaats van losse stukken.
db.prepare("INSERT INTO settings (key, value) VALUES ('begin', 'x')").run();
after(async () => { for (const f of opSluiten) await f(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Zonder reserve, tenzij een proef er een geeft: die zegt dan zelf wanneer hij bij is. */
const raft = (leden: object[], waitDurable: (seq: number, ms: number) => Promise<boolean> = async () => false) => { a.raft = { isLeader: () => true, leader: () => zelf, members: leden, peers: new Map(), waitDurable } as any; };
const opslag = (naam: string) => { const s = makeStore({ name: naam, type: "fs", purpose: "replica", dir: path.join(tmp, naam) }) as any, put = s.put.bind(s); s.kapot = false; s.traag = 0; s.gaf = 0;
  s.put = async (k: string, ...r: unknown[]) => { await even(s.traag); if (s.kapot) throw new Error("stuk"); await put(k, ...r); s.gaf++; }; return s; };
let n = 0;
/** Zoals een heel postvak dat verhuist: heel veel kleine wijzigingen vlak na elkaar. */
const schrijf = (d: Database.Database, hoeveel: number) => { const zet = d.prepare("INSERT INTO settings (key, value) VALUES (?, 'x')"); for (let i = 0; i < hoeveel; i += 250) d.transaction(() => { for (let j = i; j < Math.min(hoeveel, i + 250); j++) zet.run(`proef${++n}`); })(); };
const tel = (d: Database.Database) => d.prepare("SELECT COUNT(*) FROM settings WHERE key LIKE 'proef%'").pluck().get();

beforeEach(() => { raft([zelf]); a.stores = []; a.storeProgress.clear(); });

test("opslag: een achterstand van meer dan één stuk wordt bevestigd, en staat er dan ook echt helemaal", async () => {
  const s = opslag("achter"); a.stores = [s]; await a.snapshot();
  schrijf(db, VEEL); const tot = lastSeq(db); assert.equal(await a.waitDurable(), true); assert.ok(a.storeProgress.get("achter")! >= tot); assert.ok(s.gaf >= 4, "een volledige back-up en daarna minstens drie stukken");
  const terug = path.join(tmp, "terug.sqlite"); assert.equal((await restoreFromAny([s], a.keys.db!, terug))?.seq, a.storeProgress.get("achter"));
  const kopie = new Database(terug, { readonly: true }); assert.equal(tel(kopie), tel(db)); kopie.close();
});

test("opslag die weigert of maar half bij komt: niet bevestigd, en het eindigt", async () => {
  const s = opslag("weigert"); a.stores = [s]; await a.snapshot(); const van = a.storeProgress.get("weigert")!;
  schrijf(db, VEEL); s.kapot = true; assert.equal(await a.waitDurable(1000), false); assert.equal(a.storeProgress.get("weigert"), van);
  s.kapot = false; s.traag = 400; assert.equal(await a.waitDurable(600), false, "één stuk is niet alles");
  const tot = a.storeProgress.get("weigert")!; assert.ok(tot > van && tot < lastSeq(db));
  await even(600); const gaf = s.gaf; await even(600); assert.equal(s.gaf, gaf, "na de tijd begint er geen nieuw stuk; de rest doet de hoofdlus");
  s.traag = 0; assert.equal(await a.waitDurable(), true);
});

test("komen er twee dezelfde kant op, dan telt een ouder stuk dat later klaar is niet terug", async () => {
  const s = opslag("dubbel"); a.stores = [s]; await a.snapshot(); schrijf(db, 3000);
  const put = s.put; let keer = 0; s.put = async (k: string, ...r: unknown[]) => { if (++keer === 1) await even(500); return put(k, ...r); };
  const laat = a.uploadSegments(); await even(20); assert.equal(await a.waitDurable(), true); await laat; assert.equal(a.storeProgress.get("dubbel"), lastSeq(db));
});

test("is de reserve eerder bij dan een trage opslag, dan wacht je niet op die opslag", async () => {
  const s = opslag("traag"); a.stores = [s]; await a.snapshot(); schrijf(db, VEEL); s.traag = 1500;
  let bij = false; setTimeout(() => (bij = true), 1200);
  raft([zelf, reserve], async (_seq, ms) => { for (const tot = Date.now() + ms; Date.now() < tot; await even(20)) if (bij) return true; return false; });
  const t0 = Date.now(); assert.equal(await a.waitDurable(), true); assert.ok(Date.now() - t0 < 4000, `duurde ${Date.now() - t0} ms`);
});

test("reserve: na elk stuk gaat het volgende meteen, niet pas bij de volgende hartslag", async () => {
  const sleutel = Buffer.alloc(32, 7), maak = (naam: string) => { const d = new Database(path.join(tmp, `${naam}.sqlite`)); d.pragma("journal_mode = WAL"); d.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)"); installReplication(d); return d; };
  const van = maak("leider"), naar = maak("reserve"); let bereikbaar = true, vragen = 0;
  const log = (d: Database.Database) => ({ last: () => lastSeqTerm(d), termAt: (s: number) => termAt(d, s), firstSeq: () => 1, entriesAfter: (s: number, max: number) => entriesAfter(d, s, max), apply: (p: number, t: number, e: any[]) => applyEntries(d, p, t, e), setTerm: (t: number) => setTerm(d, t), setLease: (u: number) => setLease(d, u), ensureSequence: (s: number) => ensureSequence(d, s) });
  const server = http.createServer((req, res) => { const stuk: Buffer[] = []; req.on("data", (x) => stuk.push(x)); req.on("end", async () => { if (!bereikbaar) return void res.destroy(); vragen++; res.end(sealMsg(sleutel, await volger.handle(openMsg(sleutel, Buffer.concat(stuk)) as any))); }); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const leden = [{ ...zelf }, { ...reserve, clusterUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }] as any[];
  const knoop = (i: number, d: Database.Database) => { const r = new RaftNode(leden[i], sleutel, path.join(tmp, `raft${i}.json`), log(d), { leaderMembers: () => leden }); (r as any).t = { heartbeat: 1000, lease: 20_000, sticky: 20_000, electionMin: 30_000, electionMax: 40_000, rpcTimeout: 5000 }; return r; };
  const volger = knoop(1, naar), leider = knoop(0, van);
  opSluiten.push(() => { leider.stop(); volger.stop(); server.closeAllConnections(); server.close(); van.close(); naar.close(); });
  volger.start({ seeds: leden, bootstrapLeader: false }); leider.start({ seeds: leden, bootstrapLeader: true });
  for (const tot = Date.now() + 5000; Date.now() < tot && !(leider.isLeader() && leider.peers.get("b")?.ackSeq === lastSeq(van) && leider.peers.get("b")?.lastContact);) await even(20);

  schrijf(van, VEEL); assert.equal(await leider.waitDurable(lastSeq(van), 8000), true, `de reserve kwam tot ${lastSeq(naar)} van ${lastSeq(van)}`);
  assert.equal(lastSeq(naar), lastSeq(van)); assert.equal(tel(naar), VEEL);
  const rustig = vragen; await even(1500); assert.ok(vragen - rustig <= 3, "is alles er, dan is het weer één hartslag per keer");

  bereikbaar = false; schrijf(van, 1000); assert.equal(await leider.waitDurable(lastSeq(van), 1500), false, "zonder tweede plek niet bevestigd");
  bereikbaar = true; assert.equal(await leider.waitDurable(lastSeq(van), 5000), true);
});
