/** Het scherm Versleuteling: niets mooier dan het is. Wat we niet weten heet onbekend, en quantumbestendig wordt gemeten. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "versleuteling-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "slot.test", MAIL_FROM: "rene@slot.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { kanQuantum, schijfVan } = await import("../src/zekerheid/versleuteling.js");

let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async () => (await app.inject({ url: "/api/versleuteling", headers: { authorization: `Bearer ${token}` } })).json();
before(async () => { app = await buildApp(); setPassword("vier losse woorden achterelkaar"); token = createToken(undefined, "test"); });
after(async () => { setClusterService(null as never); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een schijf heet alleen versleuteld als we het weten", () => {
  assert.equal(schijfVan("aws", null), "ja"); assert.equal(schijfVan("scaleway", 2, true), "eigen"); assert.equal(schijfVan("scaleway", 2), "nee"); assert.equal(schijfVan("hetzner", 2), "nee");
  assert.equal(schijfVan("upcloud", 2), "ja"); assert.equal(schijfVan("upcloud", 1), "nee", "van voor de versleutelde schijf");
  assert.equal(schijfVan("upcloud", undefined), "onbekend", "een oudere versie meldt het niet"); assert.equal(schijfVan("nieuw", 2), "onbekend"); assert.equal(schijfVan(null, 2), "onbekend");
});

test("bestand tegen quantumcomputers wordt gemeten: ja, nee, of we weten het niet", async () => {
  const key = path.join(tmp, "k.pem"), cert = path.join(tmp, "c.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
  const maak = (ecdhCurve: string) => new Promise<tls.Server>((r) => { const s = tls.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), ecdhCurve }, (c) => c.on("error", () => {}).end()); s.on("tlsClientError", () => {}); s.listen(0, "127.0.0.1", () => r(s)); });
  const poort = (s: net.Server) => (s.address() as AddressInfo).port, nieuw = await maak("X25519MLKEM768:X25519"), oud = await maak("X25519"), stil = net.createServer((c) => c.on("error", () => {}).resume()).listen(0, "127.0.0.1");
  await new Promise((r) => (stil.listening ? r(0) : stil.once("listening", r)));
  assert.equal(await kanQuantum("127.0.0.1", poort(nieuw), 5000, "localhost", fs.readFileSync(cert, "utf8")), true);
  assert.equal(await kanQuantum("127.0.0.1", poort(oud), 5000, "localhost", fs.readFileSync(cert, "utf8")), false);
  assert.equal(await kanQuantum("127.0.0.1", poort(nieuw), 5000, "localhost"), null, "een certificaat dat niet klopt: misschien praten we met een ander");
  assert.equal(await kanQuantum("127.0.0.1", poort(stil), 200, "localhost"), null, "geen antwoord is geen nee");
  const dicht = poort(stil); await new Promise((r) => stil.close(r)); assert.equal(await kanQuantum("127.0.0.1", dicht, 500, "localhost"), null);
  nieuw.close(); oud.close();
});

test("per server, zonder de scheidsrechter, en zonder adressen of sleutels", async () => {
  assert.deepEqual(await vraag(), { cluster: false, kluis: null, slot: true, streng: { mail: false, op: null, slotOp: null, wijzigen: true }, servers: [], opslag: 0, thuis: false, links: false, quantum: { app: null, opslag: null } });
  assert.equal((await app.inject({ url: "/api/versleuteling" })).statusCode, 401);
  const node = (id: string, kind: string, provider: string, region: string) => ({ id, kind, provider, region, country: "NL", status: "ready", ipv4: "192.0.2.7" });
  const nodes = [node("n-1", "data", "scaleway", "nl-ams-1"), node("w-1", "witness", "hetzner", "hel1"), node("n-2", "data", "upcloud", "de-fra1")];
  setClusterService({ db, self: { id: "n-1" }, storeProgress: new Map(), raft: { status: () => ({ leaderId: "n-1" }), peers: new Map() }, nodes: () => nodes, getSetting: (k: string) => (k === "node_info" ? JSON.stringify({ "n-2": { dicht: 2 } }) : undefined), cfg: { cluster: "c", dns: [], providers: {}, stores: [{ name: "geheime-naam", type: "fs", purpose: "backup" }] } } as never);
  const v = await vraag();
  assert.deepEqual(v.servers, [{ soort: "hoofd", stad: "Amsterdam", naam: "Scaleway", schijf: "nee" }, { soort: "reserve", stad: "Frankfurt", naam: "UpCloud", schijf: "ja" }]);
  assert.equal(v.opslag, 1); assert.deepEqual(v.quantum, { app: null, opslag: null }); assert.doesNotMatch(JSON.stringify(v), /192\.0|geheime-naam/);
});
