/** Een reserve een schone schijf geven op hetzelfde adres (src/cluster/zelfdeserver.ts en 'reserve-schone-schijf'). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { fakeServers } from "./helpers/fake-servers.js";
import { api, killAll, startFirstNode, waitFor, readDb, nodeDirs, servers } from "./helpers/cluster.js";
import { adminProof, BACKUP_ROUTE, clusterStatus, sendJob } from "../src/cluster/admin.js";
import { SCW, fakeScaleway } from "./helpers/fake-scaleway.js";
import { ScalewayProvider } from "../src/cluster/adapters/scaleway.js";
import { UpCloudProvider } from "../src/cluster/adapters/upcloud.js";
import { WACHT_OP_NIEUWE, zelfdeServer } from "../src/cluster/zelfdeserver.js";
import { makeStore } from "../src/cluster/stores.js";
import { schoneSchijf } from "../src/console/reserveschijf.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "schijf-"));

test("echt cluster: zelfde adres, schone schijf, alles terug, en de hoofdcloud werkt door", { skip: process.env.SKIP_CLUSTER === "1", timeout: 180_000 }, async (t) => {
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 2, witnesses: 1, autoReplaceAfterMin: 1440 });
  t.after(() => killAll(h));
  const url = `http://127.0.0.1:${h.first.http}`;
  const cfg = { ...h.cfg, seeds: [] } as any;
  // Wisselt de leider net tussen zoeken en vragen, dan komt er een antwoord zonder stand ({ leader: false }).
  const stand = async () => { const l = (await clusterStatus(cfg)).live as any; return l?.leader ? l : null; };
  const klaar = await waitFor("reserve en getuige", async () => { const l = await stand().catch(() => null); return l && l.nodes.filter((n: any) => n.status === "ready").length === 3 && !l.jobs.some((j: any) => ["pending", "running"].includes(j.status)) && l; }, 120_000, 500);
  const oud = klaar.nodes.find((n: any) => n.kind === "data" && n.id !== "n-first");
  const mapOud = nodeDirs(h)[oud.id], aantal = Object.keys(servers(h.base)).length;
  const { leaderUrl } = await clusterStatus(cfg), r = await sendJob(cfg, leaderUrl!, "move", { nodeId: oud.id, kind: "data", zelfde: true });
  assert.equal(r.ok, true, r.error);
  // Ook terwijl de reserve weg is antwoordt de hoofdcloud.
  let weg = 0;
  await waitFor("schone schijf", async () => {
    if ((await api(url, "/healthz").catch(() => null))?.status !== 200) weg++;
    const taak = (await stand().catch(() => null))?.jobs.find((j: any) => j.id === r.id);
    assert.notEqual(taak?.status, "failed", taak?.error); return taak?.status === "done";
  }, 90_000, 500);
  assert.equal(weg, 0);
  const na = (await waitFor("stand", () => stand().catch(() => null), 20_000)).nodes, nieuw = na.find((n: any) => n.kind === "data" && n.id !== "n-first" && n.status === "ready");
  assert.ok(nieuw && nieuw.id !== oud.id);
  assert.equal(nieuw.cluster_url ?? nieuw.clusterUrl, oud.cluster_url ?? oud.clusterUrl, "zelfde adres");
  assert.equal(Object.keys(servers(h.base)).length, aantal, "geen server erbij en geen weg");
  assert.ok(fs.existsSync(path.join(mapOud, "eigen-cloud.sqlite")), "de oude schijf staat er nog");
  const seq = (map: string) => readDb(map, (db) => db.prepare("SELECT COUNT(*) FROM cluster_jobs").pluck().get()) as number;
  await waitFor("de nieuwe is bij", () => seq(nodeDirs(h)[nieuw.id]) === seq(path.join(h.first.dir, "data")), 20_000);

  // De hoofdcloud zelf: de reserve neemt het eerst over en maakt de taak af.
  const hoofd = { id: nieuw.id }, leider = nieuw, leidt = async () => (await stand().catch(() => null))?.nodes.find((n: any) => n.isLeader)?.id;
  await waitFor("de nieuwe leidt", async () => (await leidt()) === nieuw.id || (await api(url, BACKUP_ROUTE, { method: "POST", body: { hoofd, proof: adminProof(cfg.masterKey, { hoofd }) } }).catch(() => null), false), 30_000, 2000);
  const r2 = await waitFor("opdracht", async () => { const x = await sendJob(cfg, (await clusterStatus(cfg)).leaderUrl!, "move", { nodeId: leider.id, kind: "data", zelfde: true }); return x.ok && x; }, 20_000);
  const na2 = await waitFor("hoofdcloud schoon", async () => {
    const l = await stand().catch(() => null), taak = l?.jobs.find((j: any) => j.id === r2.id);
    assert.notEqual(taak?.status, "failed", taak?.error); return taak?.status === "done" && l;
  }, 90_000, 500);
  assert.equal(na2.nodes.find((n: any) => n.id === leider.id)?.status ?? "removed", "removed"); assert.equal(na2.nodes.filter((n: any) => n.kind === "data" && n.status === "ready").length, 2);
});

test("lukt het niet, dan zit de oude schijf er weer in en doet de oude server weer mee", async (t) => {
  let weigert = true;
  const upc = fakeServers("tok", { vernieuwFaalt: () => weigert });
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
  t.after(async () => { await upc.close(); delete process.env.EIGEN_UPCLOUD_API; });
  const prov = new UpCloudProvider({ token: "tok", disk: "50" });
  const info = await prov.create({ cluster: "mijn-cloud", nodeId: "n-oud", kind: "data", region: "de-fra1", size: "1xCPU-2GB", userData: "x" }), schijf = await prov.schijf(info.serverId);
  const db = new Database(":memory:");
  db.exec("CREATE TABLE nodes (id TEXT PRIMARY KEY, name, kind, provider, region, size, status, join_token_hash, created, updated, server_id, ipv4, ipv6, country, cluster_url, api_url, monthly_cost)");
  db.prepare("INSERT INTO nodes (id, kind, provider, region, size, status, server_id, ipv4, cluster_url) VALUES ('n-oud', 'data', 'upcloud', 'de-fra1', 's', 'ready', ?, ?, 'http://x:7946')").run(info.serverId, info.ipv4);
  const store = makeStore({ name: "a", type: "fs", purpose: "backup", dir: path.join(base, "opslag") });
  const svc: any = { db, self: { id: "n-hoofd" }, stores: [store], provider: () => prov, event() {}, cfg: { cluster: "mijn-cloud", clusterPort: 7946, stores: [], dns: [], providers: {}, image: {}, appEnv: {}, policy: {} }, nodeConfig: () => ({}), bootstrapKey: () => Buffer.alloc(32, 1) };
  const status = () => Object.fromEntries((db.prepare("SELECT id, status FROM nodes").all() as any[]).map((n) => [n.id === "n-oud" ? "oud" : "nieuw", n.status]));
  const draai = async (id: string, s: any = {}, nu?: number): Promise<any> => {
    for (;;) {
      const r: any = await zelfdeServer(svc, { nodeId: "n-oud" }, s, id, async () => ({}), nu);
      if (r?.fail || r?.done || r?.state?.step === "wacht" && s.step !== "wacht") return r;
      s = r?.state ?? s; await new Promise((k) => setTimeout(k, 20));
    }
  };
  const wachtSnel = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((f: () => void, ms: number, ...a: []) => wachtSnel(f, Math.min(ms, 20), ...a)) as any);

  assert.match((await draai("j1")).fail, /oude schijf hoort er weer in/);
  assert.deepEqual(status(), { oud: "ready", nieuw: "failed" }); assert.equal(await prov.schijf(info.serverId), schijf);
  assert.equal(upc.upc.get(info.serverId)!.state, "started");

  db.exec("DELETE FROM nodes WHERE status = 'failed'"); weigert = false;
  const r = await draai("j2"), nieuw = await prov.schijf(info.serverId);
  assert.notEqual(nieuw, schijf); assert.deepEqual(status(), { oud: "removed", nieuw: "provisioning" });
  assert.equal(Number(upc.schijven.get(nieuw).size), 50, "de nieuwe schijf is even groot als de oude");
  assert.deepEqual(await prov.looseDisks("mijn-cloud oude schijf"), [schijf], "de oude is bewaard, met een naam");
  assert.equal(db.prepare("SELECT server_id FROM nodes WHERE status = 'provisioning'").pluck().get(), info.serverId);

  // Komt hij niet op tijd bij, dan gaat de oude terug.
  assert.match((await draai("j2", r.state, Date.now() + WACHT_OP_NIEUWE + 1000)).fail, /niet op tijd bij/);
  assert.deepEqual(status(), { oud: "ready", nieuw: "failed" }); assert.equal(await prov.schijf(info.serverId), schijf);
});

test("Scaleway: nieuwe server op hetzelfde adres, versleuteld, en de oude kan terug", async (t) => {
  const f = fakeScaleway();
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await f.listening}`;
  const echt = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((g: () => void, ms: number, ...a: []) => echt(g, Math.min(ms, 5), ...a)) as any);
  t.after(async () => { await f.close(); delete process.env.EIGEN_SCW_API; });
  const prov = new ScalewayProvider({ secretKey: SCW.secretKey, projectId: "proj-1", disk: "50" }), naam = "mijn-cloud oude schijf";
  const { serverId, ipv4 } = await prov.create({ cluster: "mijn-cloud", nodeId: "n-aaaaaa", kind: "data", region: "nl-ams-1", size: "DEV1-S", userData: "oud" }), schijf = await prov.schijf(serverId);
  const adres = async () => { const [, id] = (await prov.opAdres(serverId))!.split("/"); return f.st.servers.find((s) => s.id === id); };
  const lijst = async () => (await prov.list("mijn-cloud")).filter((s) => s.serverId.startsWith("nl-ams-1/"));
  const heel = async () => {
    assert.equal(await prov.opAdres(serverId), serverId); assert.equal(await prov.schijf(serverId), schijf);
    assert.equal(f.st.servers.length, 1); assert.equal(f.st.servers[0].state, "running"); assert.equal(f.st.schijven.length, 1); assert.deepEqual(await lijst(), [{ serverId, nodeId: "n-aaaaaa" }]);
  };
  f.st.adresWeigert = true; await assert.rejects(prov.rebuild(serverId, "n-bbbbbb", "nieuw")); await heel();
  f.st.vol = true; await assert.rejects(prov.rebuild(serverId, "n-bbbbbb", "nieuw")); f.st.vol = false; await heel();

  assert.equal(await prov.rebuild(serverId, "n-bbbbbb", "nieuw"), schijf);
  const n = await adres(); assert.equal(n.user_data, "nieuw"); assert.equal(n.state, "running"); assert.equal(n.volumes[0].size, 50e9); assert.equal(n.name, "mijn-cloud-n-bbbbbb");
  assert.equal(f.st.ips.length, 1); assert.equal(f.st.ips[0].address, ipv4); assert.match(n.slot ?? "", /^[0-9a-f]{64}$/, "de sleutel voor de versleutelde map staat klaar");
  assert.deepEqual((await lijst()).map((s) => s.nodeId), ["n-bbbbbb"], "de oude is geen vergeten server die de cloud opruimt");
  await prov.restoreDisk(serverId); await heel();

  await prov.rebuild(serverId, "n-cccccc", "nieuw"); const nieuw = (await prov.opAdres(serverId))!;
  await prov.naRebuild(serverId, naam); await prov.naRebuild(serverId, naam);
  assert.deepEqual(await lijst(), [{ serverId: nieuw, nodeId: "n-cccccc" }]); assert.deepEqual(await prov.looseDisks(naam), [schijf]); assert.equal(f.st.ips.length, 1);
  await prov.rebuild(nieuw, "n-dddddd", "weer"); assert.deepEqual((await lijst()).map((s) => s.nodeId), ["n-dddddd"], "nog een keer kan ook");
});

test("de knop: niets doen zolang iets niet klopt", async () => {
  const store = makeStore({ name: "b", type: "fs", purpose: "backup", dir: path.join(base, "knop") }), gedaan: any[] = [], nodes: any[] = [
    { id: "ams", kind: "data", status: "ready", isLeader: true, lastContact: 0 }, { id: "fra", kind: "data", status: "ready", lastContact: Date.now() }, { id: "hel", kind: "witness", status: "ready", lastContact: Date.now() }];
  const jobs: any[] = []; let features = ["users"], dns = false, los = ["x"], ts = 1e12;
  const o: any = {
    c: {}, stores: [store], nodeId: "fra", info: async () => ({ features }), dnsKlopt: async () => dns, losseSchijven: async () => los, log: () => {}, wachtMs: 5, maxWachtMs: 1000,
    met: { stand: async () => ({ leaderUrl: "http://ams", live: { nodes, jobs } }), opdracht: async (_c: unknown, _u: string, soort: string, params: any) => {
      gedaan.push([soort, params]);
      if (soort === "snapshot") await store.put(`db/snapshots/${"9".padStart(12, "0")}-1-${++ts}.snap`, Buffer.from("x")); else jobs.push({ id: "j", type: "move", status: "done" });
      return { ok: true, id: "j" };
    } },
  };
  await assert.rejects(schoneSchijf(o), /versie die dit niet kan/); features = ["schone-schijf"];
  await assert.rejects(schoneSchijf({ ...o, nodeId: "ams" }), /doet nu niet gewoon mee/);
  nodes[2].lastContact = 1; await assert.rejects(schoneSchijf(o), /Niet al je servers/); nodes[2].lastContact = Date.now();
  await assert.rejects(schoneSchijf(o), /DNS-regel/); dns = true;
  await assert.rejects(schoneSchijf(o), /nog een oude schijf/); los = [];
  assert.deepEqual(gedaan, []);
  await schoneSchijf(o);
  assert.deepEqual(gedaan.map((g) => g[0]), ["snapshot", "move"]); assert.deepEqual(gedaan[1][1], { nodeId: "fra", kind: "data", zelfde: true });
});
