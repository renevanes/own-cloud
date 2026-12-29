/** Het programma zelf in je eigen opslag: bewaren, nakijken, en er een server mee beginnen als GitHub er niet is. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeS3 } from "./helpers/fake-s3.js";
import { maakSleutel, NAAM, uitgaven, type Sleutel } from "./helpers/uitgaven.js";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "programma-"));
Object.assign(process.env, { NODE_ENV: "test", DATA_DIR: data, EIGEN_VERSION: "1.300", CLUSTER_FAST: "1" });
const u = await import("../src/cluster/uitgave.js"), P = await import("../src/cluster/programma.js"), { makeStore } = await import("../src/cluster/stores.js");

let w: Awaited<ReturnType<typeof uitgaven>>, onze: Sleutel, vreemd: Sleutel, s3: ReturnType<typeof fakeS3>, poort: number;
before(async () => { w = await uitgaven(); onze = maakSleutel(w.map, "onze"); vreemd = maakSleutel(w.map, "vreemd"); u.SLEUTELS.splice(0, 9, onze.open); s3 = fakeS3(); poort = await s3.listening; });
after(async () => { w.dicht(); await s3.close(); fs.rmSync(data, { recursive: true, force: true }); });
beforeEach(() => { u.vergeetEcht(); w.st.stuk = false; w.st.github = true; });

let n = 0;
/** Een lege opslagplaats, met of zonder slot. */
async function opslag(purpose: "replica" | "backup" = "replica") {
  const bucket = `b${++n}`, basis = `http://127.0.0.1:${poort}`;
  await fetch(`${basis}/${bucket}`, { method: "PUT", ...(purpose === "backup" ? { headers: { "x-amz-bucket-object-lock-enabled": "true" } } : {}) });
  const store = makeStore({ name: bucket, type: "s3", purpose, endpoint: basis, region: "x", bucket, accessKey: "a", secretKey: "b" } as never);
  const keys = () => [...s3.buckets.get(bucket)!.objects].filter(([, v]) => v.at(-1)?.body).map(([k]) => k).sort(), lees = (k: string) => s3.buckets.get(bucket)!.objects.get(k)!.at(-1)!.body!;
  return { store, keys, lees, zet: (k: string, b: Buffer) => { s3.buckets.get(bucket)!.objects.get(k)!.at(-1)!.body = b; } };
}
/** Uitgeven en ondertekenen duurt een paar tellen: elke versie dus één keer. */
const uitgegeven = new Map<string, ReturnType<typeof w.geefUit>>();
const geef = (versie: string, sleutel = onze) => { let x = uitgegeven.get(versie); if (!x) uitgegeven.set(versie, (x = w.geefUit(versie, sleutel, { tags: versie === "1.303" ? ["latest"] : [] }))); return x; };
const maak = async (versie: string, sleutel = onze) => { await geef(versie, sleutel); return P.samenstellen(versie, `${NAAM}/eigen-cloud:latest`, ++tijd); };
let tijd = 1000;

test("alles staat er in losse delen, en bij een volgende versie komt alleen erbij wat veranderde", async () => {
  const a = await maak("1.301"), o = await opslag("backup");
  await P.zetIn(o.store, a, P.bronnen([]));
  assert.equal(await P.compleet(o.store, a), true);
  assert.deepEqual((await P.leesKopie(o.store))?.versie, "1.301");
  assert.deepEqual(o.keys().filter((k) => !k.includes("blobs/")), ["programma/index.json", "programma/manifest.json", "programma/nu.json", "programma/oci-layout"]);
  const eerst = o.keys().length, b = await maak("1.302");
  await P.zetIn(o.store, b, P.bronnen([]));
  // Van allebei: een lijst, de instellingen en één laag. De lagen die gelijk bleven staan er al.
  assert.equal(o.keys().length - eerst, 5, "de laag met de versie is in de server en de webserver dezelfde");
  assert.equal((await P.leesKopie(o.store))?.versie, "1.302"); assert.equal(await P.compleet(o.store, a), true, "de vorige staat er nog");
});

test("een deel dat niet klopt komt er niet in, en dan geldt de vorige nog", async () => {
  const a = await maak("1.301"), b = await maak("1.302"), o = await opslag(), laag = P.ontleed(b).server.lagen[1].sha;
  await P.zetIn(o.store, a, P.bronnen([]));
  const goed = w.blobs.get(`sha256:${laag}`)!, fout = Buffer.from(goed); fout[fout.length - 1] ^= 1;
  w.blobs.set(`sha256:${laag}`, fout);
  await assert.rejects(P.zetIn(o.store, b, P.bronnen([])));
  assert.equal(o.keys().some((k) => k.endsWith(laag)), false); assert.equal((await P.leesKopie(o.store))?.versie, "1.301");
  w.blobs.set(`sha256:${laag}`, goed); await P.zetIn(o.store, b, P.bronnen([])); assert.equal((await P.leesKopie(o.store))?.versie, "1.302");
});

test("met alleen een andere eigen opslagplaats lukt het ook, zonder GitHub", async () => {
  const a = await maak("1.301"), o = await opslag("backup"), nieuw = await opslag();
  await P.zetIn(o.store, a, P.bronnen([]));
  w.st.stuk = true; w.st.github = false;
  await assert.rejects(P.zetIn(nieuw.store, a, P.bronnen([])));
  await P.zetIn(nieuw.store, (await P.leesKopie(o.store))!, P.bronnen([nieuw.store, o.store]));
  assert.equal(await P.compleet(nieuw.store, a), true);
});

test("alleen onze eigen uitgave telt, ook als iemand bij je opslag kan", async () => {
  const a = await maak("1.301"), b = await maak("1.302"), o = await opslag(), zet = async (p: object) => { await P.zetIn(o.store, a, P.bronnen([])); o.zet("programma/nu.json", Buffer.from(JSON.stringify(p))); return P.leesKopie(o.store); };
  assert.equal((await zet(a))?.versie, "1.301");
  const anders = (tekst: string) => tekst.replace(/"size":\d+/, '"size":1');
  for (const [wat, p] of Object.entries({
    "andere lijst": { ...a, server: { ...a.server, manifest: anders(a.server.manifest) } }, "andere index": { ...a, server: { ...a.server, index: a.server.index + " " } },
    "ander nummer": { ...a, versie: "1.399" }, "webserver van een andere versie": { ...a, webserver: { ...b.webserver, index: b.webserver.index + " " } }, "ander pakket": { ...a, server: { ...a.server, image: a.server.image.replace("renevanes", "iemand") } },
    "geen kenmerk": { ...a, kenmerk: {} }, "geen handtekening": { ...a, kenmerk: { "nl.eigencloud.echt": a.kenmerk["nl.eigencloud.echt"] } }, "kapot": 1,
  })) assert.equal(await zet(p as object), null, wat);
  // Een versie waar alleen de verklaring van GitHub bij zit is later niet na te kijken zonder GitHub: die bewaren we niet.
  await assert.rejects(maak("1.308", vreemd), (e) => e instanceof u.NietEcht);
});

test("een nieuwe server haalt het op uit de opslag met de nieuwste kopie, ook als een andere niet antwoordt", async () => {
  const oud = await opslag(), nieuw = await opslag("backup"), leeg = await opslag(), stuk = makeStore({ name: "stuk", type: "s3", purpose: "replica", endpoint: "http://127.0.0.1:1", region: "x", bucket: "x", accessKey: "a", secretKey: "b" } as never);
  await P.zetIn(oud.store, await maak("1.301"), P.bronnen([])); await P.zetIn(nieuw.store, await maak("1.302"), P.bronnen([]));
  w.st.stuk = true; w.st.github = false;
  assert.equal(await P.zetKlaar([leeg.store], leeg.store, "n-1"), null);
  const k = (await P.zetKlaar([stuk, leeg.store, oud.store, nieuw.store], leeg.store, "n-1"))!;
  assert.deepEqual([k.versie, k.app, k.caddy], ["1.302", "eigen-cloud:1.302", "eigen-caddy:1.302"]);
  const script = leeg.lees("bootstrap/n-1.sh").toString();
  assert.ok(script.includes(nieuw.store.name)); assert.equal(spawnSync("bash", ["-n"], { input: script }).status, 0);
  assert.ok(P.kopieOpdracht(k).length < 1500, "past in elk opstartscript");
});

const draai = (tekst: string, env: Record<string, string> = {}) => new Promise<{ code: number | null; uit: string }>((klaar) => {
  const p = spawn("bash", ["-c", tekst], { env: { ...process.env, no_proxy: "127.0.0.1", NO_PROXY: "127.0.0.1", ...env } }); let uit = "";
  p.stdout.on("data", (d) => (uit += d)); p.stderr.on("data", (d) => (uit += d)); p.on("close", (code) => klaar({ code, uit }));
});
const docker = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"]).status === 0;

test("Docker laadt de kopie echt in, uit de opslag en ook uit de map van je kopie thuis", { skip: !docker && "geen Docker op deze machine" }, async () => {
  const o = await opslag(), v = `1.311.${process.pid}`, a = await maak(v), id = (naam: string) => spawnSync("docker", ["image", "inspect", naam, "--format", '{{index .Config.Labels "org.opencontainers.image.version"}}'], { encoding: "utf8" }).stdout.trim();
  await P.zetIn(o.store, a, P.bronnen([])); w.st.stuk = true;
  const weg = () => spawnSync("docker", ["rmi", `eigen-cloud:${v}`, `eigen-caddy:${v}`, "eigen-cloud:kopie", "eigen-caddy:kopie"]);
  try {
    const r = await draai(P.kopieOpdracht((await P.zetKlaar([o.store], o.store, "n-2"))!)); assert.equal(r.code, 0, r.uit);
    assert.deepEqual([id(`eigen-cloud:${v}`), id(`eigen-caddy:${v}`), id("eigen-cloud:kopie")], [v, v, v]);
    weg(); assert.equal(id(`eigen-cloud:${v}`), "");
    const map = path.join(data, "thuis");
    for (const k of o.keys().filter((x) => x.startsWith("programma/"))) { fs.mkdirSync(path.dirname(path.join(map, k)), { recursive: true }); fs.writeFileSync(path.join(map, k), o.lees(k)); }
    const t = await draai(`tar -C ${map}/programma -cf - oci-layout index.json manifest.json blobs | docker load`); assert.equal(t.code, 0, t.uit); assert.equal(id("eigen-cloud:kopie"), v);
  } finally { weg(); }
});

test("klopt er onderweg iets niet, dan laadt de server niets in", async () => {
  const o = await opslag(), a = await maak("1.301"), bin = path.join(data, "bin"), merk = path.join(data, "geladen"); await P.zetIn(o.store, a, P.bronnen([]));
  fs.mkdirSync(bin, { recursive: true }); fs.writeFileSync(path.join(bin, "docker"), `#!/bin/bash\ncat > ${merk}\n`, { mode: 0o755 });
  const env = { PATH: `${bin}:${process.env.PATH}` }, k = (await P.zetKlaar([o.store], o.store, "n-3"))!, laag = `programma/blobs/sha256/${P.ontleed(a).server.lagen[0].sha}`, goed = o.lees(laag), script = o.lees("bootstrap/n-3.sh");
  o.zet(laag, Buffer.from("iets anders")); assert.notEqual((await draai(P.kopieOpdracht(k), env)).code, 0); assert.equal(fs.existsSync(merk), false);
  o.zet(laag, goed); o.zet("bootstrap/n-3.sh", Buffer.concat([script, Buffer.from("\ntouch /tmp/x\n")])); assert.notEqual((await draai(P.kopieOpdracht(k), env)).code, 0); assert.equal(fs.existsSync(merk), false);
  o.zet("bootstrap/n-3.sh", script); const r = await draai(P.kopieOpdracht(k), env); assert.equal(r.code, 0, r.uit); assert.ok(fs.statSync(merk).size > 0);
});

test("een opslag op je eigen machine ruimt zelf de delen van een vorige versie op", async () => {
  const { ruimProgramma } = await import("../src/opslag/main.js"), { FsStore } = await import("../src/cluster/stores.js"), dir = path.join(data, "eigen"), s = new FsStore({ name: "eigen", type: "fs", purpose: "backup", dir }), a = await maak("1.301"), b = await maak("1.302");
  await P.zetIn(s, a, P.bronnen([])); await P.zetIn(s, b, P.bronnen([])); const n = async () => (await s.list("programma/")).length, alles = await n();
  assert.equal(await ruimProgramma(dir, 30), 0); assert.equal(await n(), alles);
  assert.equal(await ruimProgramma(dir, 30, Date.now() + 31 * 864e5), 5); assert.equal(await P.compleet(s, b), true);
  fs.writeFileSync(path.join(dir, "programma/nu.json"), "stuk"); assert.equal(await ruimProgramma(dir, 30, Date.now() + 90 * 864e5), 0, "weten we niet wat erbij hoort, dan blijft alles");
});

// ───────── De ronde ─────────

const R = await import("../src/cluster/programmaronde.js"), { default: Database } = await import("better-sqlite3");
const DAG = 864e5;
function cloud(stores: { store: unknown }[], versie: string) {
  process.env.EIGEN_VERSION = versie;
  const db = new Database(":memory:"), st = new Map<string, string>([["versies_gedraaid", JSON.stringify([{ version: versie, image: null, caddyImage: null, at: 1 }])]]);
  db.exec("CREATE TABLE cluster_jobs (id TEXT, type TEXT, state TEXT, params TEXT, status TEXT)");
  const svc = { db, stores: stores.map((s) => s.store), cfg: { image: { ref: `${NAAM}/eigen-cloud:latest`, caddyRef: `${NAAM}/eigen-caddy:latest` } }, getSetting: (k: string) => st.get(k), setSettingRaw: (k: string, v: string) => void st.set(k, v), opslagStil: () => false, raft: { isLeader: () => true } };
  return { svc: svc as never, st, db, stand: () => R.kopieStand(svc as never), draait: (v: string) => { process.env.EIGEN_VERSION = v; st.set("versies_gedraaid", JSON.stringify([{ version: v, image: null, caddyImage: null, at: 1 }])); } };
}

test("de ronde zet programma en code in elke opslag, hooguit eens per week, en eerder als het moet", async () => {
  const a = await opslag(), b = await opslag("backup"), nu = Date.now(); await geef("1.301", onze);
  const c = cloud([a, b], "1.301"), kijk = async (n: number) => { await R.programmaRonde(c.svc, n); return [(await P.leesKopie(a.store))?.versie, (await P.leesKopie(b.store))?.versie]; };
  assert.equal(R.programmaCheck(c.svc, nu), null, "nog niet aan toegekomen");
  assert.deepEqual(await kijk(nu), ["1.301", "1.301"]);
  assert.deepEqual(c.stand(), { [a.store.name]: { versie: "1.301", at: nu, code: true }, [b.store.name]: { versie: "1.301", at: nu, code: true } });
  const p = (await P.leesKopie(b.store))!; assert.equal(b.lees(P.codeSleutel(p.code!)).toString(), "de code");
  assert.match(R.programmaCheck(c.svc, nu)!.detail, /Staat in al je opslagplaatsen/);

  await geef("1.302", onze); c.draait("1.302");
  assert.deepEqual(await kijk(nu + 2 * DAG), ["1.301", "1.301"], "nog geen week oud");
  assert.deepEqual(await kijk(nu + 7 * DAG), ["1.302", "1.302"]);
  // Er mist een deel: dan meteen weer compleet. En terug naar een oudere versie: die komt ervoor in de plaats.
  const deel = `programma/blobs/sha256/${P.ontleed((await P.leesKopie(a.store))!).server.lagen[1].sha}`; await a.store.delete(deel);
  await kijk(nu + 8 * DAG + 1); assert.ok(a.keys().includes(deel)); assert.equal(await P.compleet(a.store, (await P.leesKopie(a.store))!), true);
  c.draait("1.301"); assert.deepEqual(await kijk(nu + 9 * DAG + 2), ["1.301", "1.301"]);
  // Een versie die niet meer mag (rustig.json) blijft geen week staan.
  c.draait("1.302"); assert.deepEqual(await kijk(nu + 10 * DAG + 3), ["1.301", "1.301"]);
  c.st.set("release_latest", JSON.stringify({ version: "1.302", image: "x", caddyImage: null, terug: "1.302" })); assert.deepEqual(await kijk(nu + 11 * DAG + 4), ["1.302", "1.302"]);
});

test("GitHub weg: een nieuwe opslagplaats krijgt de kopie van een andere, en Gezondheid zegt het als het lang niet lukt", async () => {
  const a = await opslag("backup"), b = await opslag(), nu = Date.now(); await geef("1.301", onze);
  await R.programmaRonde(cloud([a], "1.301").svc, nu);
  w.st.stuk = true; w.st.github = false; const c = cloud([a, b], "1.309"); await R.programmaRonde(c.svc, nu + 8 * DAG);
  assert.equal((await P.leesKopie(b.store))?.versie, "1.301"); assert.equal(await P.compleet(b.store, (await P.leesKopie(b.store))!), true); assert.equal(c.stand()[b.store.name].code, true);
  const leeg = await opslag(), d = cloud([leeg], "1.309"); await R.programmaRonde(d.svc, nu); assert.match(d.stand()[leeg.store.name].fout!, /antwoordt 502/);
  assert.equal(R.programmaCheck(d.svc, nu + DAG), null); assert.equal(R.programmaCheck(d.svc, nu + 3 * DAG)?.status, "warn");
});

test("opruimen: een vorige versie en de kopieën van vroeger, en nooit iets wat nog gebruikt kan worden", async () => {
  const a = await opslag(), nu = Date.now(), eerst = await maak("1.301"), dan = await maak("1.302");
  await P.zetIn(a.store, eerst, P.bronnen([])); await a.store.put("images/eigen-cloud.tar.gz", Buffer.from("x")); await a.store.put("images/anders.txt", Buffer.from("x")); await a.store.put("db/iets", Buffer.from("x"));
  await P.zetIn(a.store, dan, P.bronnen([]));
  assert.equal(await R.ruimOp(a.store, dan, nu), 0, "net neergezet: er kan nog een server mee beginnen");
  const oud = [...P.sleutelsVan(eerst)].filter((k) => !P.sleutelsVan(dan).has(k)); assert.equal(oud.length, 5);
  assert.equal(await R.ruimOp(a.store, dan, nu + 2 * DAG), 6);
  assert.equal(await P.compleet(a.store, dan), true); assert.deepEqual(a.keys().filter((k) => !k.startsWith("programma/")), ["db/iets", "images/anders.txt"]);
});

test("een eigen bouw of een versie die nog niet overal draait: dan gebeurt er niets", async () => {
  const a = await opslag(); await geef("1.301", onze);
  const eigen = cloud([a], "1.301"); (eigen.svc as { cfg: { image: { ref: string } } }).cfg.image.ref = "registry.bedrijf.nl/c/eigen-cloud:latest"; await R.programmaRonde(eigen.svc); assert.equal(R.programmaCheck(eigen.svc), null);
  const half = cloud([a], "1.301"); half.st.set("versies_gedraaid", JSON.stringify([{ version: "1.302", at: 1 }])); await R.programmaRonde(half.svc);
  const bezig = cloud([a], "1.301"); bezig.db.exec("INSERT INTO cluster_jobs VALUES ('u', 'update', '{}', '{}', 'running')"); await R.programmaRonde(bezig.svc);
  assert.deepEqual(a.keys(), []);
});

// ───────── Een eerste server beginnen ─────────

const { cloudConfig } = await import("../src/console/nieuwekluis.js"), { provisionFirstNode } = await import("../src/cluster/admin.js"), { imageSource } = await import("../src/cluster/jobs.js"), { userData } = await import("../src/cluster/cloudinit.js");
/** Het hele opstartscript op een nagebootste server. Alleen curl en het nakijken zijn echt; docker schrijft op wat het zou doen. */
async function server(script: string, pull: "lukt" | "lukt niet") {
  const map = fs.mkdtempSync(path.join(data, "server-")), bin = path.join(map, "bin"), log = path.join(map, "log"), opt = path.join(map, "opt"); fs.mkdirSync(bin); fs.mkdirSync(opt); fs.writeFileSync(log, "");
  const nep = (n: string, s = "") => fs.writeFileSync(path.join(bin, n), `#!/bin/bash\n${s}\n`, { mode: 0o755 });
  for (const n of ["sleep", "apt-get", "systemctl", "ufw", "usermod", "chage", "sysctl", "eigen-slot"]) nep(n);
  nep("docker", `echo "docker $*" >> ${log}\ncase "$1" in load) cat > /dev/null;; pull) ${pull === "lukt" ? "exit 0" : "exit 1"};; esac`);
  const veilig = script.replaceAll("/opt/eigen", `${opt}/eigen`).replaceAll("/etc/", `${opt}/etc/`).replaceAll("/usr/local/sbin", bin);
  for (const d of ["sysctl.d", "apt/apt.conf.d", "docker", "systemd/system", "ssh/sshd_config.d"]) fs.mkdirSync(path.join(opt, "etc", d), { recursive: true });
  const r = await draai(veilig, { PATH: `${bin}:${process.env.PATH}` });
  return { ...r, log: fs.readFileSync(log, "utf8"), compose: fs.existsSync(path.join(opt, "eigen/docker-compose.yml")) ? fs.readFileSync(path.join(opt, "eigen/docker-compose.yml"), "utf8") : "" };
}
async function eerste(o: Awaited<ReturnType<typeof opslag>>) {
  const c = cloudConfig({ domain: "voorbeeld.nl", mailbox: "rene", appPassword: "een-lang-wachtwoord-1" } as never); c.stores = [o.store.config]; c.providers = { hetzner: { token: "x" } } as never;
  let script = ""; await provisionFirstNode(c, { provider: "hetzner", region: "fsn1", size: "cx23", vernieuw: async (_id, s) => { script = s; return { serverId: "1", ipv4: "203.0.113.7" }; } });
  assert.ok(Buffer.byteLength(script) < 30_000, `opstartscript van ${Buffer.byteLength(script)} bytes`);
  return script;
}

test("de eerste server begint uit je eigen opslag als GitHub niet antwoordt", async () => {
  const o = await opslag("backup"); await P.zetIn(o.store, await maak("1.301"), P.bronnen([])); w.st.stuk = true; w.st.github = false;
  const r = await server(await eerste(o), "lukt niet");
  assert.equal(r.code, 0, r.uit); assert.doesNotMatch(r.log, /docker pull/); assert.match(r.log, /docker load\ndocker compose up -d/);
  assert.match(r.compose, /image: eigen-cloud:1\.301 {2}# eigen-app/); assert.match(r.compose, /image: eigen-caddy:1\.301 {2}# eigen-caddy/);
  // Zonder kopie blijft het een fout, vóórdat er iets besteld is.
  await assert.rejects(eerste(await opslag()), /antwoordt 502/);
});

test("doet GitHub het wel, dan gaat het zoals altijd; kan alleen de server er niet bij, dan gebruikt die de kopie", async () => {
  const o = await opslag(); await P.zetIn(o.store, await maak("1.301"), P.bronnen([])); const x = await geef("1.303", onze), script = await eerste(o);
  const goed = await server(script, "lukt"); assert.equal(goed.code, 0, goed.uit); assert.match(goed.log, new RegExp(`docker pull ${x.image}\ndocker pull ${x.caddyImage}\ndocker compose up -d`)); assert.doesNotMatch(goed.log, /docker load/); assert.ok(goed.compose.includes(x.image));
  const mis = await server(script, "lukt niet"); assert.equal(mis.code, 0, mis.uit); assert.match(mis.log, /docker load\ndocker compose up -d/); assert.match(mis.compose, /image: eigen-cloud:1\.301 {2}# eigen-app/); assert.match(mis.compose, /image: eigen-caddy:1\.301 {2}# eigen-caddy/);
  // Is er geen kopie, dan is mislukt gewoon mislukt: de server begint niet half.
  const leeg = await server(await eerste(await opslag()), "lukt niet"); assert.notEqual(leeg.code, 0); assert.doesNotMatch(leeg.log, /compose up/);
});

test("ook een server erbij in een draaiende cloud, en een tijdelijke scheidsrechter, kunnen zonder GitHub", async () => {
  const o = await opslag(); await P.zetIn(o.store, await maak("1.301"), P.bronnen([])); w.st.stuk = true; w.st.github = false;
  const c = cloud([o], "1.301"), bron = await imageSource(c.svc, o.store, "n-9"); assert.equal(bron.appImage, "eigen-cloud:1.301");
  const r = await server(userData({ ...(c.svc as { cfg: object }).cfg, cluster: "x", clusterPort: 7946, domain: "voorbeeld.nl", stores: [], providers: {}, dns: [] } as never, { nodeId: "n-9", kind: "witness", bootstrapUrl: "http://127.0.0.1:1/x", joinToken: "t", ...bron }), "lukt niet");
  assert.equal(r.code, 0, r.uit); assert.match(r.log, /docker load\ndocker compose up -d/); assert.doesNotMatch(r.compose, /eigen-caddy/);
  await assert.rejects(imageSource(c.svc, o.store), /antwoordt 502/, "zonder server erbij valt er niets klaar te zetten");
});
