/** Je cloud viel weg, ging ergens anders verder, en dan komt de oude terug: die mag nooit overnemen (src/cluster/opvolging.ts). */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { local } from "../src/cluster/adapters/local.js";
import { findLeader, probeCluster, provisionFirstNode, readManifest } from "../src/cluster/admin.js";
import { DEFAULT_POLICY, keysFor, type ClusterConfig } from "../src/cluster/config.js";
import { randomKeyHex, sealJson } from "../src/cluster/crypto.js";
import { begin, BRIEFJE, lees, magLeiden } from "../src/cluster/opvolging.js";
import { ClusterService } from "../src/cluster/service.js";
import { makeStore } from "../src/cluster/stores.js";
import { rpc } from "../src/cluster/transport.js";
import { hashPassword } from "../src/auth.js";
import { api, readDb, servers, waitFor } from "./helpers/cluster.js";

process.env.CLUSTER_FAST = "1";
const base = fs.mkdtempSync(path.join(os.tmpdir(), "opvolging-")), winkel = path.join(base, "winkel");
const c: ClusterConfig = {
  cluster: "opvolging", nodeId: "", kind: "data", masterKey: randomKeyHex(), clusterPort: 7946, advertise: { clusterUrl: "" }, seeds: [], domain: "test.nl",
  stores: [{ name: "een", type: "fs", purpose: "backup", country: "NL", dir: winkel }], providers: { local: { baseDir: path.join(base, "servers") } }, dns: [{ type: "file", name: "dns", file: path.join(base, "dns.json") }],
  image: {}, appEnv: { MAIL_DOMAINS: "test.nl", MAIL_FROM: "ik@test.nl", HOSTNAME_FQDN: "mail.test.nl" },
  policy: { ...DEFAULT_POLICY, minDataNodes: 1, witnesses: 0, segmentEverySec: 1, drillEveryDays: 999, placement: [{ provider: "local", region: "ams", size: "s", country: "NL" }] },
};
const keys = keysFor(c), pid = (id: string) => Object.values(servers(base)).find((s) => s.nodeId === id)!.pid;
after(() => { for (const s of Object.values(servers(base))) try { process.kill(-s.pid, "SIGKILL"); } catch { /* al weg */ } fs.rmSync(base, { recursive: true, force: true }); });
const stand = (url: string) => rpc<any>(keys.cluster, url, { type: "status" }, 2000);
const leidt = (url: string) => waitFor("de server leidt", async () => { const s = await stand(url); return s.role === "leader" && s.leaseUntil > Date.now(); });
const inloggen = async (url: string) => (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: "een-lang-wachtwoord" } }); return r.status === 200 && r; })).json.token as string;
const notities = async (url: string, token: string) => (await api(url, "/api/notities", { token })).json.items.map((n: { titel: string }) => n.titel).sort();

test("een oude cloud die terugkomt gaat op slot, en blijft dat na een herstart", { timeout: 180_000 }, async () => {
  const oud = await provisionFirstNode(c, { provider: "local", region: "ams", size: "s", initialSettings: { password_hash: hashPassword("een-lang-wachtwoord"), setup_done: "1" } });
  await leidt(oud.clusterUrl); const a = oud.info.apiUrl!, tokenA = await inloggen(a);
  assert.equal((await api(a, "/api/notities", { method: "POST", token: tokenA, body: { titel: "Van voor de ramp", tekst: "x" } })).status, 200);
  const m = await waitFor("de stand in de opslag", async () => readManifest(c));

  // De aanbieder valt weg: de server draait nog, maar niemand kan erbij en hij kan nergens bij.
  process.kill(-pid(oud.nodeId), "SIGSTOP");
  const nieuw = await provisionFirstNode(c, { provider: "local", region: "fra", size: "s", term: m.term + 1, oudBewaren: true });
  await leidt(nieuw.clusterUrl); const b = nieuw.info.apiUrl!, tokenB = await inloggen(b);
  assert.equal((await api(b, "/api/notities", { method: "POST", token: tokenB, body: { titel: "Van na de ramp", tekst: "y" } })).status, 200);
  assert.deepEqual(await notities(b, tokenB), ["Van na de ramp", "Van voor de ramp"]);

  process.kill(-pid(oud.nodeId), "SIGCONT");
  await waitFor("de oude gaat op slot", async () => (await stand(oud.clusterUrl)).opgevolgd === true);
  const nee = await api(a, "/api/notities", { method: "POST", token: tokenA, body: { titel: "Op de verkeerde plek", tekst: "z" } });
  assert.equal(nee.status, 503); assert.match(nee.json.error, /andere plek/);
  assert.equal((await findLeader(c, [oud.clusterUrl, nieuw.clusterUrl]))!.url, nieuw.clusterUrl);
  assert.deepEqual(await probeCluster(c, { ...m, nodes: [{ id: oud.nodeId, kind: "data", provider: "local", region: null, country: null, ipv4: null, clusterUrl: oud.clusterUrl, status: "ready" }] }), [], "een oude server telt niet als een cloud die wakker is");

  // Ook na opnieuw starten, en ook als hij zijn gegevens weer uit de opslag haalt.
  await local.servers!.create(c.providers.local).restart!(oud.info.serverId);
  await waitFor("na een herstart weer op slot", async () => (await stand(oud.clusterUrl)).opgevolgd === true);
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal((await stand(nieuw.clusterUrl)).opgevolgd, undefined); assert.deepEqual(await notities(b, tokenB), ["Van na de ramp", "Van voor de ramp"]);
  // De oude server is niet weggegooid: dat beslist de eigenaar.
  const bewaard = readDb(path.join(Object.values(servers(base)).find((s) => s.nodeId === nieuw.nodeId)!.dir, "data"), (db) => JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'oude_servers'").pluck().get() as string));
  assert.deepEqual(bewaard.map((x: { id: string }) => x.id), [oud.nodeId]);
});

/** Net genoeg van een cloud om de regels los na te gaan. */
function nep(naam: string, opvolging?: number) {
  const map = fs.mkdtempSync(path.join(base, `${naam}-`)), raft = { opgevolgd: false, opSlot() { this.opgevolgd = true; } };
  return { dataDir: map, cfg: { opvolging }, keys, raft, self: { id: naam }, stores: ["x", "y"].map((n) => makeStore({ name: n, type: "fs", purpose: "backup", country: "NL", dir: path.join(base, `los-${n}`) })) } as unknown as ClusterService;
}
test("de regels: wie later begon gaat voor, en geen antwoord zet niets stil", async () => {
  const een = nep("een"); assert.equal(await magLeiden(een), true, "een cloud van vroeger, zonder briefje");
  assert.equal(await begin(een), true); const l = await lees(een.stores, keys.manifest!); assert.deepEqual([l.laatste!.nr, l.laatste!.node, l.zonder.length], [een.cfg.opvolging, "een", 0]);
  const twee = nep("twee"); await begin(twee); assert.ok(twee.cfg.opvolging! > een.cfg.opvolging!); assert.equal(await magLeiden(een), false); assert.equal(await magLeiden(twee), true);
  // Twee keer gestart: de eerste, die er langer over deed, geeft voorrang.
  assert.equal(await begin(nep("traag", een.cfg.opvolging! + 0.5)), false);
  // Een opslag die het briefje mist krijgt het alsnog.
  await twee.stores[1].delete(BRIEFJE); await magLeiden(twee); assert.equal((await lees([twee.stores[1]], keys.manifest!)).laatste!.nr, twee.cfg.opvolging);
  // Geen enkele opslag antwoordt: een cloud die gewoon draait gaat door, een die al op slot ging blijft op slot.
  const weg = [{ name: "weg", getBuffer: async () => { throw new Error("storing"); }, put: async () => { throw new Error("storing"); } }] as unknown as ClusterService["stores"];
  twee.stores = weg; assert.equal(await magLeiden(twee), true);
  const later = nep("een", een.cfg.opvolging); fs.copyFileSync(path.join(een.dataDir, "opgevolgd.json"), path.join(later.dataDir, "opgevolgd.json")); later.stores = weg; assert.equal(await magLeiden(later), false);
  // Rommel telt niet als briefje.
  const drie = nep("drie", 5); drie.stores = drie.stores.slice(0, 1); await drie.stores[0].put(BRIEFJE, sealJson(Buffer.alloc(32, 7), { nr: Date.now() * 2, node: "x" }, "opvolging")); assert.equal(await magLeiden(drie), true);
});

test("een oude server blijft staan tot de eigenaar beslist, een vergeten server niet", async () => {
  const weg: string[] = [], svc = {
    cfg: { providers: { local: {} }, cluster: "x" }, nodes: () => [], db: { prepare: () => ({ get: () => undefined }) }, event: () => {}, getSetting: (k: string) => (k === "oude_servers" ? JSON.stringify([{ id: "n-oud" }]) : undefined),
    provider: () => ({ list: async () => [{ serverId: "1", nodeId: "n-oud" }, { serverId: "2", nodeId: "n-vergeten" }], destroy: async (id: string) => { weg.push(id); } }),
  };
  await (ClusterService.prototype as unknown as { cleanupZombies(): Promise<void> }).cleanupZombies.call(svc as never); assert.deepEqual(weg, ["2"]);
});

test("een opslag die erbij komt terwijl de stand wordt weggeschreven krijgt hem meteen daarna", async () => {
  const kreeg: string[] = [], svc = { manifestDirty: true, keys, manifest: () => ({}), due: () => false, stores: [] as unknown[] };
  const winkel = (name: string, tijdens?: () => void, stuk = false) => ({ name, purpose: "backup", put: async () => { tijdens?.(); if (stuk) throw new Error("storing"); kreeg.push(name); } });
  svc.stores = [winkel("een", () => { svc.stores = [...svc.stores.slice(0, 1), winkel("twee")]; svc.manifestDirty = true; })];
  const schrijf = () => ClusterService.prototype.writeManifest.call(svc as never);
  await schrijf(); assert.deepEqual([kreeg, svc.manifestDirty], [["een"], true]); svc.stores = [winkel("een"), winkel("twee")];
  await schrijf(); assert.deepEqual([kreeg, svc.manifestDirty], [["een", "een", "twee"], false]);
  svc.manifestDirty = true; svc.stores = [winkel("weg", undefined, true)]; await schrijf(); assert.equal(svc.manifestDirty, true, "nergens gelukt: straks opnieuw");
});
