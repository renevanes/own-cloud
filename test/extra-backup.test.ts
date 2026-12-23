/**
 * Extra back-up en hersteltest van "Mijn cloud", met een echte server-node en de echte herstelproef als processen;
 * alleen UpCloud en de twee opslagplaatsen zijn nagebootst. Overslaan met SKIP_CLUSTER=1.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { BACKUP_ROUTE } from "../src/cluster/admin.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeServers } from "./helpers/fake-servers.js";
import { api, freePort, waitFor } from "./helpers/cluster.js";

const root = path.resolve(import.meta.dirname, "..");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "extra-backup-"));
process.env.DATA_DIR = path.join(base, "console");
const { mijnCloud } = await import("../src/console/mijncloud.js");
const WW = "een-heel-lang-wachtwoord";
const SCW = { accessKey: "SCWEIGENAAR000000000", secretKey: "11111111-2222-3333-4444-555555555555" };

/** Alleen wat de extra back-up gebruikt van de API van Scaleway. */
function fakeScaleway() {
  const st = { apps: [] as any[], policies: [] as any[], keys: [] as any[], weiger: false };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const u = new URL(req.url!, "http://x"), p = u.pathname, b = raw ? JSON.parse(raw) : {};
      const uit = (s: number, j: unknown) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
      if (req.headers["x-auth-token"] !== SCW.secretKey) return uit(401, {});
      if (p === `/iam/v1alpha1/api-keys/${SCW.accessKey}`) return uit(200, { access_key: SCW.accessKey, default_project_id: "proj-1" });
      if (p === "/account/v3/projects/proj-1") return uit(200, { id: "proj-1", organization_id: "org-1" });
      if (st.weiger) return uit(403, { message: "insufficient permissions" });
      if (p === "/iam/v1alpha1/applications") { if (req.method === "GET") return uit(200, { applications: st.apps }); const x = { id: "app-1", ...b }; st.apps.push(x); return uit(200, x); }
      if (p === "/iam/v1alpha1/policies") { if (req.method === "GET") return uit(200, { policies: st.policies }); const x = { id: "pol-1", ...b }; st.policies.push(x); return uit(200, x); }
      if (p === "/iam/v1alpha1/api-keys") {
        if (req.method === "GET") return uit(200, { api_keys: st.keys });
        const x = { access_key: `SCWCLOUD${String(st.keys.length + 1).padStart(12, "0")}`, secret_key: "99999999-2222-3333-4444-555555555555", ...b }; st.keys.push(x); return uit(200, x);
      }
      const m = /^\/iam\/v1alpha1\/api-keys\/(.+)$/.exec(p);
      if (m && req.method === "DELETE") { st.keys = st.keys.filter((k) => k.access_key !== m[1]); res.writeHead(204); return res.end(); }
      return uit(404, {});
    });
  });
  const listening = new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
  return { st, listening, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("mijn cloud: extra back-up, hersteltest en terugkomen zonder UpCloud", { skip: process.env.SKIP_CLUSTER === "1", timeout: 240_000 }, async (t) => {
  const upS3 = fakeS3(), scw = fakeS3();
  const upUrl = `http://127.0.0.1:${await upS3.listening}`, scwUrl = `http://127.0.0.1:${await scw.listening}`;
  const upc = fakeServers("up-tok", { bucket: (b) => upS3.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }) });
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;

  const iam = fakeScaleway();
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await iam.listening}`;

  // Doet wat het opstartscript op een echte server doet: elke nieuwe server wordt een proces met de links uit de user-data.
  const kinderen = new Map<string, ChildProcess>();
  const poorten = new Map<string, number>();
  const start = async (s: any) => {
    const env: Record<string, string> = Object.fromEntries([...s.user_data.matchAll(/^(NODE_ID|BOOTSTRAP_URL|JOIN_TOKEN|PROEF_URL|PROEF_TOKEN)=(.*)$/gm)].map((m) => [m[1], m[2]]));
    const http = await freePort();
    poorten.set(s.ip_addresses.ip_address[0].address, http);
    const dir = path.join(base, s.uuid), proef = !!env.PROEF_URL;
    fs.mkdirSync(dir);
    const log = fs.openSync(path.join(dir, "log"), "a");
    kinderen.set(s.uuid, spawn(process.execPath, ["--import", "tsx", path.join(root, proef ? "src/cluster/herstelproef.ts" : "src/main.ts")], {
      cwd: root, detached: true, stdio: ["ignore", log, log],
      env: { ...process.env, ...env, DATA_DIR: dir, HTTP_PORT: String(http), SMTP_PORT: String(await freePort()), CLUSTER_PORT: String(await freePort()), CLUSTER_CONFIG: "", CLUSTER_FAST: "1", DISABLE_IMAP: "1" },
    }));
  };
  const stop = (uuid: string) => { try { process.kill(-kinderen.get(uuid)!.pid!, "SIGKILL"); } catch { /* al weg */ } };
  const wachter = setInterval(() => {
    for (const s of upc.upc.values()) if (!s.gestart) { s.gestart = true; void start(s); }
  }, 100);
  t.after(async () => {
    clearInterval(wachter);
    for (const id of kinderen.keys()) stop(id);
    await upS3.close(); await scw.close(); await upc.close(); await iam.close();
    delete process.env.EIGEN_UPCLOUD_API; delete process.env.EIGEN_SCW_API;
    fs.rmSync(base, { recursive: true, force: true });
  });

  const regels: string[] = [];
  const url = (ip: string) => `http://127.0.0.1:${poorten.get(ip)}`;
  const o = {
    upcloudToken: "up-tok", wachtwoord: WW, domein: "mijn.vanes.nl", wachtMs: 200, maxWachtMs: 90_000, log: (s: string) => { regels.push(s); },
    opslagUrl: () => upUrl, backupUrl: scwUrl, webserver: async () => false,
    vraag: async (ip: string, _host: string, pad: string, body?: unknown, token?: string) => api(url(ip), pad, { method: body ? "POST" : "GET", body, token }),
  };
  const met = { ...o, backup: SCW };
  const cloud = () => { const s = [...upc.upc.values()].find((x) => x.labels.label.some((l: any) => l.value === "mijn-cloud")); return { uuid: s.uuid as string, url: url(s.ip_addresses.ip_address[0].address) }; };

  await assert.rejects(mijnCloud("hersteltest", met).then((r) => { if (!r.draait) throw new Error("geen cloud"); }), /geen cloud/);
  assert.equal((await mijnCloud("opzetten", o)).draait, true);

  // Bestanden van vóór de extra back-up, waarvan één te groot voor het geheugen (gaat via de schijf).
  const token = (await api(cloud().url, "/api/login", { method: "POST", body: { password: WW } })).json.token;
  const ruis = (w: number) => sharp(crypto.randomBytes(w * w * 3), { raw: { width: w, height: w, channels: 3 } }).png().toBuffer();
  const fotos = [await ruis(40), await ruis(1900)];
  assert.ok(fotos[1].length > 8 * 1024 * 1024);
  for (const [i, f] of fotos.entries()) {
    const form = new FormData(); form.append("file", new Blob([new Uint8Array(f)], { type: "image/png" }), `foto${i}.png`);
    const r = await fetch(`${cloud().url}/api/photos/upload`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
    assert.equal(r.status, 200, await r.text());
  }
  const namen = async (u: string, tok: string) => { const j = (await api(u, "/api/photos", { token: tok })).json; return (j.photos ?? j).map((p: any) => p.sha256 ?? p.filename ?? p.id).sort(); };
  let voor = await namen(cloud().url, token);
  assert.equal(voor.length, 2);

  await assert.rejects(mijnCloud("back-up", o), /SCALEWAY_ACCESS_KEY/);
  await assert.rejects(mijnCloud("hersteltest", o), /Kies eerst 'back-up'/);

  // De route is alleen voor wie de hoofdsleutel heeft; ingelogd zijn is niet genoeg.
  const vals = { name: "x", type: "s3", purpose: "backup", endpoint: "https://boef.example", bucket: "b", accessKey: "a", secretKey: "s" };
  for (const proof of [undefined, { ts: Date.now(), mac: "00".repeat(32) }]) assert.equal((await api(cloud().url, BACKUP_ROUTE, { method: "POST", token, body: { store: vals, proof } })).status, 403);

  await mijnCloud("back-up", met);
  assert.match(regels.at(-1)!, /Alles staat nu ook in de extra back-up/);
  const [bucketNaam, bucket] = [...scw.buckets][0];
  assert.match(bucketNaam, /^eigen-cloud-backup-[0-9a-f]{12}$/);
  assert.deepEqual([bucket.lock, bucket.versioning, bucket.retentionDays], [true, true, 30]);
  const keys = [...bucket.objects.keys()];
  for (const nodig of [/^db\/snapshots\//, /^blobs\//, /^admin-config\.enc$/, /^beheer\/sleutel\.json$/]) assert.ok(keys.some((k) => nodig.test(k)), String(nodig));
  assert.equal(fs.readdirSync(path.join(base, cloud().uuid, "tmp")).filter((f) => f.startsWith("put-")).length, 0, "tijdelijke bestanden opgeruimd");
  await mijnCloud("back-up", met);
  assert.equal(scw.buckets.size, 1, "nog een keer: zelfde plek");
  // De cloud krijgt een eigen sleutel zonder wisrecht, nooit die van de eigenaar.
  assert.equal(iam.st.keys.length, 1, "nog een keer: zelfde sleutel");
  assert.deepEqual(iam.st.policies[0].rules, [{ permission_set_names: ["ObjectStorageReadOnly", "ObjectStorageObjectsWrite"], project_ids: ["proj-1"] }]);
  const opServer = fs.readFileSync(path.join(base, cloud().uuid, "cluster.json"), "utf8");
  assert.ok(opServer.includes(iam.st.keys[0].access_key) && !opServer.includes(SCW.secretKey));
  await waitFor("manifest in de extra back-up", () => bucket.objects.has("manifest.enc"));
  await mijnCloud("status", met);
  assert.ok(regels.some((r) => /Extra back-up bij Scaleway: /.test(r)));

  // Scaleway hangt of weigert: opslaan blijft snel, en nieuwe bestanden komen gewoon bij UpCloud.
  const upBucket = () => upS3.buckets.get("mijn-cloud-gegevens")!;
  const blobs = (b: { objects: Map<string, unknown> }) => [...b.objects.keys()].filter((k) => k.startsWith("blobs/")).length;
  const uploadFoto = async (i: number) => {
    const form = new FormData(); form.append("file", new Blob([new Uint8Array(await ruis(20 + i))], { type: "image/png" }), `storing${i}.png`);
    assert.equal((await fetch(`${cloud().url}/api/photos/upload`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form })).status, 200);
  };
  const nu = Date.now(), blobsVoor = blobs(upBucket());
  scw.st.hangt = true;
  const t0 = Date.now();
  assert.equal((await api(cloud().url, "/api/events", { method: "POST", token, body: { title: "Tijdens storing", start: nu, end: nu + 36e5 } })).status, 200);
  assert.ok(Date.now() - t0 < 4000, "opslaan wacht niet op een hangende back-up");
  scw.st.hangt = false;
  scw.buckets.delete(bucketNaam);
  for (let i = 0; i < 24; i++) await uploadFoto(i); // meer dan er in één keer worden verstuurd
  await waitFor("nieuwe foto's bij UpCloud", () => blobs(upBucket()) >= blobsVoor + 24, 30_000);
  scw.buckets.set(bucketNaam, bucket);
  await waitFor("extra back-up haalt de storing in", () => blobs(bucket) === blobs(upBucket()), 60_000);
  await mijnCloud("back-up", met);
  voor = await namen(cloud().url, token);

  // Terughalen op een tijdelijke server; de echte server blijft staan.
  const echt = cloud().uuid;
  await mijnCloud("hersteltest", met);
  assert.ok(regels.some((r) => /De teruggehaalde cloud start, en je mail/.test(r)), regels.join("\n"));
  assert.deepEqual([...upc.upc.keys()], [echt]);
  assert.ok(![...upS3.buckets.get("mijn-cloud-gegevens")!.objects.keys()].some((k) => k.startsWith("proef/")), "opdracht en uitkomst opgeruimd");
  assert.equal((await api(cloud().url, "/healthz")).status, 200);

  // Een bestand dat in de back-up ontbreekt, komt aan het licht.
  const blob = keys.find((k) => k.startsWith("blobs/") && !k.includes("thumb"))!, bewaard = bucket.objects.get(blob)!;
  bucket.objects.delete(blob);
  await assert.rejects(mijnCloud("hersteltest", met), /er ontbreken bestanden/);
  assert.deepEqual([...upc.upc.keys()], [echt], "ook na een fout is de tijdelijke server weg");
  bucket.objects.set(blob, bewaard);

  // Alles bij UpCloud weg: opzetten haalt je cloud terug uit de extra back-up in plaats van leeg te beginnen.
  stop(echt);
  upc.upc.clear(); upc.diensten.clear(); upS3.buckets.clear();
  await assert.rejects(mijnCloud("opzetten", { ...met, wachtwoord: "een-ander-lang-wachtwoord" }), /past niet bij je bestaande cloud/);
  assert.equal(upc.upc.size, 0);
  assert.equal((await mijnCloud("opzetten", met)).draait, true);
  assert.ok(regels.some((r) => /gevonden in de extra back-up/.test(r)));
  const nieuw = await waitFor("inloggen", async () => { const r = await api(cloud().url, "/api/login", { method: "POST", body: { password: WW } }); return r.status === 200 && r.json.token as string; });
  assert.deepEqual(await namen(cloud().url, nieuw), voor);
  // De nieuwe opslag bij UpCloud vult zich weer, en de extra back-up blijft gekoppeld.
  await waitFor("nieuwe opslag gevuld", () => [...upS3.buckets.get("mijn-cloud-gegevens")!.objects.keys()].some((k) => k.startsWith("db/snapshots/")), 60_000);
  await waitFor("ook alle bestanden weer bij UpCloud", () => blobs(upBucket()) === blobs(bucket), 60_000);
  assert.equal(iam.st.keys.length, 1, "de eigen sleutel van de cloud blijft in gebruik");
  const status = (await api(cloud().url, "/api/cluster/status", { token: nieuw })).json;
  assert.deepEqual(status.stores.map((s: any) => s.purpose).sort(), ["backup", "replica"]);
  assert.ok(!regels.join("\n").match(/11111111-2222|99999999-2222|SCWCLOUD|SCWEIGENAAR|vanes|198\.51|eigen-cloud-backup-/), "logboek zonder adressen en sleutels");
});

test("extra back-up: zonder rechten voor een aparte sleutel gebruikt de cloud de gegeven sleutel", async (t) => {
  const s3 = fakeS3(), iam = fakeScaleway(), regels: string[] = [];
  iam.st.weiger = true;
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await iam.listening}`;
  t.after(async () => { await s3.close(); await iam.close(); delete process.env.EIGEN_SCW_API; });
  const { eigenSleutel } = await import("../src/console/extraopslag.js");
  const beheer = { name: "x", type: "s3" as const, purpose: "backup" as const, endpoint: `http://127.0.0.1:${await s3.listening}`, region: "nl-ams", bucket: "b", ...SCW };
  assert.deepEqual((await eigenSleutel(beheer, (r) => { regels.push(r); }, 1)).store, beheer);
  assert.match(regels.join("\n"), /gebruikt nu jouw sleutel/);
});
