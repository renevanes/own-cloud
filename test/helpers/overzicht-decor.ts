/**
 * Decor voor het overzicht van de console: een nep-opslag met het manifest van een cloud erin, en één nep-server die als leider antwoordt.
 * `cloudUit()` haalt de server weg; de opslag blijft, zoals bij een echte storing.
 */
import http from "node:http";
import { keysFor } from "../../src/cluster/config.js";
import { sealJson } from "../../src/cluster/crypto.js";
import { openMsg, sealMsg } from "../../src/cluster/transport.js";
import type { AdminConfig } from "../../src/console/vault.js";
import { fakeS3 } from "./fake-s3.js";

export async function overzichtDecor() {
  const s3 = fakeS3(), s3poort = await s3.listening, masterKey = "a1".repeat(32), k = keysFor({ masterKey });
  const nodes = [
    { id: "n-1", kind: "data", provider: "scaleway", region: "nl-ams-1", country: "NL", status: "ready", size: "DEV1-S", monthly_cost: 9.5 },
    { id: "n-2", kind: "data", provider: "upcloud", region: "de-fra1", country: "DE", status: "ready", size: "1xCPU-1GB", monthly_cost: null },
  ];
  const vragen: string[] = [];
  const leider = http.createServer((req, res) => {
    const d: Buffer[] = [];
    req.on("data", (x) => d.push(x)).on("end", () => {
      const m = openMsg<{ type: string }>(k.cluster, Buffer.concat(d));
      vragen.push(m.type);
      res.end(sealMsg(k.cluster, m.type === "status" ? { role: "leader", leaderId: "n-1", members: [] } : { leader: "n-1", sleeping: false, nodes, naam: "Café Wolk ☁" }));
    });
  });
  const poort = await new Promise<number>((r) => leider.listen(0, "127.0.0.1", () => r((leider.address() as { port: number }).port)));
  const clusterUrl = `http://127.0.0.1:${poort}`;
  const manifest = (state: "awake" | "asleep", updated = 1_790_000_000_000) => {
    const m = { cluster: "proef", state, term: 3, lastSeq: 42, updated, leader: "n-1", nodes: nodes.map((n) => ({ ...n, ipv4: "127.0.0.1", clusterUrl })), topology: nodes.map((n) => ({ kind: n.kind, provider: n.provider, region: n.region, size: n.size })) };
    s3.buckets.set("proef", { lock: false, versioning: false, retentionDays: 0, objects: new Map([["manifest.enc", sealJson(k.manifest!, m, "manifest")], ["blobs/één foto (1).jpg", Buffer.alloc(300_000)]].map(([n, body]) => [n as string, [{ id: "null", body: body as Buffer, lockedUntil: 0 }]])) });
  };
  manifest("awake");
  const config = {
    cluster: "proef", nodeId: "beheer", kind: "data", masterKey, clusterPort: 7946, advertise: { clusterUrl: "" }, seeds: [], domain: "proef.test", providers: {}, dns: [],
    stores: [{ name: "scaleway-nl-ams", type: "s3", purpose: "replica", country: "NL", endpoint: `http://127.0.0.1:${s3poort}`, region: "nl-ams", bucket: "proef", accessKey: "SCWPROEF", secretKey: "geheim-van-de-proef" }],
    appEnv: { MAIL_FROM: "rene@proef.test" }, policy: { minDataNodes: 2, witnesses: 0, placement: [] },
    console: { step: "klaar", done: true, keyConfirmed: true, budget: 12, catalog: { upcloud: { "de-fra1": { data: { size: "1xCPU-1GB", monthly: 7 } } } } },
  } as unknown as AdminConfig;
  let uit = false;
  const cloudUit = () => new Promise<void>((r) => { if (uit) return r(); uit = true; leider.closeAllConnections(); leider.close(() => r()); });
  return { config, manifest, vragen, s3, poorten: [s3poort, poort], cloudUit, close: async () => { await cloudUit(); await s3.close(); } };
}
