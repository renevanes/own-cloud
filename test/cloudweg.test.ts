/** Is je cloud echt weg, of komt Beheer er alleen niet bij? (src/cluster/bereik.ts) De servers zijn nagespeeld; met echte servers staat het in verder.test.ts. */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { bereik } from "../src/cluster/bereik.js";
import { keysFor } from "../src/cluster/config.js";
import { sealJson } from "../src/cluster/crypto.js";
import { openMsg, sealMsg } from "../src/cluster/transport.js";
import { status } from "../src/console/overzicht.js";

const c = { cluster: "bereik", masterKey: "ab".repeat(32), clusterPort: 1, stores: [], console: {} } as never, sleutel = keysFor(c).cluster, open: http.Server[] = [];
after(() => { for (const s of open) { s.closeAllConnections(); s.close(); } });
/** Wat een server zegt: zijn stand, of alleen dat hij bezig is met terughalen. */
type Zegt = { role?: string; leaderId?: string | null; gehoord?: number; opgevolgd?: true; bezig?: string } | null;
async function server(kind: string, zegt: () => Zegt) {
  const s = http.createServer(async (q, r) => {
    const stukken: Buffer[] = []; for await (const b of q) stukken.push(b as Buffer);
    const nu = zegt(); if (!nu) return void q.socket.destroy();
    if (q.url === "/cluster/rpc") { if (nu.bezig) { r.writeHead(503); return void r.end("{}"); } openMsg(sleutel, Buffer.concat(stukken)); r.writeHead(200); return void r.end(sealMsg(sleutel, nu)); }
    r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify({ ok: true, ...nu }));
  });
  open.push(s); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  return { id: `n-${open.length}`, kind, provider: "local", region: null, country: null, ipv4: null, status: "ready", clusterUrl: `http://127.0.0.1:${(s.address() as { port: number }).port}` };
}
let a: Zegt = null, b: Zegt = null, w: Zegt = null, web: Zegt = null;
const nodes = [await server("data", () => a), await server("data", () => b), await server("witness", () => w)], adres = (await server("web", () => web)).clusterUrl;
const kijk = (x: Zegt, y: Zegt, z: Zegt, site: Zegt = null, wachtMs = 0) => { a = x; b = y; w = z; web = site; return bereik(c, { nodes }, adres, wachtMs); };
const leider = { role: "leader", leaderId: "n-1", gehoord: 0 }, volgt = { role: "follower", leaderId: "n-1", gehoord: 900 }, alleen = { role: "candidate", leaderId: null, gehoord: 500 };

test("er is een leider: je cloud draait, ook als Beheer hem zelf niet kan bereiken", async () => {
  assert.equal(await kijk(leider, volgt, volgt), "draait"); assert.equal(await kijk(null, volgt, null), "draait"); assert.equal(await kijk(null, null, volgt), "draait");
  assert.equal(await kijk(null, { role: "follower", leaderId: "n-1" }, null), "draait", "een oudere versie zegt niet hoelang geleden");
  assert.equal(await kijk({ bezig: "herstel" }, null, null), "draait", "hij haalt zijn gegevens terug");
});

test("alleen de scheidsrechter is over: dan is je cloud weg, en kun je ergens anders verder", async () => {
  assert.equal(await kijk(null, null, { ...volgt, gehoord: 60_000 }), "weg"); assert.equal(await kijk(null, null, { role: "follower", leaderId: "n-1" }), "weg"); assert.equal(await kijk(null, null, null), "weg");
});

test("één dataserver zonder leider: eerst krijgt hij de tijd om het over te nemen", async () => {
  assert.equal(await kijk(null, alleen, null), "half"); assert.equal(await kijk(null, { ...volgt, gehoord: 60_000 }, null, { }), "half", "het webadres zegt dan niets");
  setTimeout(() => { b = { role: "leader", leaderId: "n-2", gehoord: 0 }; }, 1000); assert.equal(await kijk(null, alleen, null, null, 8000), "draait");
});

test("dit netwerk laat Beheer er niet bij, maar het webadres antwoordt", async () => {
  assert.equal(await kijk(null, null, null, {}), "dicht"); assert.equal(await kijk(null, null, null, { opgevolgd: true }), "weg", "een oude server op slot telt niet");
  assert.equal(await kijk({ role: "leader", leaderId: "n-1", gehoord: 0, opgevolgd: true }, null, null, {}), "weg"); assert.equal(await bereik(c, { nodes: [] }, null), "weg");
});

test("het overzicht zegt het verschil, en vraagt het niet bij elke blik opnieuw", async () => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "cloudweg-")), slot = keysFor(c).manifest!; after(() => fs.rmSync(map, { recursive: true, force: true }));
  fs.writeFileSync(path.join(map, "manifest.enc"), sealJson(slot, { cluster: "x", state: "awake", term: 1, lastSeq: 1, updated: Date.now(), leader: "n-1", nodes, topology: [] }, "manifest"));
  const stand = (cluster: string) => status({ ...(c as object), cluster, stores: [{ name: "map", type: "fs", dir: map, purpose: "replica" }] } as never, null, adres);
  await kijk(null, null, null, {}); assert.equal((await stand("dicht")).state, "blocked"); web = null; assert.equal((await stand("dicht")).state, "blocked", "even hetzelfde antwoord");
  assert.equal((await stand("weg")).state, "unreachable"); b = alleen; const half = await stand("half"); assert.deepEqual([half.state, half.half], ["unreachable", true]);
});
