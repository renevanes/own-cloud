/** De opdracht `drill` zelf, met een nagebootste opslag: een test die niets terugvindt is nooit gelukt, en onderweg is te zien hoe ver hij is. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { waitFor } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-testleeg-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db } = await import("../src/db.js"), { entriesAfter, installReplication, lastSeq, removeReplicationTriggers, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot, uploadSegment } = await import("../src/cluster/backup.js"), { S3Store } = await import("../src/cluster/stores.js"), { encryptBuffer } = await import("../src/cluster/crypto.js");
const { backuptestStap, testStand } = await import("../src/cluster/backuptest.js"), { heeftInhoud, laatsteTest, laatstGelukt } = await import("../src/cluster/testuitslag.js");

const keys = { db: crypto.randomBytes(32), blobs: crypto.randomBytes(32) }, s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const winkel = (name: string) => new S3Store({ name, type: "s3", purpose: "backup", endpoint, region: "x", bucket: name, accessKey: "a", secretKey: "b" } as StoreConfig);
const een = winkel("een"), twee = winkel("twee"); for (const s of [een, twee]) await s.createBucket(false);
let leidt = true;
const svc: any = {
  db, keys, dataDir: path.join(tmp, "server"), stores: [een, twee], storeProgress: new Map(), raft: { isLeader: () => leidt }, nodes: () => [], getSetting: () => undefined,
  event: (kind: string, message: string, level: string, data: unknown) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)").run(Date.now(), level, kind, message, JSON.stringify(data)),
};
after(async () => { clearInterval(sturen); db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
/** Zoals de hoofdlus: wijzigingen gaan binnen een tel naar elke opslag, tenzij `los`. */
let gestuurd = 0, los = false, stuurt = false;
const sturen = setInterval(async () => {
  if (stuurt || los) return; stuurt = true;
  try { const e = entriesAfter(db, gestuurd); if (e.length) { await uploadSegment(svc.stores, keys.db, e); gestuurd = e.at(-1)!.seq; for (const s of svc.stores) svc.storeProgress.set(s.name, gestuurd); } } finally { stuurt = false; }
}, 50);
/** Een volledige back-up van hoe het nu is, in elke opslag. */
const back = async () => { const s = await makeSnapshot(db, keys.db, tmp); for (const st of svc.stores) await st.put(s.key, s.open(), s.size); s.cleanup(); };

/** Eén contact, meer staat er niet. */
const jan = () => db.prepare("INSERT INTO contacts (id, user_id, name, vcard, revision, updated) VALUES ('jan', 1, 'Jan', 'BEGIN:VCARD', 1, 1)").run();

let n = 0;
const vraag = () => { const id = `d${++n}`; db.prepare("INSERT INTO cluster_jobs (id, type, params, state, status, created, updated) VALUES (?, 'drill', '{}', '{}', 'running', ?, ?)").run(id, Date.now(), Date.now()); return id; };
/** Zoals de hoofdlus: elke ronde één stap, tot hij klaar is. */
const ronde = (id: string) => {
  const job = db.prepare("SELECT id, created FROM cluster_jobs WHERE id = ?").get(id) as { id: string; created: number }, r = backuptestStap(svc, {}, job);
  if (r?.done || r?.fail) db.prepare("UPDATE cluster_jobs SET status = ? WHERE id = ?").run(r.done ? "done" : "failed", id);
  return r?.done ? "gelukt" : r?.fail ? "mislukt" : null;
};
const doe = (id = vraag()) => waitFor("de test klaar", () => ronde(id), 30_000, 20);

test("een lege cloud: niet gelukt en niet mislukt, maar leeg", async () => {
  assert.equal(heeftInhoud(db), false); await back();
  assert.equal(await doe(), "gelukt", "wie erop wacht mag door: er is niets te verliezen");
  const t = laatsteTest(db)!; assert.deepEqual([t.level, t.oordeel, laatstGelukt(db)], ["warn", "leeg", null]);
  assert.deepEqual(JSON.parse(t.data!).map((r: any) => [r.store, r.ok, r.leeg]), [["een", true, true], ["twee", true, true]]);
});

test("staat er wel iets in je cloud, dan is een lege back-up mislukt", async () => {
  await new Promise((r) => setTimeout(r, 5)); // een nieuwe aanvraag, na de vorige uitslag
  // Buiten de wijzigingen om: de opslag is helemaal bij en het nummer klopt, maar er zit niets in.
  await back(); removeReplicationTriggers(db); jan(); installReplication(db);
  assert.equal(await doe(), "mislukt"); const t = laatsteTest(db)!; assert.deepEqual([t.level, t.oordeel], ["error", "mis"]);
  assert.deepEqual(JSON.parse(t.data!).map((r: any) => [r.ok, r.detail]), Array(2).fill([false, "leeg, terwijl er wel gegevens in je cloud staan"]));
});

test("wat net is opgeslagen, mag eerst nog naar de opslag", async () => {
  await new Promise((r) => setTimeout(r, 5)); await back(); los = true;
  let gehaald = 0; s3.st.traag = (m) => { if (m === "GET") gehaald++; return null; };
  const id = vraag(); ronde(id); await new Promise((r) => setTimeout(r, 600)); assert.equal(gehaald, 0); assert.equal(testStand(svc)!.nu!.van, undefined);
  los = false; assert.equal(await doe(id), "gelukt"); assert.ok(gehaald > 0); assert.equal(laatsteTest(db)!.oordeel, "goed", "een contact is ook iets");
});

test("onderweg: welke opslag, hoe ver, en na een herstart verder", async () => {
  for (let i = 0; i < 500; i++) {
    const raw = Buffer.from(`mail ${i}`), rel = `mail/raw/${crypto.createHash("sha256").update(raw).digest("hex")}.eml`;
    db.prepare("INSERT INTO messages(message_id,thread_key,folder,labels,to_addrs,cc_addrs,subject,date,raw_path,size,user_id) VALUES (?,?,'inbox','[]','[]','[]','test',1,?,?,1)").run(`t-${i}`, `t-${i}`, rel, raw.length);
    const dicht = await encryptBuffer(keys.blobs, raw); for (const s of svc.stores) await s.put(`blobs/${rel}`, dicht);
  }
  await back(); const id = vraag(); let klaar = 0;
  assert.deepEqual(testStand(svc), { stores: ["een", "twee"], sinds: testStand(svc)!.sinds, klaar: [], nu: null });
  s3.st.traag = (m, _b, key) => (m === "GET" && key.startsWith("blobs/") ? new Promise((r) => { klaar++; setTimeout(r, 100); }) : null);
  const nu = () => testStand(svc)?.nu;
  ronde(id); await waitFor("hij telt mee", () => (nu()?.gedaan ?? 0) > 210, 20_000, 20); // elke 200 bestanden bewaart hij wat al goed is
  assert.deepEqual([nu()!.store, nu()!.keer, nu()!.van, nu()!.eerder], ["een", 1, 500, 0]); assert.ok(nu()!.gedaan! < 500);
  // De server stopt halverwege. Daarna gaat hij hier verder, en dat is te zien.
  leidt = false; await waitFor("gestopt", async () => { const was = klaar; await new Promise((r) => setTimeout(r, 300)); return klaar === was; }, 20_000);
  leidt = true; ronde(id); await waitFor("hij is weer op gang", () => nu()?.keer === 2 && nu()!.eerder !== undefined, 20_000, 20);
  assert.ok(nu()!.eerder! >= 200, "wat al goed was telt meteen mee"); assert.ok(nu()!.gedaan! >= nu()!.eerder!);
  s3.st.traag = () => null; assert.equal(await doe(id), "gelukt"); assert.equal(testStand(svc), null);
  const t = laatsteTest(db)!, [a] = JSON.parse(t.data!); assert.equal(t.oordeel, "goed"); assert.equal(laatstGelukt(db), t.ts); assert.deepEqual([a.leeg, a.inhoud, a.blobs.total], [false, { mails: 500, afspraken: 0, fotos: 0, bestanden: 0 }, 500]);
});
