/**
 * Extra back-up en hersteltest van "Mijn cloud", met een echte server-node en de echte herstelproef als processen;
 * alleen UpCloud en de twee opslagplaatsen zijn nagebootst. Overslaan met SKIP_CLUSTER=1.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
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

test("mijn cloud: extra back-up, hersteltest en terugkomen zonder UpCloud", { skip: process.env.SKIP_CLUSTER === "1", timeout: 240_000 }, async (t) => {
  const upS3 = fakeS3(), scw = fakeS3();
  const upUrl = `http://127.0.0.1:${await upS3.listening}`, scwUrl = `http://127.0.0.1:${await scw.listening}`;
  const upc = fakeServers("up-tok", { bucket: (b) => upS3.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }) });
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;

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
    await upS3.close(); await scw.close(); await upc.close();
    delete process.env.EIGEN_UPCLOUD_API;
    fs.rmSync(base, { recursive: true, force: true });
  });

  const regels: string[] = [];
  const url = (ip: string) => `http://127.0.0.1:${poorten.get(ip)}`;
  const o = {
    upcloudToken: "up-tok", wachtwoord: WW, domein: "mijn.vanes.nl", wachtMs: 200, maxWachtMs: 90_000, log: (s: string) => { regels.push(s); },
    opslagUrl: () => upUrl, backupUrl: scwUrl, webserver: async () => false,
    vraag: async (ip: string, _host: string, pad: string, body?: unknown, token?: string) => api(url(ip), pad, { method: body ? "POST" : "GET", body, token }),
  };
  const met = { ...o, backup: { accessKey: "SCW1", secretKey: "scw-geheim" } };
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
  const voor = await namen(cloud().url, token);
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
  await waitFor("manifest in de extra back-up", () => bucket.objects.has("manifest.enc"));
  await mijnCloud("status", met);
  assert.ok(regels.some((r) => /Extra back-up bij Scaleway: /.test(r)));

  // Terughalen op een tijdelijke server; de echte server blijft staan.
  const echt = cloud().uuid;
  await mijnCloud("hersteltest", met);
  assert.ok(regels.includes("✓ De teruggehaalde cloud start"), regels.join("\n"));
  assert.deepEqual([...upc.upc.keys()], [echt]);
  assert.ok(![...upS3.buckets.get("mijn-cloud-gegevens")!.objects.keys()].some((k) => k.startsWith("proef/")), "opdracht en uitkomst opgeruimd");
  assert.equal((await api(cloud().url, "/healthz")).status, 200);

  // Een bestand dat in de back-up ontbreekt, komt aan het licht.
  const blob = keys.find((k) => k.startsWith("blobs/") && !k.includes("thumb"))!, bewaard = bucket.objects.get(blob)!;
  bucket.objects.delete(blob);
  await assert.rejects(mijnCloud("hersteltest", met), /1 bestanden ontbreken/);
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
  const status = (await api(cloud().url, "/api/cluster/status", { token: nieuw })).json;
  assert.deepEqual(status.stores.map((s: any) => s.purpose).sort(), ["backup", "replica"]);
  assert.ok(!regels.join("\n").match(/scw-geheim|vanes|198\.51|eigen-cloud-backup-/), "logboek zonder adressen en sleutels");
});
