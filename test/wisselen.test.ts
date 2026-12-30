/**
 * Wisselen tussen UpCloud en Scaleway (src/console/wissel.ts), met echte server-nodes als processen; alleen de aanbieders en
 * hun opslag zijn nagebootst. Overslaan met SKIP_CLUSTER=1.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { fakeServers } from "./helpers/fake-servers.js";
import { adminProof, BACKUP_ROUTE, recoverAdminConfig, saveAdminCopy } from "../src/cluster/admin.js";
import { makeStore } from "../src/cluster/stores.js";
import { api, freePort, waitFor } from "./helpers/cluster.js";

const root = path.resolve(import.meta.dirname, "..");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "wisselen-"));
process.env.DATA_DIR = path.join(base, "console");
const { mijnCloud } = await import("../src/console/mijncloud.js"), { openSleutel, SLEUTEL, extraConfig } = await import("../src/console/mijncloud-basis.js");
const WW = "een-heel-lang-wachtwoord";

test("mijn cloud: wisselen naar Scaleway en terug, en verder als UpCloud weg is", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  const upS3 = fakeS3(), scwS3 = fakeS3(), parijsS3 = fakeS3(), scw = fakeScaleway();
  const upUrl = `http://127.0.0.1:${await upS3.listening}`, scwUrl = `http://127.0.0.1:${await scwS3.listening}`, parijsUrl = `http://127.0.0.1:${await parijsS3.listening}`;
  const upc = fakeServers("up-tok", { bucket: (b) => upS3.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }), adres: "127.0.0.1" });
  upS3.st.mag = upc.mag; // een sleutel kan hier precies wat zijn beleid zegt
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;

  // Elke server die aan staat is een proces; uit is weg, met behoud van zijn schijf (map).
  const kinderen = new Map<string, ChildProcess>(), poorten = new Map<string, number>(), clusterPoort = new Map<string, number>(), scripts = new Map<string, string>();
  let meeste = 0;
  const start = async (id: string, ip: string, script: string) => {
    const env: Record<string, string> = Object.fromEntries([...script.matchAll(/^(NODE_ID|BOOTSTRAP_URL|JOIN_TOKEN)=(.*)$/gm)].map((m) => [m[1], m[2]]));
    const dir = path.join(base, id);
    fs.mkdirSync(dir, { recursive: true });
    if (!poorten.has(ip)) { poorten.set(ip, await freePort()); clusterPoort.set(ip, await freePort()); }
    const log = fs.openSync(path.join(dir, "log"), "a");
    kinderen.set(id, spawn(process.execPath, ["--import", "./scripts/ts.mjs", path.join(root, "src/main.ts")], {
      cwd: root, detached: true, stdio: ["ignore", log, log],
      env: { ...process.env, ...env, DATA_DIR: dir, HTTP_PORT: String(poorten.get(ip)), SMTP_PORT: String(await freePort()), CLUSTER_PORT: String(clusterPoort.get(ip)), CLUSTER_CONFIG: "", CLUSTER_FAST: "1", DISABLE_IMAP: "1" },
    }));
  };
  const stop = (id: string) => { try { process.kill(-kinderen.get(id)!.pid!, "SIGKILL"); } catch { /* al weg */ } kinderen.delete(id); };
  let bezig = false;
  const wachter = setInterval(async () => {
    if (bezig) return;
    bezig = true;
    const aan = new Map<string, [string, string]>();
    for (const s of upc.upc.values()) if (s.state !== "stopped") aan.set(s.uuid, [s.ip_addresses.ip_address[0].address, s.user_data]);
    for (const s of scw.st.servers) {
      if (s.user_data) scripts.set(s.id, s.user_data);
      if (s.state === "running" && scripts.has(s.id)) aan.set(s.id, [s.public_ips[0].address, scripts.get(s.id)!]);
    }
    for (const id of kinderen.keys()) if (!aan.has(id) && !(scw.st.servers.some((s) => s.id === id && s.state === "running"))) stop(id);
    for (const [id, [ip, script]] of aan) if (!kinderen.has(id)) await start(id, ip, script);
    meeste = Math.max(meeste, kinderen.size);
    bezig = false;
  }, 50);
  t.after(async () => {
    clearInterval(wachter);
    for (const id of [...kinderen.keys()]) stop(id);
    await upS3.close(); await scwS3.close(); await parijsS3.close(); await upc.close(); await scw.close();
    delete process.env.EIGEN_UPCLOUD_API; delete process.env.EIGEN_SCW_API;
    fs.rmSync(base, { recursive: true, force: true });
  });

  const regels: string[] = [];
  const url = (ip: string) => `http://127.0.0.1:${poorten.get(ip)}`;
  let dns = true;
  const o = {
    upcloudToken: "up-tok", wachtwoord: WW, domein: "mijn.vanes.nl", wachtMs: 200, maxWachtMs: 90_000, log: (s: string) => { regels.push(s); },
    opslagUrl: () => upUrl, backupUrl: scwUrl, tweedeUrl: parijsUrl, webserver: async () => true, backup: SCW, zoekAdres: async () => (dns ? [] : ["192.0.2.1"]),
    vraag: async (ip: string, _host: string, pad: string, body?: unknown, token?: string) => { if (!dns) throw new Error("geen certificaat"); return api(url(ip), pad, { method: body ? "POST" : "GET", body, token }); },
  };
  const upIp = () => [...upc.upc.values()][0].ip_addresses.ip_address[0].address as string;
  const inloggen = async (ip: string) => waitFor("inloggen", async () => { const r = await api(url(ip), "/api/login", { method: "POST", body: { password: WW } }).catch(() => null); return r?.status === 200 && (r.json.token as string); });
  const titels = async (ip: string) => ((await api(url(ip), `/api/events?from=${Date.now() - 864e5}&to=${Date.now() + 864e5}`, { token: await inloggen(ip) })).json as any[]).map((e) => e.title).sort();
  const afspraak = async (ip: string, title: string) => assert.equal((await api(url(ip), "/api/events", { method: "POST", token: await inloggen(ip), body: { title, start: Date.now(), end: Date.now() + 36e5 } })).status, 200);

  await assert.rejects(mijnCloud("naar-scaleway", { ...o, backup: undefined }), /SCALEWAY_ACCESS_KEY/);
  await assert.rejects(mijnCloud("naar-scaleway", o), /nog geen kopie/);
  await mijnCloud("opzetten", { ...o, webserver: async () => false });
  await mijnCloud("back-up", o);
  const eerste = upIp();
  await afspraak(eerste, "bij UpCloud");
  await waitFor("manifest bij Scaleway", () => [...scwS3.buckets.values()][0].objects.has("manifest.enc"));

  // Bij de nieuwe aanbieder is geen plek: je cloud start weer waar hij was, met alles erop.
  scw.st.vol = true;
  await assert.rejects(mijnCloud("naar-scaleway", o), /je cloud start weer bij UpCloud/);
  assert.deepEqual([scw.st.servers.length, scw.st.ips.length, upc.upc.size], [0, 0, 1]);
  assert.deepEqual(await titels(eerste), ["bij UpCloud"]);
  scw.st.vol = false;

  // Naar Scaleway: alles mee, nooit twee tegelijk aan, en geen sleutel van Scaleway op de server.
  meeste = 0;
  const r = await mijnCloud("naar-scaleway", o);
  assert.equal(r.draait, true);
  assert.deepEqual([...upc.upc.values()].map((s) => s.state), ["stopped"], "oude server bewaard, en uit");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(base, scw.st.servers[0].id, "cluster.json"), "utf8")).providers, {}, "zonder sleutels ruimt je cloud de oude server niet zelf op");
  assert.equal(meeste, 1, "nooit twee servers tegelijk aan");
  assert.equal(scw.st.servers.length, 1);
  assert.equal(scw.st.servers[0].commercial_type, "DEV1-S");
  assert.deepEqual(scw.st.servers[0].volumes[0], { id: scw.st.schijven[0], size: 25e9, volume_type: "sbs_volume" });
  assert.equal(scw.st.servers[0].user_data, null, "opstartscript gewist");
  assert.ok(!fs.readFileSync(path.join(base, scw.st.servers[0].id, "cluster.json"), "utf8").includes(SCW.secretKey));
  assert.deepEqual(await titels(r.ip!), ["bij UpCloud"]);
  await afspraak(r.ip!, "bij Scaleway");
  assert.equal((await mijnCloud("naar-scaleway", o)).ip, r.ip, "nog een keer doet niets");
  assert.deepEqual(await mijnCloud("status", o), { domein: "mijn.vanes.nl", draait: true, ip: r.ip });
  for (const actie of ["opzetten", "opnieuw", "vernieuwen", "back-up"] as const) await assert.rejects(mijnCloud(actie, o), /draait nu bij Scaleway/);
  assert.equal(upc.upc.size, 1, "geen tweede server ernaast");

  // Een te groot formaat wordt kleiner, met hetzelfde adres en alles erop.
  scw.st.servers[0].commercial_type = "DEV1-L";
  assert.equal((await mijnCloud("formaat", o)).ip, r.ip);
  assert.deepEqual([scw.st.servers[0].commercial_type, scw.st.servers[0].state], ["DEV1-S", "running"]);
  assert.deepEqual(await titels(r.ip!), ["bij Scaleway", "bij UpCloud"]);
  await mijnCloud("oude-server-weg", o);
  assert.deepEqual([upc.upc.size, scw.st.servers.length], [0, 1], "alleen de oude is weg");

  // Een tweede opslag in Parijs in plaats van die bij UpCloud: alles staat er, en bij UpCloud wordt niets gewist.
  const bak = [...scwS3.buckets.keys()][0], upVoor = [...upS3.buckets.get("mijn-cloud-gegevens")!.objects.keys()].length;
  const hoofd = openSleutel((await makeStore(extraConfig({ ...o, backup: SCW }, bak)).getBuffer(SLEUTEL))!, o), opslag = async () => (await recoverAdminConfig(hoofd, extraConfig({ ...o, backup: SCW }, bak))).stores.map((s) => s.name);
  const upNaam = (await opslag()).find((n) => n.startsWith("upcloud"))!;
  const los = (weg: string) => api(url(r.ip!), BACKUP_ROUTE, { method: "POST", body: { weg, proof: adminProof(hoofd, { weg }) } });
  assert.deepEqual((await los(upNaam)).json, { ok: false }, "nooit terug naar één opslagplaats");
  assert.equal((await api(url(r.ip!), BACKUP_ROUTE, { method: "POST", body: { weg: upNaam, proof: adminProof(hoofd, { weg: "iets" }) } })).status, 403);
  await mijnCloud("tweede-opslag", o);
  assert.deepEqual(await opslag(), ["scaleway-nl-ams-backup", "scaleway-fr-par-backup"]);
  const parijs = [...parijsS3.buckets.values()][0], db = (x: { objects: Map<string, unknown> }) => [...x.objects.keys()].filter((k) => k.startsWith("db/snapshots/")).length;
  assert.ok(db(parijs) > 0 && parijs.objects.has(SLEUTEL) && parijs.objects.has("admin-config.enc"));
  assert.ok(upS3.buckets.get("mijn-cloud-gegevens")!.objects.size >= upVoor);
  // Een kopie die je zelf bij een ander bedrijf hebt, blijft gekoppeld.
  parijsS3.buckets.set("elders", { lock: false, versioning: false, retentionDays: 0, objects: new Map() });
  const conf = await recoverAdminConfig(hoofd, extraConfig({ ...o, backup: SCW }, bak));
  const elders = { ...conf.stores[1], name: "ander-bedrijf", bucket: "elders" };
  assert.equal((await api(url(r.ip!), BACKUP_ROUTE, { method: "POST", body: { store: elders, proof: adminProof(hoofd, elders) } })).status, 200);
  await saveAdminCopy({ ...conf, stores: [...conf.stores, elders] });
  await mijnCloud("tweede-opslag", o);
  assert.deepEqual((await opslag()).sort(), ["ander-bedrijf", "scaleway-fr-par-backup", "scaleway-nl-ams-backup"]);
  assert.ok(JSON.parse(fs.readFileSync(path.join(base, scw.st.servers[0].id, "cluster.json"), "utf8")).stores.some((s: { name: string }) => s.name === "ander-bedrijf"));
  assert.deepEqual(await titels(r.ip!), ["bij Scaleway", "bij UpCloud"]);

  // Ook een kopie bij UpCloud, in een eigen bucket; 'tweede-opslag' laat die staan en nog eens verandert niets.
  await mijnCloud("kopie-upcloud", o);
  const bijUp = upS3.buckets.get("mijn-cloud-kopie")!;
  assert.ok(db(bijUp) > 0 && bijUp.objects.has(SLEUTEL) && bijUp.objects.has("admin-config.enc"));
  // Je cloud kan aan die kopie alleen iets toevoegen: de sleutel op je server kan er niets wissen, en oude versies blijven staan.
  const opServer = () => (JSON.parse(fs.readFileSync(path.join(base, scw.st.servers[0].id, "cluster.json"), "utf8")).stores as { name: string; accessKey: string; alleenToevoegen?: boolean }[]).find((x) => x.name === "upcloud-kopie")!, sl = opServer();
  assert.deepEqual([sl.alleenToevoegen, bijUp.versioning, upc.mag(sl.accessKey, "s3:PutObject", "mijn-cloud-kopie"), upc.mag(sl.accessKey, "s3:DeleteObject", "mijn-cloud-kopie"), upc.mag(sl.accessKey, "s3:DeleteObjectVersion", "mijn-cloud-kopie")], [true, true, true, false, false]);
  assert.ok(regels.some((x) => /alleen iets toevoegen, en niets wissen/.test(x)));
  await mijnCloud("kopie-upcloud", o); assert.equal(opServer().accessKey, sl.accessKey, "nog eens houdt dezelfde sleutel");
  await mijnCloud("tweede-opslag", o);
  assert.deepEqual((await opslag()).sort(), ["ander-bedrijf", "scaleway-fr-par-backup", "scaleway-nl-ams-backup", "upcloud-kopie"]);

  // De noodsleutel neemt het over van het wachtwoord. Alles hierna, ook terugkomen als UpCloud weg is, gaat zonder wachtwoord.
  const NOOD = "nood-sleutel-van-minstens-20", sleutelBij = async () => (await makeStore(extraConfig({ ...o, backup: SCW }, bak)).getBuffer(SLEUTEL))!;
  await assert.rejects(mijnCloud("noodsleutel-aan", o), /NOODSLEUTEL/);
  await assert.rejects(mijnCloud("noodsleutel-aan", { ...o, noodsleutel: "te-kort" }), /minstens 20/);
  await mijnCloud("noodsleutel-aan", { ...o, noodsleutel: NOOD });
  assert.equal(openSleutel(await sleutelBij(), { wachtwoord: "", noodsleutel: NOOD }), hoofd);
  assert.throws(() => openSleutel(bijUp.objects.get(SLEUTEL)!.at(-1)!.body, { wachtwoord: WW }), /past niet/, "ook bij de kopie opent het wachtwoord niets meer");
  await assert.rejects(mijnCloud("status", o), /past niet/);
  Object.assign(o, { wachtwoord: "", noodsleutel: NOOD });
  assert.equal((await mijnCloud("status", o)).draait, true);
  await assert.rejects(mijnCloud("pasje-aan", o), /één keer CLOUD_WACHTWOORD/);

  // Terug, terwijl de DNS-regel nog naar de oude plek wijst: je cloud draait en je krijgt te horen wat je moet doen.
  await assert.rejects(mijnCloud("naar-upcloud", { ...o, upcloudToken: "fout" }), /401/);
  assert.equal((await mijnCloud("status", o)).draait, true, "met een verkeerde sleutel verandert er niets");
  const terug = mijnCloud("naar-upcloud", o);
  await waitFor("server bij UpCloud", () => upc.upc.size === 1, 60_000);
  dns = false;
  assert.deepEqual(await terug, { domein: "mijn.vanes.nl", draait: false, wachtOpDns: true, ip: upIp() });
  dns = true;
  assert.ok(regels.some((x) => /Nu nog de DNS-regel/.test(x)));
  assert.deepEqual(scw.st.servers.map((s) => s.state), ["stopped"]);
  assert.equal((await mijnCloud("status", o)).ip, upIp(), "de oude server bij Scaleway telt niet mee");
  await mijnCloud("oude-server-weg", o);
  assert.deepEqual([scw.st.servers, scw.st.ips, scw.st.schijven], [[], [], []], "bij Scaleway blijft geen server, adres of schijf achter");
  assert.deepEqual(await titels(upIp()), ["bij Scaleway", "bij UpCloud"]);
  await afspraak(upIp(), "weer bij UpCloud");
  await mijnCloud("back-up", o);

  // Alles bij UpCloud weg, ook het account: verder bij Scaleway met de kopie daar.
  upc.upc.clear(); upc.diensten.clear(); upS3.buckets.clear();
  await waitFor("proces weg", () => kinderen.size === 0);
  const zonder = await mijnCloud("naar-scaleway", { ...o, upcloudToken: "opgeheven" });
  assert.equal(zonder.draait, true);
  assert.deepEqual(await titels(zonder.ip!), ["bij Scaleway", "bij UpCloud", "weer bij UpCloud"]);
  await afspraak(zonder.ip!, "zonder UpCloud");

  // En weer naar UpCloud met een nieuw account: daar komt nieuwe opslag, en alles wordt erheen gekopieerd.
  const nieuw = await mijnCloud("naar-upcloud", o);
  assert.deepEqual(await titels(nieuw.ip!), ["bij Scaleway", "bij UpCloud", "weer bij UpCloud", "zonder UpCloud"]);
  await waitFor("nieuwe opslag gevuld", () => [...upS3.buckets.get("mijn-cloud-gegevens")!.objects.keys()].some((k) => k.startsWith("db/snapshots/")), 60_000);
  assert.ok(!regels.join("\n").match(/11111111-2222|99999999-2222|SCWCLOUD|SCWEIGENAAR|nood-sleutel|vanes|198\.51|203\.0|eigen-cloud-backup-/), "logboek zonder adressen en sleutels");
});
