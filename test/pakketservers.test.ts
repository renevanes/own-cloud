/**
 * Een kleiner pakket: de server te veel gaat weg, ook als de cloud net even niet of maar half antwoordt. Anders blijft hij draaien en geld kosten zonder dat
 * iemand het ziet. Hier met een nagebootste hoofdserver; met echte servers staat het in klantreis-cloud.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { keysFor } from "../src/cluster/config.js";
import { openMsg, sealMsg } from "../src/cluster/transport.js";
import { pasServersAan } from "../src/console/bundel.js";
import type { AdminConfig } from "../src/console/vault.js";

type Vraag = { type: string; job?: { type: string; params: { nodeId: string } } };
const server = (id: string, kind = "data") => ({ id, kind, status: "ready", provider: "local", region: id, isLeader: id === "a" });

/** Een hoofdserver met drie servers met gegevens en een scheidsrechter. `mis` antwoordt in plaats daarvan, of gooit een fout: dan is er geen antwoord. */
async function cloud(t: { after: (f: () => void) => void }) {
  const masterKey = "ab".repeat(32), k = keysFor({ masterKey }).cluster, weg: string[] = [], loopt: string[] = [], st = { mis: null as null | ((v: Vraag) => unknown) };
  const gewoon = (v: Vraag) => {
    if (v.type === "status") return { role: "leader", members: [] };
    if (v.type === "clusterSummary") return { leader: true, nodes: [server("a"), server("b"), server("c"), server("w", "witness")].filter((n) => !weg.includes(n.id) || loopt.includes(n.id)), jobs: loopt.map(() => ({ type: "remove", status: "pending" })) };
    if (v.type === "adminJob") { assert.equal(v.job!.type, "remove"); weg.push(v.job!.params.nodeId); }
    if (v.type === "beheerStand") throw new Error("Onbekend bericht");
    return { ok: true };
  };
  const srv = http.createServer((q, s) => {
    const delen: Buffer[] = []; q.on("data", (d) => delen.push(d)); q.on("end", () => {
      const v = openMsg<Vraag>(k, Buffer.concat(delen));
      try { const u = sealMsg(k, st.mis?.(v) ?? gewoon(v)); s.writeHead(200); s.end(u); } catch (e) { s.writeHead(500); s.end((e as Error).message); }
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); t.after(() => { srv.closeAllConnections(); srv.close(); });
  const c = { masterKey, clusterPort: 1, stores: [], providers: {}, dns: [], image: {}, appEnv: {}, policy: { minDataNodes: 2, witnesses: 1, placement: [server("a"), server("b")] },
    console: { done: true, firstLaunch: { clusterUrl: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` }, dienst: { orderId: "o", serversAanpassen: true } } } as unknown as AdminConfig;
  return { c, weg, loopt, st, open: () => c.console.dienst!.serversAanpassen === true };
}

test("een kleiner pakket: alleen de server te veel gaat weg, en daarna is het klaar", async (t) => {
  const x = await cloud(t); await pasServersAan(x.c);
  assert.deepEqual(x.weg, ["c"], "de plek die niet in het nieuwe pakket zit"); assert.equal(x.open(), false);
  await pasServersAan(x.c); assert.deepEqual(x.weg, ["c"]);
});

for (const [naam, mis] of [
  ["de cloud zegt even niet welke servers er zijn", (v: Vraag) => { if (v.type === "clusterSummary") throw new Error("te druk"); }],
  ["de hoofdserver wisselt net", (v: Vraag) => (v.type === "clusterSummary" ? { leader: false, leaderId: "b" } : undefined)],
  ["de opdracht wordt niet aangenomen", (v: Vraag) => (v.type === "adminJob" ? { ok: false, error: "geen leider" } : undefined)],
] as const) test(`${naam}: de volgende keer gaat de server te veel alsnog weg`, async (t) => {
  const x = await cloud(t); x.st.mis = mis; await pasServersAan(x.c);
  assert.deepEqual(x.weg, []); assert.equal(x.open(), true, "het moet nog gebeuren");
  x.st.mis = null; await pasServersAan(x.c);
  assert.deepEqual(x.weg, ["c"]); assert.equal(x.open(), false);
});

test("een opdracht die nog loopt: wachten, anders gaat er een server te veel weg", async (t) => {
  // Twee servers te veel. De eerste opdracht komt aan, bij de tweede wisselt de hoofdserver.
  const x = await cloud(t); x.c.policy.minDataNodes = 1; x.st.mis = (v) => (v.type === "adminJob" && x.weg.length ? { ok: false, error: "geen leider" } : undefined);
  await pasServersAan(x.c); assert.deepEqual(x.weg, ["c"]); assert.equal(x.open(), true);
  x.st.mis = null; x.loopt.push("c"); await pasServersAan(x.c); assert.deepEqual(x.weg, ["c"], "nog niets nieuws"); assert.equal(x.open(), true);
  x.loopt.length = 0; await pasServersAan(x.c); assert.deepEqual(x.weg, ["c", "b"]); assert.equal(x.open(), false);
});
