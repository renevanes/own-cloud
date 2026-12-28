/** Back-up op een eigen machine: de opslagserver zelf, het script op een nagebootste machine, en echt aansluiten, vullen en terughalen. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { eigenPlek, opslagEis } from "../src/cluster/eigeneisen.js";
import { metEigen, opslagScript, type OpslagScript } from "../src/cluster/eigenopslag.js";
import { imageSource } from "../src/cluster/jobs.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import { ruimOp } from "../src/opslag/main.js";
import { maakOpslag, OUD, padVoor } from "../src/opslag/s3.js";
import { terughalen } from "../src/zekerheid/terughalen.js";
import { api, freePort, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const mappen: string[] = [], tmp = (n: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `${n}-`)); mappen.push(d); return d; };
after(() => { for (const m of mappen) fs.rmSync(m, { recursive: true, force: true }); });
const SLEUTELS = { bucket: "eigen-cloud", accessKey: "ECTEST", secretKey: "s".repeat(40) };
async function opslag(t: { after: (f: () => void) => void }, o: { ruimte?: () => { vrij: number; totaal: number } } = {}) {
  const dir = tmp("opslag"), server = maakOpslag({ dir, ...SLEUTELS, versie: "1.2", ...o });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, cfg: StoreConfig = { name: "eigen-thuis", eigen: "Thuis", type: "s3", purpose: "backup", endpoint: url, region: "eigen", ...SLEUTELS };
  return { dir, url, cfg, s: new S3Store(cfg) };
}

test("bewaren en teruglezen met dezelfde code als bij een aanbieder", async (t) => {
  const { dir, url, s } = await opslag(t);
  assert.equal(await s.bucketExists(), true); assert.deepEqual(await s.listBuckets(), ["eigen-cloud"]); assert.equal(await s.versiebeheer(), true);
  await s.put("manifest.enc", Buffer.from("een")); await s.put("blobs/files/a b&c (1)+é.pdf", Buffer.from("twee"));
  const groot = crypto.randomBytes(9 * 1024 * 1024); await s.put("blobs/photos/groot.jpg", Readable.from([groot.subarray(0, 5e6), groot.subarray(5e6)]), groot.length);
  assert.equal((await s.getBuffer("manifest.enc"))!.toString(), "een"); assert.ok((await s.getBuffer("blobs/photos/groot.jpg"))!.equals(groot));
  assert.equal(await s.head("blobs/x"), false); assert.equal(await s.getBuffer("blobs/x"), null); assert.equal(await s.head("blobs/files"), false, "een map is geen bestand");
  assert.deepEqual((await s.list("")).map((x) => [x.key, x.size]), [["blobs/files/a b&c (1)+é.pdf", 4], ["blobs/photos/groot.jpg", groot.length], ["manifest.enc", 3]]);
  assert.deepEqual((await s.list("blobs/ph")).map((x) => x.key), ["blobs/photos/groot.jpg"]); assert.deepEqual((await s.list("blobs/", "blobs/files/zz")).map((x) => x.key), ["blobs/photos/groot.jpg"]); assert.deepEqual(await s.list("niets/"), []);
  assert.ok(fs.existsSync(path.join(dir, "blobs/files/a b&c (1)+é.pdf")), "op schijf onder zijn eigen naam");
  const st = JSON.parse((await s.getBuffer(".stand"))!.toString()); assert.equal(st.versie, "1.2"); assert.ok(st.vrij > 0);
  // Tijdelijke links, zoals een nieuwe server ze gebruikt.
  assert.equal((await fetch(s.presignPut("bootstrap/n-1.enc", 60), { method: "PUT", body: "x" })).status, 200); assert.equal(await (await fetch(s.presignGet("bootstrap/n-1.enc", 60))).text(), "x");
  assert.equal((await fetch(s.presignGet("manifest.enc", 60, new Date(Date.now() - 120_000)))).status, 403, "verlopen"); assert.equal((await fetch(s.presignGet("manifest.enc", 60).replace("manifest", "manifesT"))).status, 403);
  assert.equal((await fetch(`${url}/eigen-cloud/manifest.enc`)).status, 403);
});

test("een lange lijst komt in stukken en mist niets", async (t) => {
  const { dir, s } = await opslag(t); fs.mkdirSync(path.join(dir, "blobs/m"), { recursive: true });
  for (let i = 0; i < 2300; i++) fs.writeFileSync(path.join(dir, `blobs/m/${i}`), "");
  const l = (await s.list("blobs/")).map((x) => x.key); assert.equal(l.length, 2300); assert.equal(new Set(l).size, 2300);
});

test("wissen kan niet, overschrijven laat het oude staan, en van deze machine zelf blijft alles af", async (t) => {
  const { dir, s, cfg } = await opslag(t);
  await s.put("manifest.enc", Buffer.from("goed")); await assert.rejects(s.delete("manifest.enc"), /403/);
  await s.put("manifest.enc", Buffer.from("kapot")); await s.put("manifest.enc", Buffer.from("nog kapotter"));
  const dag = new Date().toISOString().slice(0, 10); assert.equal(fs.readFileSync(path.join(dir, OUD, dag, "manifest.enc"), "utf8"), "goed", "de eerste van de dag blijft");
  assert.deepEqual((await s.list("")).map((x) => x.key), ["manifest.enc"], "de vorige inhoud staat niet in de lijst");
  for (const k of [".beheer.sh", ".instelling.json", "LEESMIJ.txt", "blobs/../../x", "blobs/.verborgen", "a//b", `${OUD}/x`]) { await assert.rejects(s.put(k, Buffer.from("x")), k); assert.throws(() => padVoor(dir, k)); }
  fs.writeFileSync(path.join(dir, ".instelling.json"), "geheim"); await assert.rejects(s.getBuffer(".instelling.json"), /400/);
  for (const fout of [{ secretKey: "x".repeat(40) }, { accessKey: "ander" }]) await assert.rejects(new S3Store({ ...cfg, ...fout }).put("a", Buffer.from("x")), /403/);
  assert.deepEqual(fs.readdirSync(path.join(dir, ".bezig")), []);
  const vol = await opslag(t, { ruimte: () => ({ vrij: 1e9, totaal: 1e12 }) }); await assert.rejects(vol.s.put("a", Buffer.from("x")), /507/);
});

test("onderweg veranderd of afgebroken: er komt niets op de plek van het bestand", async (t) => {
  const { dir, s } = await opslag(t);
  const { url, headers } = (s as any).sign("PUT", "a", {}, { "content-length": "3", "content-md5": crypto.createHash("md5").update("abc").digest("base64") });
  delete headers.host; delete headers["content-length"];
  assert.equal((await fetch(url, { method: "PUT", headers, body: "abd" })).status, 400); assert.equal(fs.existsSync(path.join(dir, "a")), false);
  assert.equal((await fetch(url, { method: "PUT", headers, body: "abc" })).status, 200);
  assert.equal((await fetch(url, { method: "PUT", headers: { ...headers, "x-amz-copy-source": "/x" }, body: "abc" })).status, 403, "wat niet ondertekend is, telt niet mee");
});

test("oude back-ups ruimt de machine zelf op", async () => {
  const dir = tmp("ruim"), nu = Date.now(), DAG = 864e5, snap = (seq: number, dagen: number) => `db/snapshots/${String(seq).padStart(12, "0")}-1-${nu - dagen * DAG}.snap`, seg = (a: number, b: number) => `db/segments/${String(a).padStart(12, "0")}-${String(b).padStart(12, "0")}-1-1.seg`;
  for (const k of [snap(10, 60), snap(20, 20), snap(30, 1), seg(1, 10), seg(11, 20), seg(21, 30), "blobs/a", ".oud/2020-01-01/x", `.oud/${new Date().toISOString().slice(0, 10)}/y`]) { fs.mkdirSync(path.dirname(path.join(dir, k)), { recursive: true }); fs.writeFileSync(path.join(dir, k), ""); }
  assert.deepEqual(await ruimOp(dir, 30), { deleted: 3, oud: 1 });
  assert.ok(fs.existsSync(path.join(dir, snap(20, 20)))); assert.ok(fs.existsSync(path.join(dir, seg(21, 30)))); assert.ok(fs.existsSync(path.join(dir, "blobs/a"))); assert.equal(fs.readdirSync(path.join(dir, ".oud")).length, 1);
});

test("eisen, plekken, en wat de beheerconsole en nieuwe servers ermee doen", async () => {
  assert.deepEqual([opslagEis(0).minstens.schijf, opslagEis(200e9).minstens.schijf, opslagEis(200e9).beter.schijf, opslagEis(0).poorten], [10, 310, 610, [7947]]);
  const thuis = { provider: "manual", region: "Thuis", ipv4: "203.0.113.7" }, zolder = { ...thuis, region: "Zolder" }, kantoor = { ...thuis, region: "Kantoor", ipv4: "203.0.113.8" };
  assert.deepEqual([thuis, zolder, kantoor, { provider: "scaleway", region: "x" }].map((n) => eigenPlek(n, [thuis, zolder, kantoor])), ["Thuis", "Thuis", "Kantoor", ""], "achter één internetlijn is één plek");
  const a = { name: "scw" } as StoreConfig, e = { name: "eigen-thuis", eigen: "Thuis" } as StoreConfig;
  assert.deepEqual(metEigen([a, e], [a]), [a, e]); assert.deepEqual(metEigen([a, e], [e]), [e]); assert.equal(metEigen([a], undefined), undefined);
  assert.deepEqual(await imageSource({ getSetting: () => null, db: null, cfg: { image: {} } } as never, { config: e, head: () => { throw new Error("niet kijken"); } } as never), {}, "nooit een programma over een gewone lijn");
});

function machine(o: Partial<OpslagScript> = {}, nep: Record<string, string> = {}, vooraf?: (map: string) => void) {
  const dir = tmp("opslagscript"), bin = path.join(dir, "bin"), map = path.join(dir, "vol/eigen"), log = path.join(dir, "log"); fs.mkdirSync(bin); fs.writeFileSync(log, "");
  const schrijf = 'echo "$(basename "$0") $*" >> "$LOG"\n';
  const alle = { id: "echo 0", uname: '[ "$1" = -s ] && echo Linux || echo x86_64', dpkg: "echo amd64", findmnt: "echo /dev/sda1", docker: schrijf, sleep: "", ss: "", ufw: `${schrijf}[ "$1" = status ] && echo "Status: active"; true`, awk: 'case "$*" in *MemTotal*) echo 3900;; *) echo 900;; esac', curl: 'case "$*" in *stand*) echo "vullen|Aangesloten.";; esac', ...nep };
  for (const [n, s] of Object.entries(alle)) fs.writeFileSync(path.join(bin, n), `#!/bin/bash\n${s}\n`, { mode: 0o755 });
  vooraf?.(map);
  const script = opslagScript({ code: "ab".repeat(32), basis: "https://cloud.test.nl", eis: opslagEis(4e9), poort: 7947, map, dagen: 30, accessKey: "EC1", secretKey: "geheim", app: "ghcr.io/x/eigen-cloud@sha256:1", nieuwste: "ghcr.io/x/eigen-cloud:latest", ...o });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG: log }, r = spawnSync("bash", { input: script, env, encoding: "utf8", timeout: 20_000 });
  return { code: r.status, tekst: r.stdout, fout: r.stderr, map, log: () => fs.readFileSync(log, "utf8"), env };
}
test("het script: een map, één container zonder rechten, en geen geheim in de opdracht", () => {
  const r = machine(); assert.equal(r.code, 0, r.tekst + r.fout); assert.equal(r.fout, ""); assert.match(r.tekst, /Aangesloten\./);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.map, ".instelling.json"), "utf8")), { bucket: "eigen-cloud", accessKey: "EC1", secretKey: "geheim", dagen: 30 }); assert.equal(fs.statSync(path.join(r.map, ".instelling.json")).mode & 0o77, 0);
  assert.match(r.log(), /docker run -d --name eigen-opslag --restart unless-stopped --cap-drop ALL .*--read-only .*-p 7947:7947 -v \S+\/vol\/eigen:\/opslag ghcr\.io\/x\/eigen-cloud@sha256:1 node dist\/opslag\/main\.js/); assert.doesNotMatch(r.log(), /geheim/); assert.match(r.log(), /ufw allow 7947\/tcp/);
  const b = spawnSync("bash", [path.join(r.map, ".beheer.sh"), "bijwerken"], { env: r.env, encoding: "utf8" }); assert.equal(b.status, 0, b.stderr); assert.match(r.log(), /docker pull -q ghcr\.io\/x\/eigen-cloud:latest\n[\s\S]*eigen-cloud:latest node dist/);
  const beheer = (...a: string[]) => spawnSync("bash", [path.join(r.map, ".beheer.sh"), ...a], { env: r.env, encoding: "utf8" }), dagen = () => JSON.parse(fs.readFileSync(path.join(r.map, ".instelling.json"), "utf8")).dagen;
  assert.equal(beheer("bewaren", "090").status, 0); assert.equal(dagen(), 90); assert.match(r.log(), /docker restart eigen-opslag/);
  for (const n of ["29", "", "x9", "1;id", "99999"]) assert.equal(beheer("bewaren", n).status, 1, n); assert.equal(dagen(), 90);
  const nee = (tekst: RegExp, nep: Record<string, string>, vooraf?: (map: string) => void) => { const x = machine({}, nep, vooraf); assert.equal(x.code, 1, x.tekst); assert.match(x.tekst, tekst); assert.doesNotMatch(x.log(), /docker (run|pull)/); };
  nee(/sudo/, { id: "echo 1000" }); nee(/64-bits versie/, { uname: '[ "$1" = -s ] && echo Linux || echo armv7l' });
  const pi = machine({}, { uname: '[ "$1" = -s ] && echo Linux || echo aarch64', dpkg: "echo arm64", findmnt: "echo /dev/mmcblk0p2" }); assert.equal(pi.code, 0, pi.tekst + pi.fout); assert.match(pi.tekst, /geheugenkaartje/); assert.match(pi.log(), /docker run -d --name eigen-opslag/);
  nee(/minstens 1 GB/, { awk: "echo 500" }); nee(/minstens 20 GB/, { awk: 'case "$*" in *MemTotal*) echo 3900;; *) echo 9;; esac' });
  nee(/✗ 7947\n[\s\S]*al in gebruik/, { ss: "echo LISTEN" }); nee(/staat al iets/, {}, (m) => { fs.mkdirSync(m, { recursive: true }); fs.writeFileSync(path.join(m, "foto.jpg"), ""); });
  nee(/Docker werkt niet/, { docker: "exit 1" });
});

test("echt: aansluiten met de code, vullen, alleen daaruit terughalen, en weer loskoppelen", { skip: process.env.SKIP_CLUSTER === "1", timeout: 280_000 }, async (t) => {
  const base = tmp("eigenopslag"), root = path.resolve(import.meta.dirname, ".."), h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0, placement: [] });
  const pids: number[] = []; t.after(async () => { for (const p of pids) try { process.kill(-p, "SIGKILL"); } catch { /* al weg */ } await killAll(h); });
  const url = `http://127.0.0.1:${h.first.http}`, PW = "vier losse woorden achterelkaar";
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const stand = async () => (await api(url, "/api/cluster/eigen", { token })).json, poort = await freePort();
  const maak = (b: object) => api(url, "/api/security/eigen-opslag", { method: "POST", token, body: { naam: "Thuis", land: "NL", password: PW, ...b } });
  assert.equal((await maak({ password: "fout" })).status, 400); for (const map of ["/etc/eigen", "volume1/x", "/volume1/../etc", "/x", "/volume1/a b"]) assert.equal((await maak({ map })).status, 400, map);
  const oud = (await maak({})).json.code, code = (await maak({ adres: `127.0.0.1:${poort}`, map: "/volume1/eigen" })).json.code;
  const haal = (p: string, c = code) => fetch(url + p, { headers: { "x-code": c } });
  assert.match(await (await haal("/api/aansluiten/opslag", oud)).text(), /^echo 'Deze opdracht is verlopen/); assert.equal((await stand()).opslagLopend.fase, "wacht"); assert.ok(!JSON.stringify(await stand()).includes(code));

  // Wat het script doet, zonder Docker.
  const script = await (await haal("/api/aansluiten/opslag")).text(); assert.equal(spawnSync("bash", ["-n"], { input: script }).status, 0); assert.match(script, /MAP='\/volume1\/eigen'/); assert.equal((await stand()).opslagLopend.fase, "bezig");
  const dir = path.join(base, "nas"); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, ".instelling.json"), /printf '%s' '(\{.*\})'/.exec(script)![1]);
  const log = fs.openSync(path.join(base, "nas.log"), "a"), start = () => { const k = spawn(process.execPath, ["--import", "./scripts/ts.mjs", path.join(root, "src/opslag/main.ts")], { cwd: root, detached: true, stdio: ["ignore", log, log], env: { ...process.env, OPSLAG_DIR: dir, OPSLAG_PORT: String(poort) } }); k.unref(); pids.push(k.pid!); };
  start();
  await waitFor("gevuld", async () => { const s = await stand(); return s.opslag.length === 1 && !s.opslagVult && !s.opslagLopend; }, 90_000, 500);
  const [plek] = (await stand()).opslag; assert.deepEqual([plek.id, plek.eigennaam, plek.land, plek.werkt], ["eigen-thuis", "Thuis", "NL", true]); assert.ok(plek.vrij > 0);
  assert.match(await (await haal("/api/aansluiten/opslag")).text(), /verlopen of al gebruikt/, "de code is op");

  // Een wijziging komt er vanzelf in, en met alleen deze map en de herstelsleutel is alles terug.
  assert.equal((await api(url, "/api/taken", { method: "POST", token, body: { titel: "Terug uit eigen back-up" } })).status < 300, true);
  const vol = async () => (await api(url, "/api/cluster/status", { token })).json; await waitFor("bij", async () => { const s = await vol(); return s.stores.find((x: any) => x.name === "eigen-thuis")?.uploadedSeq === s.lastSeq; }, 30_000, 500);
  const master = h.cfg.masterKey!, naar = path.join(base, "terug");
  await terughalen(dir, naar, master); assert.ok(fs.readFileSync(path.join(naar, "eigen-cloud.sqlite")).includes("Terug uit eigen back-up"));
  assert.ok(fs.existsSync(path.join(dir, "LEESMIJ.txt")));

  // Zekerheid en profiel tellen hem mee.
  const z = (await api(url, "/api/zekerheid", { token })).json.plekken.find((p: any) => p.naam === "Eigen machine Thuis"); assert.deepEqual([z.soort, z.stad, z.werkt], ["kopie", "Thuis", true]);

  // Valt de machine uit, dan is dat te zien en kan hij weg; op de machine blijft alles staan.
  process.kill(-pids[0], "SIGKILL"); const n = fs.readdirSync(dir, { recursive: true }).length;
  const weg = await waitFor("weg", async () => { const r = await api(url, "/api/security/eigen-opslag?id=eigen-thuis", { method: "DELETE", token, timeout: 60_000 }); return r.status === 200 && r; }, 60_000, 2000); assert.ok(weg);
  assert.equal((await stand()).opslag.length, 0); assert.equal(fs.readdirSync(dir, { recursive: true }).length, n); assert.equal((await vol()).stores.length, 2);
});
