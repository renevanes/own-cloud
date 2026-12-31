/**
 * Een oude computer als kastje bij een cloud die er al is, met het echte bestand voor het kastje: aanmelden zoals de app het doet, een taak kiezen, de schijf
 * laten wissen, kopiëren, de netwerkkabel eruit en erin, opnieuw starten van de vaste schijf, de stick eruit (dan moet er een duidelijke zin op het scherm
 * staan) en er weer in, weghalen, en de kopie terughalen van de schijf. Draait in kastje/proef-kopie.sh.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import sharp from "sharp";

const W = path.resolve(process.env.W!), KVM = fs.existsSync("/dev/kvm"), TRAAG = KVM ? 1 : 6, POORT = 8450, CLOUD = "https://10.0.2.2:8451", PW = "vier losse woorden achterelkaar", MASTER = crypto.randomBytes(32).toString("hex"), t0 = Date.now();
Object.assign(process.env, { DATA_DIR: path.join(W, "data"), MAIL_DOMAINS: "proef.test", MAIL_FROM: "rene@proef.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-proef" });
const zeg = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s`, ...a), slaap = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function wacht<T>(wat: string, sec: number, f: () => Promise<T | false | null | undefined> | T | false | null | undefined): Promise<T> {
  let fout: unknown; const tot = Date.now() + sec * TRAAG * 1000;
  while (Date.now() < tot) { try { const r = await f(); if (r) { zeg("✓", wat); return r; } } catch (e) { fout = e; } await slaap(1000); }
  await foto("mislukt").catch(() => {}); throw new Error(`Duurt te lang: ${wat}${fout ? ` (${(fout as Error).message})` : ""}`);
}

// ───────── De cloud die er al is ─────────
const { buildApp } = await import("../../src/server.js"), { setPassword, createToken } = await import("../../src/auth.js"), { db } = await import("../../src/db.js"), { setClusterService } = await import("../../src/cluster/routes.js");
const { keysFor } = await import("../../src/cluster/config.js"), { FsStore } = await import("../../src/cluster/stores.js"), { makeSnapshot } = await import("../../src/cluster/backup.js"), { encryptBuffer } = await import("../../src/cluster/crypto.js");
const { installReplication, setLease, setTerm } = await import("../../src/cluster/changelog.js"), { vergeetLijst } = await import("../../src/zekerheid/thuiskopie.js"), { terughalen } = await import("../../src/zekerheid/terughalen.js");
const keys = keysFor({ masterKey: MASTER }), opslag = path.join(W, "opslag"), store = new FsStore({ name: "s", type: "fs", purpose: "backup", dir: opslag } as never);
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 864e6);
const app = await buildApp(); setPassword(PW); const token = createToken(undefined, "proef");
setClusterService({ db, keys, dataDir: process.env.DATA_DIR, self: { id: "n-1" }, stores: [store], storeProgress: new Map(), event() {}, raft: { telefoonsEr: () => new Set(), isLeader: () => true, status: () => ({ leaderId: "n-1" }), peers: new Map() }, nodes: () => [], policy: () => ({ drillEveryDays: 7, retentionDays: 30 }), recoveryInfo: () => ({}), getSetting: () => undefined, cfg: { providers: {} } } as never);
const binnen = Number(new URL(await app.listen({ port: 0, host: "127.0.0.1" })).port);
https.createServer({ key: fs.readFileSync(path.join(W, "cloud.key")), cert: fs.readFileSync(path.join(W, "cloud.crt")) }, (q, s) => { const n = http.request({ port: binnen, method: q.method, path: q.url, headers: q.headers }, (r) => { s.writeHead(r.statusCode!, r.headers); r.pipe(s); }); n.on("error", () => s.destroy()); q.pipe(n); }).listen(8451, "0.0.0.0");
const ik = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() as any }; };
const inhoud = new Map<string, Buffer>();
async function zet(naam: string, b: Buffer) { inhoud.set(naam, b); await store.put(`blobs/files/${naam}`, await encryptBuffer(keys.blobs!, b)); vergeetLijst(); }
for (let i = 0; i < 300; i++) await zet(`klein-${i}.txt`, Buffer.from(`bestand ${i}`));
await zet("foto.jpg", crypto.randomBytes(40e6)); await store.put("manifest.enc", Buffer.from("manifest"));
for (const n of ["foto.jpg", "klein-12.txt"]) db.prepare("INSERT INTO files (user_id,is_folder,name,path,size,created,updated) VALUES (1,0,?,?,?,1,1)").run(n, `files/${n}`, inhoud.get(n)!.length);
const snap = await makeSnapshot(db, keys.db!, W); await store.put(snap.key, fs.readFileSync(snap.file));

// ───────── De nagebootste oude computer ─────────
let vm: ChildProcess | null = null; const QMP = path.join(W, "qmp.sock");
/** `van`: waar de computer als eerste van start. `stick`: zit hij erin? Met -boot strict kiest de computer nooit zelf iets anders, zoals een oude BIOS. */
function aan(van: "stick" | "schijf", stick = true) {
  fs.rmSync(QMP, { force: true });
  vm = spawn("qemu-system-x86_64", ["-machine", "pc", "-accel", KVM ? "kvm" : "tcg,thread=multi", "-cpu", "Conroe,-sse4.1,-sse4.2", "-smp", "4", "-m", "2048", "-display", "none", "-vga", "std", "-boot", "strict=on", "-serial", `file:${W}/serieel.log`, "-qmp", `unix:${QMP},server,nowait`,
    "-drive", `file=${W}/schijf.img,format=raw,if=none,id=vast,cache=unsafe`, "-device", "ich9-ahci,id=sata", "-device", `ide-hd,drive=vast,bus=sata.0,serial=5VE0ABCD,model=ST9320325AS${van === "schijf" ? ",bootindex=1" : ""}`,
    "-device", "usb-ehci,id=usb", "-drive", `file=${W}/stick.img,format=raw,if=none,id=stick,cache=unsafe`, ...(stick ? ["-device", `usb-storage,id=usbstick,drive=stick,bus=usb.0${van === "stick" ? ",bootindex=1" : ""}`] : []),
    "-netdev", `user,id=net,hostfwd=tcp:127.0.0.1:${POORT}-:443`, "-device", "e1000,netdev=net,id=kaart"], { stdio: "inherit" });
}
async function qmp(execute: string, args?: object) {
  const s = net.connect(QMP), regels: any[] = []; let rest = "";
  s.on("data", (d) => { const l = (rest + d).split("\n"); rest = l.pop()!; for (const x of l) if (x.trim()) regels.push(JSON.parse(x)); });
  await new Promise((g, m) => { s.once("connect", g); s.once("error", m); });
  try { for (const [e, a] of [["qmp_capabilities"], [execute, args]] as [string, object?][]) { const id = crypto.randomUUID(); s.write(`${JSON.stringify({ execute: e, arguments: a, id })}\n`); for (let i = 0; ; i++) { const r = regels.find((x) => x.id === id); if (r) { if (r.error) throw new Error(`${e}: ${r.error.desc}`); break; } if (i > 200) throw new Error(`${e}: geen antwoord`); await slaap(50); } } } finally { s.destroy(); }
}
async function uit() { const p = vm!; await qmp("system_powerdown"); await wacht("de computer gaat netjes uit", 120, () => p.exitCode !== null); }
const foto = async (naam: string) => { const f = path.join(W, "beelden", `${naam}.png`); await qmp("screendump", { filename: f, format: "png" }); await slaap(300); return f; };
/** Wat iemand op het aangesloten scherm leest. */
async function scherm(naam: string) {
  const f = await foto(naam), groot = path.join(W, "ocr.png"), { width } = await sharp(f).metadata(); await sharp(f).greyscale().negate().resize({ width: width! * 3, kernel: "cubic" }).toFile(groot);
  // Los ernaast: de cloud draait in dit programma en moet het kastje intussen kunnen antwoorden.
  return new Promise<string>((goed, mis) => { const p = spawn("tesseract", [groot, "-", "--psm", "6"], { env: { ...process.env, OMP_THREAD_LIMIT: "1" }, stdio: ["ignore", "pipe", "ignore"] }); let t = ""; p.stdout.on("data", (d) => { t += d; }); p.on("error", mis); p.on("close", () => goed(t.replace(/\s+/g, " "))); });
}

// ───────── Wat de app doet, op je eigen netwerk ─────────
const certificaat = () => new Promise<string>((goed, mis) => { const s = tls.connect({ host: "127.0.0.1", port: POORT, rejectUnauthorized: false, timeout: 8000 }, () => { goed(new crypto.X509Certificate(s.getPeerCertificate(true).raw).fingerprint256.replace(/:/g, "").toLowerCase()); s.destroy(); }); s.on("error", mis); s.on("timeout", () => { s.destroy(); mis(new Error("geen antwoord")); }); });
const kast = (method: string, pad: string, body?: unknown) => new Promise<{ code: number; json: any }>((goed, mis) => {
  const q = https.request({ host: "127.0.0.1", port: POORT, path: pad, method, rejectUnauthorized: false, timeout: 60_000, headers: body ? { "content-type": "application/json", "x-eigen-cloud": "app" } : {} }, (r) => { let t = ""; r.on("data", (d) => { t += d; }); r.on("end", () => { let json: any = null; try { json = JSON.parse(t); } catch { /* een bladzijde */ } goed({ code: r.statusCode!, json }); }); });
  q.on("error", mis); q.on("timeout", () => q.destroy(new Error("geen antwoord"))); q.end(body ? JSON.stringify(body) : undefined);
});
const ervan = async () => (await ik("GET", "/api/kastjes")).json.kastjes[0], sha = (f: string, n: number) => { const b = Buffer.alloc(n), fd = fs.openSync(f, "r"); fs.readSync(fd, b, 0, n, 0); fs.closeSync(fd); return crypto.createHash("sha256").update(b).digest("hex"); };

try {
  zeg(KVM ? "met kvm" : "zonder kvm, dat duurt langer"); const windows = sha(`${W}/schijf.img`, 4e6); aan("stick");
  const vinger = await wacht("de oude computer start van de stick en antwoordt", 240, certificaat);
  const s = await wacht("hij zegt dat hij vrij is, en te oud voor een eigen cloud", 120, async () => { const r = await kast("GET", "/kastje-stand.json"); return r.json?.fase === "oud" && r.json; });
  assert.deepEqual([s.vrij, s.eigen, s.rollen], [true, false, ["kopie"]]); await slaap(3000); assert.match(await scherm("1-vrij"), /te oud of te klein voor een eigen cloud/);
  const { code } = (await ik("POST", "/api/kastjes/code", { vinger })).json;
  assert.deepEqual(await kast("POST", "/kastje/aanmelden", { cloud: CLOUD, code: "ab".repeat(32) }), { code: 403, json: { fout: "code" } });
  assert.deepEqual(await kast("POST", "/kastje/aanmelden", { cloud: CLOUD, code }), { code: 200, json: { ok: true } }); zeg("✓ aangemeld met een code die één keer werkt");
  await wacht("een ander krijgt nee", 90, async () => (await kast("POST", "/kastje/aanmelden", { cloud: CLOUD, code })).json?.fout === "bezet");
  const k = await wacht("de cloud ziet de computer en zijn schijven", 120, async () => { const x = await ervan(); return x.stand.schijven.length === 2 && x; });
  zeg("gegevens:", JSON.stringify({ ...k.stand, schijven: k.stand.schijven.map((d: any) => [d.id, d.naam, d.bytes, d.inhoud, d.zelf]) })); assert.equal(k.stand.oud, true); assert.deepEqual(k.stand.kan, ["kopie"]);
  const d = k.stand.schijven.find((x: any) => !x.zelf); assert.deepEqual([d.id, d.inhoud, d.van], ["5VE0ABCD", "Windows", null]); assert.equal(sha(`${W}/schijf.img`, 4e6), windows, "zonder goedkeuring verandert er niets aan de schijf");
  await wacht("op het scherm staat dat hij nog geen taak heeft", 120, async () => /nog geen taak/.test(await scherm("2-aangemeld")));

  const kies = (o: object) => ik("POST", `/api/security/kastjes/${k.id}/rol`, { rol: "kopie", schijf: d.id, bytes: d.bytes, password: PW, ...o });
  assert.equal((await kies({})).code, 400, "zonder ja op het wissen"); assert.equal((await kies({ schijf: k.stand.schijven.find((x: any) => x.zelf).id, bytes: k.stand.schijven.find((x: any) => x.zelf).bytes, wissen: true })).code, 400, "nooit de stick"); assert.equal((await kies({ wissen: true })).code, 200);
  await wacht("gewist, en de kopie is compleet", 600, async () => { const x = await ervan(); return x.stand.kopie?.heel && x; }); const na = await ervan(); zeg("kopie:", JSON.stringify(na.stand.kopie));
  const heel = na.stand.kopie.totaal; assert.ok(heel >= 303 && na.stand.kopie.bestanden === heel); await wacht("start voortaan van de vaste schijf", 300, async () => (await ervan()).stand.start === "schijf"); await slaap(2000); await foto("3-klaar");

  await qmp("set_link", { name: "net", up: false }); zeg("de netwerkkabel eruit"); await zet("tijdens-storing.txt", Buffer.from("dit kwam erbij zonder kabel")); fs.rmSync(path.join(opslag, "blobs/files/klein-7.txt")); vergeetLijst(); const stil = (await ervan()).gezien;
  await wacht("het scherm zegt dat er geen verbinding is", 240, async () => /Geen netwerk|Geen verbinding/.test(await scherm("4-kabel-eruit"))); assert.equal((await ervan()).gezien, stil);
  await qmp("set_link", { name: "net", up: true }); await wacht("de kabel erin en hij is er weer", 240, async () => (await ervan()).gezien > stil); await ik("POST", `/api/kastjes/${k.id}/nu`);
  await wacht("wat er bij kwam is er, wat wegging staat apart", 240, async () => { const x = (await ervan()).stand.kopie; return x.bestanden === heel && x.totaal === heel && x.oud.bestanden >= 1; });

  await uit(); const weer = Date.now(); aan("schijf"); await wacht("de computer start van de vaste schijf, met de stick erin", 300, async () => { const x = await ervan(); return x.gezien > weer && x.stand.aan > weer - 5000 && x.stand.kopie?.klaar; }); await foto("5-van-de-schijf");
  await uit(); aan("schijf", false); await wacht("zonder stick staat er wat je moet doen", 180, async () => /USB-stick zit niet in deze computer/.test(await scherm("6-zonder-stick"))); zeg("scherm:", await scherm("6-zonder-stick"));
  const zonder = Date.now(); await slaap(15_000); assert.match(await scherm("6-zonder-stick"), /Steek de stick met Eigen Cloud er weer in/, "en het blijft staan");
  await qmp("device_add", { driver: "usb-storage", id: "usbweer", drive: "stick", bus: "usb.0" }); await wacht("de stick er weer in en het gaat vanzelf verder", 300, async () => (await ervan()).gezien > zonder && (await ervan()).stand.kopie?.klaar);

  // Weghalen in de cloud: de toegang stopt meteen, en de kopie blijft.
  assert.equal((await ik("DELETE", `/api/kastjes/${k.id}`)).code, 200); await wacht("het kastje is weer vrij", 180, async () => { const r = await kast("GET", "/kastje-stand.json"); return r.json?.vrij === true; }); await foto("7-weer-vrij"); await uit();
  const lus = spawnSync("losetup", ["-fP", "--show", `${W}/schijf.img`], { encoding: "utf8" }).stdout.trim(), M = path.join(W, "schijf"); spawnSync("udevadm", ["settle"]); fs.mkdirSync(M);
  try {
    const m = spawnSync("mount", ["-o", "ro", `${lus}p2`, M], { encoding: "utf8" }); assert.equal(m.status, 0, m.stderr);
    const kopie = path.join(M, fs.readdirSync(M).find((x) => x.startsWith("kopie-"))!), dag = fs.readdirSync(path.join(kopie, ".oud"))[0]; assert.ok(fs.existsSync(path.join(kopie, ".oud", dag, "blobs/files/klein-7.txt"))); assert.ok(!fs.readFileSync(path.join(kopie, "blobs/files/foto.jpg")).includes(inhoud.get("foto.jpg")!.subarray(0, 64)), "versleuteld op de schijf");
    for (const n of ["foto.jpg", "tijdens-storing.txt", "klein-12.txt"]) assert.ok(fs.readFileSync(path.join(kopie, "blobs/files", n)).equals(fs.readFileSync(path.join(opslag, "blobs/files", n))), n);
    const r = await terughalen(kopie, path.join(W, "terug"), MASTER); assert.equal(r.bestanden.checked, 2);
    for (const n of ["foto.jpg", "klein-12.txt"]) assert.ok(fs.readFileSync(path.join(W, "terug/files", n)).equals(inhoud.get(n)!), `${n} is weer zoals hij was`); zeg("✓ teruggehaald van de schijf:", JSON.stringify(r));
  } finally { spawnSync("umount", [M]); spawnSync("losetup", ["-d", lus]); }
  zeg("klaar");
} catch (e) { await foto("mislukt").catch(() => {}); console.error(e); process.exitCode = 1; } finally { if (vm && vm.exitCode === null) vm.kill("SIGKILL"); setClusterService(null as never); setTimeout(() => process.exit(), 1000).unref(); await app.close().catch(() => {}); process.exit(); }
