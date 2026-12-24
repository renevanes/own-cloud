/**
 * De server is weg, de computer met de console is weg. Met het blad met de herstelsleutel en de toegang tot één opslag komt alles
 * terug: elke mail, foto, afspraak, bestand, de kluis en de tweede persoon. Op de telefoon: HerstelTest in android/core/test.sh.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeS3 } from "./helpers/fake-s3.js";
import { freePort, waitFor } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "herstel-"));
Object.assign(process.env, { EIGEN_VAULT: path.join(base, "nieuw", "kluis.json"), CLUSTER_FAST: "1", DATA_DIR: path.join(base, "console") });
const { controleer, maakEnVerlies, nepHetzner } = await import("./helpers/herstel.js");
const { buildConsole } = await import("../src/console/server.js");

test("alles kwijt: terug met de herstelsleutel en alleen de reserveopslag", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async () => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, port = await freePort(), hz = await nepHetzner(path.join(base, "hetzner"), port, "hetzner-sleutel");
  process.env.EIGEN_HETZNER_API = hz.url;
  const app = await buildConsole();
  after(async () => { await app.close(); await hz.stop(); await s3.close(); fs.rmSync(base, { recursive: true, force: true }); });
  const opslag = (name: string, bucket: string, purpose: "replica" | "backup") => ({ name, bucket, purpose, type: "s3" as const, country: "NL", endpoint, region: "nl", accessKey: "sleutel", secretKey: "geheim" });
  for (const b of ["eigen-werk", "eigen-reserve", "iets-anders"]) await fetch(`${endpoint}/${b}`, { method: "PUT" });
  const v = await maakEnVerlies(path.join(base, "oud"), [opslag("werk", "eigen-werk", "replica"), opslag("reserve", "eigen-reserve", "backup")], {
    clusterPort: port, dns: [], providers: { hetzner: { token: "hetzner-sleutel" } }, policy: { placement: [{ provider: "hetzner", region: "fsn1", size: "cx23", country: "DE" }] } as never });

  s3.buckets.delete("eigen-werk"); // de aanbieder van de gewone opslag is er ook niet meer
  s3.st.ingetrokken.add("sleutel"); // en de sleutel van de reserve is ingetrokken; je maakte bij die aanbieder een nieuwe

  let cookie = "";
  const c = async (method: string, url: string, body?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { cookie } }); cookie = String(r.headers["set-cookie"] ?? cookie).split(";")[0]; return { status: r.statusCode, json: r.json(), text: r.body }; };
  // Overgetypt van papier: met hoofdletters, spaties en streepjes. De naam van de bucket weet je niet meer.
  const sleutel = v.cfg.masterKey!.toUpperCase().replace(/(.{8})/g, "$1 - "), { bucket: _, ...zonder } = { ...opslag("reserve", "", "backup"), accessKey: "nieuwe-sleutel" };
  const r = await c("POST", "/api/setup/recover", { masterKey: sleutel, passphrase: "een nieuwe wachtwoordzin", store: zonder }); assert.equal(r.status, 200, r.text);
  const w = await c("POST", "/api/wake"); assert.equal(w.status, 200, w.text);
  await waitFor("de nieuwe server neemt het over", async () => (await c("GET", "/api/status")).json.live?.leader, 60_000, 1000)
    .catch(async (e: Error) => { throw new Error(`${e.message}\n${JSON.stringify((await c("GET", "/api/status")).json)}\n${hz.log()}`); });
  assert.deepEqual(await controleer(v, hz.apiUrl, hz.data()), []);
  const live = (await c("GET", "/api/config")).json.stores.find((x: { name: string }) => x.name === "reserve"); assert.match(live.accessKey, /utel$/);
});
