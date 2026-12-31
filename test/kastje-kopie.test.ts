/**
 * Een kastje dat bij een bestaande cloud hoort, van begin tot eind: de echte programma's van het kastje (kastje/host) tegen de echte cloud, met alleen de
 * schijf, Docker en het netwerk nagebootst. Aanmelden, een taak krijgen, de schijf wissen, kopiëren, uitvallen, wat er weg is bewaren, vol raken, weghalen,
 * en de kopie terughalen.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { waitFor } from "./helpers/cluster.js";
import { HOST, KAN, kastje } from "./helpers/kastjehost.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kastjekopie-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "zeker.test", MAIL_FROM: "rene@zeker.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const PW = "vier losse woorden achterelkaar", MASTER = crypto.randomBytes(32).toString("hex"), DAG = 864e5;

const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { keysFor } = await import("../src/cluster/config.js");
const { FsStore } = await import("../src/cluster/stores.js");
const { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot } = await import("../src/cluster/backup.js");
const { encryptBuffer } = await import("../src/cluster/crypto.js");
const { vergeetLijst } = await import("../src/zekerheid/thuiskopie.js");
const { terughalen } = await import("../src/zekerheid/terughalen.js");

const keys = keysFor({ masterKey: MASTER }), opslag = path.join(tmp, "opslag"), store = new FsStore({ name: "s", type: "fs", purpose: "backup", dir: opslag } as never);
const svc: any = { db, keys, dataDir: process.env.DATA_DIR, self: { id: "n-1" }, stores: [store], storeProgress: new Map(), event() {}, raft: { telefoonsEr: () => new Set(), isLeader: () => true, status: () => ({ leaderId: "n-1" }), peers: new Map() }, nodes: () => [], policy: () => ({ drillEveryDays: 7, retentionDays: 30 }), recoveryInfo: () => ({}), getSetting: () => undefined, cfg: { providers: {} } };
let app: Awaited<ReturnType<typeof buildApp>>, token = "", deur: https.Server, CLOUD = "", online = true;
const gevraagd: string[] = [];
const ik = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() as any }; };

before(async () => {
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc);
  const poort = Number(new URL(await app.listen({ port: 0, host: "127.0.0.1" })).port);
  // Een echt certificaat van een eigen uitgever: het kastje vertrouwt alleen wat klopt.
  const ssl = (...a: string[]) => execFileSync("openssl", a, { cwd: tmp, stdio: "ignore" });
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Proef CA", "-keyout", "ca.key", "-out", "ca.crt");
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-keyout", "c.key", "-out", "c.csr"); fs.writeFileSync(path.join(tmp, "san"), "subjectAltName=DNS:localhost");
  ssl("x509", "-req", "-in", "c.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-days", "2", "-extfile", "san", "-out", "c.crt");
  deur = https.createServer({ key: fs.readFileSync(path.join(tmp, "c.key")), cert: fs.readFileSync(path.join(tmp, "c.crt")) }, (q, s) => {
    if (!online) return void q.socket.destroy();
    gevraagd.push(`${q.method} ${q.url}`);
    const naar = http.request({ port: poort, method: q.method, path: q.url, headers: q.headers }, (r) => { s.writeHead(r.statusCode!, r.headers); r.pipe(s); }); naar.on("error", () => s.destroy()); q.pipe(naar);
  }).listen(0); CLOUD = `https://localhost:${(deur.address() as AddressInfo).port}`;
});
after(async () => { setClusterService(null as never); deur.closeAllConnections(); deur.close(); await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const zet = async (sleutel: string, inhoud: string | Buffer) => { await store.put(sleutel, await encryptBuffer(keys.blobs!, Buffer.from(inhoud))); vergeetLijst(); };
/** Een kastje met een lege schijf van 320 GB erin, zoals die van Rene: Windows erop. Alles wat er met de schijf gebeurt komt in het logboek. */
function metSchijf(env: Record<string, string> = {}) {
  const GB = 1e9, k = kastje({ env: { SSL_CERT_FILE: path.join(tmp, "ca.crt"), EIGEN_ELKE: "0.3", EIGEN_KOPIE_RONDE: "1", EIGEN_NALEZEN: "0", ...env } }), pad = k.p("sda");
  for (const x of ["", "1", "2"]) fs.writeFileSync(pad + x, "");
  const toon = (delen: object[], o: object = {}) => fs.writeFileSync(k.p("lsblk.json"), JSON.stringify({ blockdevices: [
    { name: "sdb", path: "/dev/sdb", type: "disk", size: 16 * GB, serial: "STICK1", model: "Ultra Fit", vendor: "SanDisk", tran: "usb", children: [{ path: "/dev/sdb1", fstype: "ext4", size: 15 * GB, mountpoints: ["/"] }] },
    { name: "sda", path: pad, type: "disk", size: 320 * GB, serial: "5VE0ABCD", wwn: null, model: "ST9320325AS", vendor: "ATA     ", tran: "sata", mountpoints: [null], children: delen, ...o },
  ] }));
  const klaar = { path: `${pad}2`, uuid: "kopie-uuid", label: "eigen-kopie", fstype: "ext4", size: 318 * GB, mountpoints: [null] };
  toon([{ path: `${pad}1`, uuid: "WIN", label: "Windows", fstype: "ntfs", size: 319 * GB, mountpoints: [null] }]);
  const log = k.p("gedaan.log");
  for (const n of ["wipefs", "mkfs.vfat", "udevadm", "e2fsck", "sfdisk"]) k.nep(n, `echo "${n} $*" >> "${log}"; [ ${n} != sfdisk ] || cat >> "${log}"`);
  fs.writeFileSync(k.p("na.json"), JSON.stringify({ blockdevices: [JSON.parse(k.lees("lsblk.json")).blockdevices[0], { ...JSON.parse(k.lees("lsblk.json")).blockdevices[1], children: [klaar] }] }));
  k.nep("mkfs.ext4", `echo "mkfs.ext4 $*" >> "${log}"; cp "${k.p("na.json")}" "${k.p("lsblk.json")}"`);
  k.nep("mount", `echo "mount $*" >> "${log}"; touch "${k.root}/mounts/$(basename "\${@: -1}")"; case "$*" in */kijken) cp "${k.root}/kopie/EIGEN-KOPIE.json" "${k.root}/kijken/" 2>/dev/null;; esac; true`);
  k.nep("smartctl", `echo '{"smart_status":{"passed":true}}'`);
  const stand = async () => (await ik("GET", "/api/kastjes")).json.kastjes[0], meld = async (body: unknown, koppen: Record<string, string> = { "x-eigen-cloud": "app" }) => {
    const r = await fetch(`http://127.0.0.1:${k.lees("poort")}/kastje/aanmelden`, { method: "POST", headers: { "content-type": "application/json", ...koppen }, body: JSON.stringify(body) }); return { code: r.status, json: await r.json() as any };
  };
  const vinger = () => new crypto.X509Certificate(k.lees("web", "kastje.crt")).fingerprint256.replace(/:/g, "").toLowerCase();
  const erbij = async () => { await waitFor("het loket", () => fs.existsSync(k.p("poort")) && fs.existsSync(k.p("web", "kastje.crt")) && fs.existsSync(k.p("avahi", "eigen-cloud.service")), 20_000, 50); const { code } = (await ik("POST", "/api/kastjes/code", { vinger: vinger() })).json; return meld({ cloud: CLOUD, code }); };
  const rol = async (o: object = {}) => ik("POST", `/api/security/kastjes/${(await stand()).id}/rol`, { rol: "kopie", schijf: "5VE0ABCD", bytes: 320 * GB, wissen: true, password: PW, ...o });
  const kopie = () => k.p("kopie", fs.readdirSync(k.p("kopie")).find((f) => f.startsWith("kopie-"))!);
  return { ...k, toon, klaar, stand, meld, erbij, rol, kopie, vinger };
}
const weg = async () => { db.exec("DELETE FROM kastjes; DELETE FROM kastje_codes"); };

test("van aanmelden tot een kopie die terug te halen is, met uitval ertussen, en weer weghalen", { skip: !KAN }, async () => {
  fs.mkdirSync(path.join(tmp, "data", "files"), { recursive: true });
  installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 1e9);
  db.prepare("INSERT INTO files (user_id,is_folder,name,path,size,created,updated) VALUES (1,0,?,?,?,1,1)").run("7.txt", "files/7.txt", 9);
  const snap = await makeSnapshot(db, keys.db!, tmp); await store.put(snap.key, fs.readFileSync(snap.file)); await store.put("manifest.enc", Buffer.from("manifest"));
  for (let i = 0; i < 60; i++) await zet(`blobs/files/${i}.txt`, `bestand ${i}`);
  const k = metSchijf(); k.start();

  // Nog van niemand: dat ziet de app, en een ander dan de app komt er niet door.
  await waitFor("zegt dat het vrij is", () => JSON.parse(k.lees("web", "wacht", "stand.json")).vrij === true, 20_000, 50); assert.match(k.lees("avahi", "eigen-cloud.service"), /_eigen-cloud\._tcp.*vrij=1/s);
  await waitFor("het loket", () => fs.existsSync(k.p("poort")), 20_000, 50);
  const code = "ab".repeat(32);
  assert.equal((await k.meld({ cloud: CLOUD, code }, {})).code, 400, "een website kan dit niet"); assert.equal((await k.meld({ cloud: CLOUD, code }, { "x-eigen-cloud": "app", origin: "https://kwaad.test" })).code, 400);
  for (const cloud of ["http://localhost", "https://a@b.test", "https://b.test/pad", "ftp://x", 5]) assert.equal((await k.meld({ cloud, code })).code, 400, String(cloud));
  assert.deepEqual(await k.meld({ cloud: CLOUD, code }), { code: 403, json: { fout: "code" } }, "een code die niet van je cloud komt");
  assert.deepEqual((await k.erbij()), { code: 200, json: { ok: true } });

  // Vanaf nu heet het anders op het netwerk, draait er geen cloud op, en krijgt een tweede nee.
  await waitFor("zegt dat het van iemand is", () => JSON.parse(k.lees("web", "wacht", "stand.json")).fase === "lid", 20_000, 50);
  assert.match(k.lees("avahi", "eigen-cloud.service"), /_eigen-kastje\._tcp/); assert.doesNotMatch(k.lees("avahi", "eigen-cloud.service"), /vrij=1|_eigen-cloud/); assert.ok(!k.lees("web", "wacht", "stand.json").includes("localhost"), "bij welke cloud het hoort staat er niet");
  await waitFor("zonder eigen cloud", () => !/eigen-app/.test(k.lees("docker-compose.yml")), 10_000, 50); assert.match(k.lees("docker-compose.yml"), /eigen-caddy/);
  assert.equal(fs.statSync(k.p("koppeling.json")).mode & 0o077, 0); assert.deepEqual(await waitFor("bezet", async () => { const r = await k.meld({ cloud: CLOUD, code }).catch(() => null); return r?.code === 409 && r; }, 10_000, 100), { code: 409, json: { fout: "bezet" } });
  const s = (await waitFor("de cloud kent de schijf", async () => { const x = await k.stand(); return x.stand.schijven.length === 2 && x; }, 20_000, 100)) as any;
  assert.deepEqual(s.stand.schijven.map((d: any) => [d.id, d.naam, d.bytes, d.inhoud, d.zelf, d.van]), [["STICK1", "SanDisk Ultra Fit", 16e9, "", true, null], ["5VE0ABCD", "ST9320325AS", 320e9, "Windows", false, null]]);
  await new Promise((r) => setTimeout(r, 800)); assert.ok(!/wipefs|mkfs|mount -t/.test(k.gedaan()), "zonder taak blijft de schijf zoals hij is"); assert.ok(!gevraagd.some((x) => x.includes("/lijst")));

  // De taak: eerst wissen wat de eigenaar aanwees, dan ophalen.
  assert.equal((await k.rol()).code, 200);
  const klaar = (await waitFor("de kopie is compleet", async () => { const x = await k.stand(); return x.stand.kopie?.heel && x; }, 30_000, 100)) as any;
  assert.equal(klaar.stand.kopie.heel, Number(/-(\d+)\.snap$/.exec(snap.key)![1])); assert.equal(klaar.stand.kopie.bestanden, 63);
  const g = k.gedaan(); assert.equal(g.split("mkfs.ext4").length, 2); assert.match(g, new RegExp(`wipefs -a -f ${k.p("sda")}\\n`)); assert.match(g, /type=ef, bootable/); assert.ok(!g.includes("/dev/sdb"), "de stick blijft met rust");
  assert.match(k.lees("scherm.txt"), /hoort bij een Eigen Cloud/);

  // Je internet valt uit, en er gaat intussen wat weg in de cloud. Daarna gaat het vanzelf verder.
  online = false; await zet("blobs/files/nieuw.txt", "nieuw"); fs.rmSync(path.join(opslag, "blobs/files/3.txt")); await zet("blobs/files/4.txt", "ineens een heel andere inhoud"); vergeetLijst();
  await waitFor("merkt het", () => /Geen verbinding met je cloud/.test(k.lees("scherm.txt")), 20_000, 100); online = true;
  await waitFor("weer bij", () => fs.existsSync(path.join(k.kopie(), "blobs/files/nieuw.txt")) && !fs.existsSync(path.join(k.kopie(), "blobs/files/3.txt")), 30_000, 100);
  const dag = new Date().toISOString().slice(0, 10); assert.deepEqual(fs.readdirSync(path.join(k.kopie(), ".oud", dag, "blobs/files")).sort(), ["3.txt", "4.txt"], "wat weg of anders is staat apart");
  const nu = (await waitFor("de stand", async () => { const x = await k.stand(); return x.stand.kopie?.oud.bestanden === 2 && x; }, 10_000, 100)) as any;
  assert.ok(nu.stand.kopie.oud.tot > Date.now() + 29.9 * DAG); assert.equal(nu.stand.kopie.veel, false);

  // De stekker eruit en er weer in: verder zonder nog eens te wissen, en zonder alles opnieuw te halen.
  await k.stop(); for (const f of fs.readdirSync(k.p("mounts"))) fs.rmSync(k.p("mounts", f)); gevraagd.length = 0; await zet("blobs/files/na.txt", "na de herstart"); k.start();
  await waitFor("na de herstart", () => fs.existsSync(path.join(k.kopie(), "blobs/files/na.txt")), 30_000, 100);
  assert.equal(k.gedaan().split("mkfs.ext4").length, 2, "niet nog eens gewist"); assert.deepEqual(gevraagd.filter((x) => x.includes("/bestand")), ["GET /api/thuiskastje/bestand?naam=blobs%2Ffiles%2Fna.txt"]);

  // Weghalen: het geheim is weg, de kopie niet, en het kastje is weer vrij.
  const id = (await k.stand()).id; assert.equal((await ik("DELETE", `/api/kastjes/${id}`)).code, 200);
  await waitFor("weer vrij", () => !fs.existsSync(k.p("koppeling.json")) && JSON.parse(k.lees("web", "wacht", "stand.json")).vrij === true, 30_000, 100); assert.ok(!fs.existsSync(k.p("rol.json"))); assert.ok(fs.existsSync(path.join(k.kopie(), "manifest.enc")));
  await k.stop();

  // En dan waar het om gaat: alles terug uit alleen deze map.
  const r = await terughalen(k.kopie(), path.join(tmp, "terug"), MASTER); assert.equal(r.tot! > 0, true); assert.ok(fs.existsSync(path.join(tmp, "terug", "eigen-cloud.sqlite")));
  assert.deepEqual([r.bestanden.total, r.bestanden.checked], [1, 1]); assert.equal(fs.readFileSync(path.join(tmp, "terug", "files", "7.txt"), "utf8"), "bestand 7", "weer leesbaar, zoals het in de cloud stond");

  // Opnieuw aanmelden: op de schijf staat al een kopie, dus die gaat gewoon verder. Ook als de cloud toch om wissen vraagt.
  k.start(); await waitFor("het loket is er weer", async () => (await k.meld({}).catch(() => null))?.code === 400, 20_000, 100); assert.equal((await k.erbij()).code, 200);
  await waitFor("herkent de kopie", async () => (await k.stand())?.stand.schijven[1]?.van === "deze", 20_000, 100); assert.equal((await k.rol()).json.schijf.id, "5VE0ABCD");
  db.prepare("UPDATE kastjes SET schijf = json_set(schijf, '$.wissen', json('true')) WHERE ingetrokken IS NULL").run();
  await waitFor("wissen geweigerd", async () => (await k.stand()).stand.kopie?.reden === "schijf-anders", 20_000, 100); assert.equal(k.gedaan().split("mkfs.ext4").length, 2);
  await k.stop(); await weg();
});

test("alleen de schijf die de eigenaar aanwees wordt gewist", { skip: !KAN }, async () => {
  const k = metSchijf(), py = (keus: object) => spawnSync("python3", ["-I", "-c", `import sys; sys.dont_write_bytecode = True; sys.path.insert(0, ${JSON.stringify(HOST)})
import json, schijf
try:
    schijf.wis(json.loads(sys.argv[1])); print("gewist")
except schijf.Mis as e: print(e.reden)`, JSON.stringify(keus)], { env: { ...process.env, PATH: `${k.p("bin")}:${process.env.PATH}`, EIGEN_ROOT: k.root }, encoding: "utf8" }).stdout.trim().split("\n").at(-1);
  const goed = { id: "5VE0ABCD", bytes: 320e9, wissen: true, keuze: "keuze-1" };
  assert.equal(py({ ...goed, id: "STICK1", bytes: 16e9 }), "schijf-anders", "de stick met het systeem"); assert.equal(py({ ...goed, bytes: 1 }), "schijf-anders"); assert.equal(py({ ...goed, id: "weg" }), "schijf-weg"); assert.equal(py({ ...goed, keuze: "../x" }), "schijf-anders");
  k.toon([{ path: k.p("sda1"), fstype: "ntfs", mountpoints: ["/media/x"] }]); assert.equal(py(goed), "schijf-bezig");
  k.toon([k.klaar]); assert.equal(py(goed), "schijf-anders", "een kopie wordt nooit gewist"); assert.ok(!/wipefs|mkfs/.test(k.gedaan()));
  k.toon([]); assert.equal(py(goed), "gewist"); k.toon([]); assert.equal(py(goed), "schijf-anders", "één keuze is één keer wissen");
});

test("een te oude computer haalt geen cloud op, maar kan wel een kopie bewaren", { skip: !KAN }, async () => {
  const proc = fs.mkdtempSync(path.join(tmp, "proc-")), info = (vlaggen: string, kb: number) => { fs.writeFileSync(path.join(proc, "cpuinfo"), `model name\t: Intel(R) Atom(TM) CPU D525   @ 1.80GHz\nflags\t\t: fpu ${vlaggen} ssse3 lm\n`); fs.writeFileSync(path.join(proc, "meminfo"), `MemTotal:        ${kb} kB\n`); };
  info("sse2", 2_000_000); const k = metSchijf({ EIGEN_PROC: proc, EIGEN_MACHINE: "x86_64" }); k.start();
  await waitFor("zegt het", () => JSON.parse(k.lees("web", "wacht", "stand.json")).fase === "oud", 20_000, 50); const s = JSON.parse(k.lees("web", "wacht", "stand.json")); assert.deepEqual([s.vrij, s.eigen, s.rollen], [true, false, ["kopie"]]);
  await waitFor("op het scherm", () => /te oud of te klein voor een eigen cloud/.test(k.lees("scherm.txt")), 10_000, 100); assert.ok(!k.gehaald.some((x) => x.includes("eigen-cloud")), "geen 600 MB voor niets");
  assert.equal((await k.erbij()).code, 200); await waitFor("in de cloud", async () => { const x = await k.stand(); return x?.stand.oud === true && x.stand.processor.includes("D525"); }, 20_000, 100); await k.stop(); await weg();
  info("sse4_2", 500_000); const klein = metSchijf({ EIGEN_PROC: proc, EIGEN_MACHINE: "x86_64" }); klein.start(); await waitFor("te klein", () => /Zet de stick in een andere/.test(klein.lees("scherm.txt")), 20_000, 100); await klein.stop();
});

/** Wat er in een kopie gebeurt over weken en maanden: de klok van het kastje zetten we zelf. */
test("wat weg is blijft staan zolang het moet: het kastje bepaalt de datum, niet de cloud", { skip: !KAN }, () => {
  const r = spawnSync("python3", ["-I", path.resolve(import.meta.dirname, "helpers/kopie_proef.py"), HOST, path.join(tmp, "klok")], { encoding: "utf8", env: { ...process.env, EIGEN_ROOT: path.join(tmp, "klok") } });
  assert.equal(r.status, 0, r.stderr + r.stdout); assert.match(r.stdout, /alles goed/);
});

test("zonder de stick zegt een kastje dat van de vaste schijf start wat je moet doen, met alleen wat er dan is", { skip: !KAN }, async () => {
  // Voor het systeem er is zijn er geen grep, sed of andere hulpjes. Staat er toch een in het script, dan vindt de shell hem hier ook niet.
  const w = fs.mkdtempSync(path.join(tmp, "stick-")), p = (n: string) => path.join(w, n), nep = (n: string, inhoud: string) => fs.writeFileSync(p(n), `#!/bin/sh\n${inhoud}\n`, { mode: 0o755 });
  fs.writeFileSync(p("scherm"), ""); fs.writeFileSync(p("regel"), "root=UUID=aaaa-1 ro quiet eigen.schijf=1\n");
  nep("blkid", `echo x >> ${p("keer")}; [ "$1" = -U ] && [ -e ${p("er")} ] && echo /dev/sdb1; exit 0`); nep("mkdir", ""); nep("uname", "echo 6"); nep("mount", "exit 1"); nep("umount", "");
  const zet = (regel = p("regel")) => spawnSync("/bin/sh", [path.join(HOST, "start", "eigen-stick")], { env: { PATH: w, EIGEN_REGEL: regel, EIGEN_SCHERM: p("scherm"), EIGEN_KEUS: p("keus") }, encoding: "utf8", timeout: 20_000 });
  fs.writeFileSync(p("sleep"), `#!/bin/sh\necho x >> ${p("tel")}\nN=0; while read -r _; do N=$((N + 1)); done < ${p("tel")}; [ "$N" -lt 20 ] || : > ${p("er")}\n`, { mode: 0o755 });
  const r = zet(); assert.equal(r.status, 0); assert.equal(r.stderr, ""); const s = fs.readFileSync(p("scherm"), "utf8");
  assert.match(s, /De USB-stick zit niet in deze computer/); assert.match(s, /De USB-stick is er weer/);
  fs.writeFileSync(p("anders"), "root=UUID=aaaa-1 ro quiet\n"); fs.writeFileSync(p("scherm"), ""); assert.equal(zet(p("anders")).status, 0); assert.equal(fs.readFileSync(p("scherm"), "utf8"), "", "van de stick zelf gestart: niets te zeggen");
});
