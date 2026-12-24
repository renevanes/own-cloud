/**
 * Decor voor HerstelTest (Java): een echte cloud met van alles erin is verdwenen; de app op een andere telefoon moet hem terughalen.
 * Gebruik: MOTO_URL=… npx tsx scripts/android-herstel.ts <info.json>
 * Schrijft {masterKey, endpoint, hetzner, controle} zodra alles kwijt is. GET <controle> vergelijkt de nieuwe server met de oude en geeft
 * {fouten:[…]}. Draait tot SIGTERM/SIGINT en ruimt dan alles op.
 */
process.env.CLUSTER_FAST = "1";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { freePort } from "../test/helpers/cluster.js";
import { controleer, maakEnVerlies, nepHetzner } from "../test/helpers/herstel.js";
import { makeStore, type S3Store } from "../src/cluster/stores.js";

const info = path.resolve(process.argv[2] ?? "herstel-info.json"), endpoint = process.env.MOTO_URL!, base = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-herstel-"));
const port = await freePort(), hz = await nepHetzner(path.join(base, "hetzner"), port, "hetzner-sleutel");
const stop = async (code: number) => { await hz.stop().catch(() => {}); fs.rmSync(base, { recursive: true, force: true }); process.exit(code); };
process.on("SIGTERM", () => void stop(0)); process.on("SIGINT", () => void stop(0));

try {
  const opslag = (name: string, bucket: string, purpose: "replica" | "backup") => ({ name, bucket, purpose, type: "s3" as const, country: "NL", endpoint, region: "us-east-1", accessKey: "HERSTELSLEUTEL", secretKey: "geheim" });
  const stores = [opslag("werk", "herstel-werk", "replica"), opslag("reserve", "herstel-reserve", "backup")];
  for (const s of stores) await (makeStore(s) as S3Store).createBucket(false);
  const v = await maakEnVerlies(path.join(base, "oud"), stores, { clusterPort: port, dns: [], providers: { hetzner: { token: "hetzner-sleutel" } }, policy: { placement: [{ provider: "hetzner", region: "fsn1", size: "cx23", country: "DE" }] } as never });
  const server = http.createServer(async (_req, res) => {
    const fouten = await controleer(v, hz.apiUrl, hz.data()).catch((e: Error) => [`${e.message}\n${hz.log()}`]);
    res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ fouten, regels: Object.values(v.voor.tabellen).reduce((n, t) => n + t.length, 0), bestanden: Object.keys(v.voor.bestanden).length }));
  }).listen(0, "127.0.0.1", () => fs.writeFileSync(info, JSON.stringify({ masterKey: v.cfg.masterKey, endpoint, hetzner: hz.url, controle: `http://127.0.0.1:${(server.address() as { port: number }).port}/` })));
} catch (e) { console.error(e); await stop(1); }
