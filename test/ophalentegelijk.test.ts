/** Een nieuwe server haalt veel kleine bestanden op. Een trage schijf mag dat niet één voor één laten gaan, en een bestand telt pas als het echt vaststaat. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { EncryptStream } from "../src/cluster/crypto.js";
import { Zoektocht } from "../src/cluster/kwijt.js";
import { fetchBlob, fetchSome } from "../src/cluster/service/bestanden.js";

test("acht bestanden wachten samen op een trage schijf, en tellen pas als ze vaststaan", async (t) => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "ophalen-")), key = crypto.randomBytes(32), db = new Database(":memory:"), inhoud = new Map<string, Buffer>();
  db.exec("CREATE TABLE messages (raw_path TEXT)");
  for (const [tabel, kolom] of [["attachments", "path"], ["photos", "path, thumb_path"], ["mail_outbox", "raw_path"], ["import_chunks", "path"], ["kluis_delen", "path"], ["appbackup_delen", "path"], ["file_versions", "path"], ["files", "path"]]) db.exec(`CREATE TABLE ${tabel} (${kolom})`);
  for (let i = 0; i < 8; i++) { const b = crypto.randomBytes(5000), h = crypto.createHash("sha256").update(b).digest("hex"), rel = `mail/${h.slice(0, 2)}/${h}.eml`; inhoud.set(rel, b); db.prepare("INSERT INTO messages VALUES (?)").run(rel); }
  const srv = http.createServer((q, s) => { const e = new EncryptStream(key); e.pipe(s); e.end(inhoud.get(new URL(q.url!, "http://x").searchParams.get("p")!)); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => { srv.closeAllConnections(); srv.close(); db.close(); fs.rmSync(map, { recursive: true, force: true }); });

  // Elke keer vastzetten duurt hier 100 ms.
  let nu = 0, meest = 0, vast = 0; const open = fs.promises.open.bind(fs.promises);
  t.mock.method(fs.promises, "open", async (...a: Parameters<typeof open>) => {
    const f = await open(...a), sync = f.sync.bind(f);
    f.sync = async () => { meest = Math.max(meest, ++nu); await new Promise((r) => setTimeout(r, 100)); await sync(); nu--; vast++; };
    return f;
  });
  const klem = t.mock.method(fs, "fsyncSync");

  const m = { id: "n-a", kind: "data", clusterUrl: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
  const svc: any = { dataDir: map, db, fetchQueue: new Set(inhoud.keys()), fetchPause: 0, inArchief: new Map(), fetching: new Map(), zoektocht: new Zoektocht(), stores: [], bronnen: [], keys: { cluster: key, blobs: key }, self: { id: "n-b" },
    elders: { terug: () => false, has: () => false }, raft: { role: "follower", members: [m], leader: () => m, isLeader: () => false, peers: new Map() }, getSetting: () => undefined, due: () => false };
  const klaar: number[] = []; svc.fetchBlob = (rel: string) => fetchBlob(svc, rel).then((ok) => { klaar.push(vast); return ok; });
  await fetchSome(svc);

  assert.equal(svc.fetchQueue.size, 0); for (const [rel, b] of inhoud) assert.deepEqual(fs.readFileSync(path.join(map, rel)), b);
  assert.ok(meest > 1, "de bestanden wachtten op elkaar"); assert.equal(klem.mock.callCount(), 0, "een wachtende schijf zet de hele server stil");
  // Van elk bestand eerst de inhoud en dan de map: twee keer vast voordat het telt.
  assert.equal(vast, 16); assert.ok(klaar[0] >= 2);
});
