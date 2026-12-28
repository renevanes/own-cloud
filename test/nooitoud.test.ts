/** Een gewone update zet nooit een oudere versie terug, ook niet als deze leider van een andere server nog een oude versie onthield (src/cluster/updates.ts). */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-nooitoud-"));
process.env.DATA_DIR = tmp; process.env.CLUSTER_FAST = "1"; process.env.EIGEN_VERSION = "1.300";
const { db } = await import("../src/db.js");
const { openMsg, sealMsg } = await import("../src/cluster/transport.js");
const { updateStep } = await import("../src/cluster/updates.js");

const sleutel = crypto.randomBytes(32), gevraagd: string[] = [];
let draait = "1.300";
const ams = http.createServer((req, res) => {
  const stukken: Buffer[] = [];
  req.on("data", (d) => stukken.push(d)).on("end", () => {
    const m = openMsg<{ type: string }>(sleutel, Buffer.concat(stukken)); gevraagd.push(m.type);
    res.end(sealMsg(sleutel, m.type === "nodeInfo" ? { version: draait, updater: true, features: [], result: null } : { ok: true }));
  });
});
await new Promise<void>((klaar) => ams.listen(0, "127.0.0.1", klaar));
after(() => { ams.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const naar: string[] = [], zet = (k: string, v: unknown) => db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(k, typeof v === "string" ? v : JSON.stringify(v));
const onthouden = () => JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'node_info'").pluck().get() as string).ams.version;
for (const [id, url] of [["ams", `http://127.0.0.1:${(ams.address() as AddressInfo).port}`], ["fra", "http://127.0.0.1:1"]]) db.prepare("INSERT INTO nodes (id, kind, provider, status, cluster_url, created, updated) VALUES (?, 'data', 'x', 'ready', ?, 1, 1)").run(id, url);
// Frankfurt leidt en draait 1.300. Amsterdam is de gekozen hoofdcloud; van hem onthield de vorige leider nog 1.290.
const svc: any = { db, cfg: { providers: {} }, stores: [], keys: { cluster: sleutel }, self: { id: "fra" }, getSetting: (k: string) => db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(k), setSettingRaw: zet, policy: () => ({ minDataNodes: 2, placement: [] }),
  nodes: (w = "1") => db.prepare(`SELECT * FROM nodes WHERE ${w}`).all(), event: () => {},
  raft: { isLeader: () => true, peers: new Map([["ams", { get lastContact() { return Date.now(); }, ackSeq: 1e9 }]]), transferTo: async (id: string) => { naar.push(id); return true; } } };
const p = { version: "1.295", image: "x@95" }, s = { step: "next", queue: ["ams", "fra"], stil: [] };

test("wie al verder is krijgt geen oudere versie, ook als dat nog niet bekend was", async () => {
  zet("node_info", { ams: { version: "1.290", updater: true } }); zet("cluster_hoofd", "ams");
  const r = await updateStep(svc, p, s, { id: "u1" }) as { state: { step: string; queue: string[] } };
  assert.deepEqual(gevraagd, ["nodeInfo"], "gevraagd wat hij draait, en verder niets"); assert.equal(onthouden(), "1.300");
  assert.deepEqual([r.state.step, r.state.queue], ["next", ["fra"]]);
  await updateStep(svc, p, r.state, { id: "u1" }); assert.deepEqual(naar, ["ams"], "daarna leidt de gekozen hoofdcloud weer");
});

test("de leiding gaat na een update niet naar een server met een oudere versie", async () => {
  naar.length = 0; zet("node_info", { ams: { version: "1.295", updater: true } });
  const r = await updateStep(svc, p, s, { id: "u1" }) as { done?: boolean };
  assert.deepEqual([r.done, naar], [true, []]);
});

test("wie echt achterloopt wordt gewoon bijgewerkt", async () => {
  draait = "1.290"; gevraagd.length = 0; zet("node_info", { ams: { version: "1.290", updater: true } });
  const r = await updateStep(svc, p, s, { id: "u1" }) as { state: { step: string; current: string } };
  assert.deepEqual([gevraagd, r.state.step, r.state.current], [["nodeInfo", "applyUpdate"], "waiting", "ams"]);
});
