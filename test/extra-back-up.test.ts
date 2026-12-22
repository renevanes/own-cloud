/**
 * De extra back-up van "Mijn cloud" van begin tot eind, met een echte cloud als proces en nagebootste UpCloud, Scaleway en
 * S3: toevoegen aan een draaiende cloud, vullen en testen, terugzetten oefenen, en alles terughalen als UpCloud weg is.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { deriveKey, openJson } from "../src/cluster/crypto.js";
import type { ClusterConfig } from "../src/cluster/config.js";
import { S3Store } from "../src/cluster/stores.js";
import { api, freePort, waitFor } from "./helpers/cluster.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeServers } from "./helpers/fake-servers.js";

const root = path.resolve(import.meta.dirname, "..");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "extra-"));
process.env.DATA_DIR = path.join(base, "beheer");
const { mijnCloud } = await import("../src/console/mijncloud.js");
const { maakStil } = await import("../src/cluster/oefening.js");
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

test("extra back-up: toevoegen, vullen, testen, oefenen en terughalen zonder UpCloud", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  let hoofd = fakeS3();
  const elders = fakeS3(), scw = fakeScaleway();
  let S3 = `http://127.0.0.1:${await hoofd.listening}`;
  const X3 = `http://127.0.0.1:${await elders.listening}`;
  const nieuwUpc = async () => { const u = fakeServers("up-tok", { bucket: (b) => hoofd.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }) }); process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await u.listening}/upc`; return u; };
  let upc = await nieuwUpc();
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
  const procs: ChildProcess[] = [];
  const stop = (p: ChildProcess) => { try { process.kill(-p.pid!, "SIGKILL"); } catch { /* al weg */ } };
  t.after(async () => { procs.forEach(stop); await hoofd.close(); await elders.close(); await upc.close(); await scw.close(); delete process.env.EIGEN_UPCLOUD_API; delete process.env.EIGEN_SCW_API; fs.rmSync(base, { recursive: true, force: true }); });

  let url = "";
  /** Start de server die mijnCloud bij de nep-UpCloud bestelde als echt proces op deze computer. */
  const startServer = async (naam: string) => {
    const srv = [...upc.upc.values()].at(-1);
    const env = Object.fromEntries([...srv.user_data.matchAll(/^(NODE_ID|BOOTSTRAP_URL|JOIN_TOKEN)=(.*)$/gm)].map((m: string[]) => [m[1], m[2]]));
    const obj = decodeURIComponent(new URL(env.BOOTSTRAP_URL).pathname).split("/").slice(2).join("/");
    const cfg = openJson<ClusterConfig>(deriveKey(Buffer.from(env.JOIN_TOKEN, "hex"), "bootstrap"), hoofd.buckets.get("mijn-cloud-gegevens")!.objects.get(obj)!.at(-1)!.body!, "bootstrap");
    const [web, cl] = [await freePort(), await freePort()], dir = path.join(base, naam);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "cluster.json"), JSON.stringify({ ...cfg, advertise: { ...cfg.advertise, clusterUrl: `http://127.0.0.1:${cl}`, apiUrl: `http://127.0.0.1:${web}` } }));
    const log = fs.openSync(path.join(base, `${naam}.log`), "a");
    const p = spawn(process.execPath, ["scripts/supervise.mjs", "src/main.ts"], { cwd: root, detached: true, stdio: ["ignore", log, log],
      env: { ...process.env, DATA_DIR: dir, HTTP_PORT: String(web), CLUSTER_PORT: String(cl), CLUSTER_CONFIG: "", CLUSTER_FAST: "1", NODE_ID: "", DISABLE_SMTP: "1", DISABLE_IMAP: "1", EIGEN_RELEASE_CHECK_MS: "999999999", EIGEN_MAILPORTS_MS: "999999999" } });
    procs.push(p);
    url = `http://127.0.0.1:${web}`;
    await waitFor(`${naam} start`, async () => (await fetch(`${url}/healthz`)).ok, 60_000);
    return { p, dir, cfg };
  };
  let echt = false;
  const regels: string[] = [];
  const o = { upcloudToken: "up-tok", wachtwoord: WW, domein: "mijn.vanes.nl", wachtMs: 50, maxWachtMs: 60_000, log: (s: string) => { regels.push(s); }, opslagUrl: () => S3, extraUrl: () => X3, webserver: async () => true,
    vraag: async (_ip: string, _host: string, pad: string, body?: unknown) => {
      if (!echt) throw new Error("nog niet");
      const r = await api(url, pad, { method: body ? "POST" : "GET", body });
      return { status: r.status, json: r.json };
    } };

  await mijnCloud("opzetten", o);
  const een = await startServer("een");
  echt = true;
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: WW } }); return r.status === 200 && r; }, 30_000)).json.token as string;
  const nu = Date.now();
  await waitFor("afspraak", async () => (await api(url, "/api/events", { method: "POST", token, body: { title: "Tandarts", start: nu, end: nu + 36e5 } })).status === 200, 20_000);
  const foto = new FormData();
  foto.append("file", new Blob([await sharp({ create: { width: 40, height: 40, channels: 3, background: "#e76f51" } }).jpeg().toBuffer()], { type: "image/jpeg" }), "a.jpg");
  assert.equal((await fetch(`${url}/api/photos/upload`, { method: "POST", body: foto, headers: { authorization: `Bearer ${token}` } })).status, 200);

  await assert.rejects(mijnCloud("back-up", o), /SCALEWAY_ACCESS_KEY/);
  assert.equal((await api(url, "/cluster-beheer/opslag", { method: "POST", body: { stores: een.cfg.stores, proof: { ts: Date.now(), mac: "0".repeat(64) } } })).status, 403, "alleen met de hoofdsleutel");

  // Toevoegen aan de draaiende cloud: kopiëren en testen gebeurt vanzelf.
  const met = { ...o, scaleway: SCW };
  await mijnCloud("back-up", met);
  assert.match(regels.at(-1)!, /Getest/);
  const [naam, bucket] = [...elders.buckets][0];
  assert.match(naam, /^mijn-cloud-backup-/);
  assert.equal(bucket.retentionDays, 30);
  assert.ok([...bucket.objects.keys()].some((k) => k.startsWith("blobs/photos/")), "de foto van vóór het toevoegen staat er ook");
  assert.ok(bucket.objects.has("beheer/sleutel.json"));
  assert.deepEqual(scw.st.policies[0].rules, [{ permission_set_names: ["ObjectStorageReadOnly", "ObjectStorageObjectsWrite"], project_ids: ["proj-1"] }]);
  const cluster = JSON.parse(fs.readFileSync(path.join(een.dir, "cluster.json"), "utf8"));
  assert.equal(cluster.stores.length, 2);
  assert.equal(cluster.stores[1].accessKey, scw.st.keys[0].access_key, "de cloud krijgt niet de sleutel van de eigenaar");
  assert.ok(!JSON.stringify(cluster).includes(SCW.secretKey));
  await mijnCloud("back-up", met);
  assert.equal(scw.st.keys.length, 1, "nog een keer: zelfde bucket en sleutel");
  assert.equal(elders.buckets.size, 1);
  await mijnCloud("status", o);
  assert.ok(regels.some((r) => /✓ Extra back-up .*helemaal bij; terugzetten getest/.test(r)), regels.join("\n"));

  // Storing bij de extra opslag: gewoon doorwerken, en nieuwe bestanden komen nog steeds in de eerste opslag.
  const kapot = elders.buckets.get(naam)!;
  elders.buckets.delete(naam);
  const t0 = Date.now();
  assert.equal((await api(url, "/api/events", { method: "POST", token, body: { title: "Tijdens storing", start: nu, end: nu + 36e5 } })).status, 200);
  assert.ok(Date.now() - t0 < 4000);
  elders.buckets.set(naam, kapot);

  // Oefenen: de tijdelijke server krijgt geen hoofdsleutel en wordt altijd weggehaald.
  const oefening = mijnCloud("oefenen", met);
  const tijdelijk = await waitFor("tijdelijke server", () => [...upc.upc.values()].find((s) => s.title.startsWith("mijn-cloud-oefening")), 20_000, 50);
  const oEnv = Object.fromEntries([...tijdelijk.user_data.matchAll(/^(OEFENING_\w+)=(.*)$/gm)].map((m: string[]) => [m[1], m[2]]));
  assert.ok(!tijdelijk.user_data.includes(een.cfg.masterKey!));
  const oDir = path.join(base, "oefening");
  const proef = spawn(process.execPath, ["--import", "tsx", "src/cluster/oefening.ts"], { cwd: root, stdio: "inherit", env: { ...process.env, ...oEnv, DATA_DIR: oDir } });
  assert.equal(await new Promise((r) => proef.on("exit", r)), 0);
  await oefening;
  assert.equal(regels.filter((r) => /✓ Teruggezet uit (UpCloud|Scaleway) .*de app werkt ermee/.test(r)).length, 2, regels.join("\n"));
  assert.equal(upc.upc.size, 1, "alleen de echte server is er nog");
  assert.deepEqual(fs.readdirSync(oDir), [], "geen gegevens achtergebleven");
  assert.ok(![...hoofd.buckets.get("mijn-cloud-gegevens")!.objects.keys()].some((k) => k.includes("oefening")));

  // Komt er geen uitslag, dan gaat de tijdelijke server ook weg.
  await assert.rejects(mijnCloud("oefenen", { ...met, maxWachtMs: 200 }), /duurde te lang/);
  assert.equal(upc.upc.size, 1);

  // Alles bij UpCloud weg: een leeg account en alleen de extra back-up.
  await waitFor("laatste wijziging ook elders", async () => { await mijnCloud("status", o); return /helemaal bij/.test(regels.at(-2) ?? ""); }, 20_000);
  await new Promise((r) => setTimeout(r, 7000));
  stop(een.p);
  await hoofd.close(); await upc.close();
  hoofd = fakeS3(); S3 = `http://127.0.0.1:${await hoofd.listening}`; upc = await nieuwUpc();
  echt = false;
  await mijnCloud("opzetten", met);
  const twee = await startServer("twee");
  echt = true;
  assert.equal(twee.cfg.masterKey, een.cfg.masterKey);
  assert.deepEqual(twee.cfg.stores.map((s) => s.purpose), ["replica", "backup"]);
  const login = await waitFor("inloggen op de teruggehaalde cloud", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: WW } }); return r.status === 200 && r; }, 30_000);
  const ev = await api(url, `/api/events?from=${nu - 1e6}&to=${nu + 1e7}`, { token: login.json.token });
  assert.deepEqual(ev.json.map((e: { title: string }) => e.title).sort(), ["Tandarts", "Tijdens storing"]);
  await waitFor("de nieuwe opslag bij UpCloud weer gevuld", () => [...hoofd.buckets.get("mijn-cloud-gegevens")!.objects.keys()].some((k) => k.startsWith("blobs/photos/")), 60_000);
  for (const geheim of [SCW.secretKey, SCW.accessKey, een.cfg.masterKey!, "vanes", naam, "127.0.0.1"]) assert.ok(!regels.join("\n").includes(geheim), `logboek zonder ${geheim}`);
});

test("extra back-up: zonder rechten voor een aparte sleutel gebruikt de cloud de gegeven sleutel", async (t) => {
  const s3 = fakeS3(), scw = fakeScaleway();
  scw.st.weiger = true;
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
  t.after(async () => { await s3.close(); await scw.close(); delete process.env.EIGEN_SCW_API; });
  const { ExtraOpslag } = await import("../src/console/extraopslag.js");
  const X3 = `http://127.0.0.1:${await s3.listening}`, regels: string[] = [];
  const c = await new ExtraOpslag(SCW, (s) => { regels.push(s); }, 1, () => X3).zorgVoor();
  assert.equal(c.accessKey, SCW.accessKey);
  assert.match(regels.join("\n"), /gebruikt nu jouw sleutel/);
  // Grote bestanden gaan via een tijdelijk bestand, met dezelfde inhoud.
  const groot = Buffer.alloc(9 * 1024 ** 2, 7), { Readable } = await import("node:stream");
  await new S3Store(c).put("blobs/groot", Readable.from([groot.subarray(0, 5e6), groot.subarray(5e6)]), groot.length);
  assert.ok((await new S3Store(c).getBuffer("blobs/groot"))!.equals(groot));
});

test("oefening: wachtende mail, meldingen en Gmail gaan niet mee", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "stil-")), "x.sqlite");
  const d = new Database(f);
  d.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE mail_outbox (id TEXT); CREATE TABLE push_subscriptions (id TEXT); INSERT INTO mail_outbox VALUES ('a'); INSERT INTO push_subscriptions VALUES ('b'); INSERT INTO settings VALUES ('gmail_mode','naast'),('gmail_password','x'),('mail_from','ik')");
  d.close();
  maakStil(f);
  const e = new Database(f);
  assert.equal(e.prepare("SELECT (SELECT COUNT(*) FROM mail_outbox) + (SELECT COUNT(*) FROM push_subscriptions)").pluck().get(), 0);
  assert.deepEqual(e.prepare("SELECT key FROM settings").pluck().all(), ["mail_from"]);
  e.close();
});
