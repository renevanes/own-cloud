/**
 * Een cloud die thuis op een kastje draait (src/kastje): de eerste start in de browser, daarna een gewone cloud zonder domein en zonder internet, een schijf als
 * back-up, en terughalen met alleen de herstelsleutel. Het deel buiten de container (kastje/host) doen we hier na; dat heeft zijn eigen proef (kastje-host.test.ts).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import QRCode from "qrcode";
import { freePort, waitFor } from "./helpers/cluster.js";
import { leesMetBlad } from "../src/console/herstelsleutel.js";
import { adresNaam, kastjeConfig, THUISDOMEIN } from "../src/kastje/config.js";
import { leesSleutel } from "../src/kastje/terug.js";
import { kastjeControles } from "../src/kastje/gezond.js";
import type { Check } from "../src/health.js";

const root = path.resolve(import.meta.dirname, ".."), base = fs.mkdtempSync(path.join(os.tmpdir(), "kastje-")), brug = path.join(base, "brug"), schijven = path.join(base, "schijven");
const WACHT = "thuis-wachtwoord-1", SCHIJF = "1f2e3d4c-aaaa-bbbb-cccc-0123456789ab";
let kind: ChildProcess, url = "", token = "", sleutel = "", gastheer: NodeJS.Timeout, gevraagd: string[] = [];
const vraag = async (pad: string, body?: unknown, kop: Record<string, string> = {}) => {
  const r = await fetch(url + pad, { method: body === undefined ? "GET" : "POST", redirect: "manual", headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...kop }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const t = await r.text(); return { status: r.status, kop: r.headers, tekst: t, j: (() => { try { return JSON.parse(t); } catch { return null; } })() };
};
const start = async () => {
  const log = fs.openSync(path.join(base, "log.txt"), "a");
  kind = spawn(process.execPath, ["--import", "tsx", path.join(root, "src/main.ts")], { cwd: root, stdio: ["ignore", log, log], env: { ...process.env, KASTJE: "1", KASTJE_BRUG: brug, KASTJE_SCHIJVEN: schijven, DATA_DIR: path.join(base, "data"), HTTP_PORT: new URL(url).port, CLUSTER_PORT: String(await freePort()), CLUSTER_CONFIG: "", NODE_ID: "", CLUSTER_FAST: "1", DISABLE_SMTP: "1", DISABLE_IMAP: "1" } });
};
/** Het deel van het kastje dat buiten de container draait: zegt wat er is, en antwoordt op een briefje. */
const stand = (over: object = {}) => fs.writeFileSync(path.join(brug, "stand.json"), JSON.stringify({ v: 1, adressen: ["192.168.1.20"], naam: "eigencloud.local", vinger: "ab".repeat(32), code: "VOWK XK5L", apparaat: "Raspberry Pi 5", schijven: [{ id: SCHIJF, naam: "Reisschijf", bytes: 5e11, soort: "exfat", kan: true, gekozen: false, aan: false, vrij: null, ...over }, { id: null, naam: "Oude schijf", bytes: 1e11, soort: "", kan: false, gekozen: false, aan: false, vrij: null }] }));

before(async () => {
  for (const m of [brug, schijven, path.join(base, "data")]) fs.mkdirSync(m, { recursive: true });
  url = `http://127.0.0.1:${await freePort()}`; stand();
  gastheer = setInterval(() => {
    const f = path.join(brug, "opdracht.json"); if (!fs.existsSync(f)) return;
    const o = JSON.parse(fs.readFileSync(f, "utf8")); fs.unlinkSync(f); gevraagd.push(o.doe);
    if (o.doe === "schijf") { fs.mkdirSync(path.join(schijven, o.schijf), { recursive: true }); stand({ gekozen: true, aan: true, vrij: 4e11 }); }
    fs.writeFileSync(path.join(brug, "uitslag.json"), JSON.stringify({ id: o.id, ok: true, fout: null }));
  }, 50);
  await start();
  await waitFor("het kastje antwoordt", async () => (await vraag("/healthz")).status === 200);
});
after(() => { clearInterval(gastheer); kind?.kill("SIGKILL"); if (!process.env.LAAT) fs.rmSync(base, { recursive: true, force: true }); });

test("een leeg kastje vraagt alleen een naam en een wachtwoord", async () => {
  assert.equal((await vraag("/")).kop.get("location"), "/kastje/");
  const p = await vraag("/kastje/"); assert.equal(p.status, 200); assert.match(p.kop.get("content-security-policy") ?? "", /default-src 'none'/);
  assert.deepEqual((await vraag("/api/kastje")).j, { kastje: "nieuw", schijven: [{ id: SCHIJF, naam: "Reisschijf", bytes: 5e11 }] });
  assert.equal((await vraag("/healthz?klaar=1")).status, 503, "er is nog geen cloud");
  assert.equal((await vraag("/api/me")).status, 401);
  assert.equal((await vraag("/api/kastje/nieuw", { naam: "Anna", wachtwoord: "kort" })).status, 400);
  assert.equal((await vraag("/api/kastje/nieuw", { naam: "Anna", wachtwoord: WACHT }, { "sec-fetch-site": "cross-site" })).status, 403, "een andere site mag je kastje niet instellen");
  const r = await vraag("/api/kastje/nieuw", { naam: "Anna de Vries", wachtwoord: WACHT }); assert.equal(r.status, 200, r.tekst);
  sleutel = r.j.sleutel; assert.match(sleutel, /^[0-9a-f]{64}$/);
});

test("daarna staat je cloud er, met jou als eigenaar", async () => {
  await waitFor("de cloud start", async () => (await vraag("/healthz?klaar=1")).status === 200);
  assert.equal((await vraag("/api/kastje/nieuw", { naam: "Boef", wachtwoord: "nog-een-wachtwoord" })).status, 401, "wie daarna komt kan het kastje niet overnemen");
  token = (await vraag("/api/login", { password: WACHT })).j.token; assert.ok(token);
  const { user, mailFrom } = (await vraag("/api/me")).j; assert.deepEqual([user.name, user.owner, user.kastje, mailFrom], ["Anna de Vries", true, true, `anna@${THUISDOMEIN}`]);
  // De app komt langs een eigen lijn binnen; een ander apparaat moet het echte adres horen, en de code om te koppelen heeft ook de vingerafdruk.
  assert.equal(user.cloudAdres, "https://192.168.1.20");
  assert.equal((await vraag("/api/settings/app-qr")).tekst, await QRCode.toString(`https://renevanes.github.io/own-cloud/kastje.html#a=192.168.1.20&v=${"ab".repeat(32)}`, { type: "svg", margin: 1, color: { dark: "#1c2b2d", light: "#ffffff" } }));
  const conf = JSON.parse(fs.readFileSync(path.join(base, "data", "cluster.json"), "utf8")); assert.ok(!conf.initialSettings, "je wachtwoord blijft niet in het bestand staan");
  assert.equal(fs.statSync(path.join(base, "data", "cluster.json")).mode & 0o077, 0, "de sleutels zijn alleen voor het programma zelf");
});

test("zonder schijf werkt alles, en zegt Gezondheid één ding", async () => {
  assert.ok((await vraag("/api/taken/lijsten", { naam: "Schijf kopen" })).status < 300, "bewaren lukt ook zonder back-up");
  const c = (await vraag("/api/health?fresh=1")).j.checks as Check[];
  assert.deepEqual(c.filter((x) => x.status === "fail").map((x) => x.id), []);
  assert.deepEqual(c.filter((x) => x.id.startsWith("backup")).map((x) => [x.id, x.status]), [["backup.schijf", "warn"]]);
  const k = (await vraag("/api/kastje")).j; assert.deepEqual([k.kastje, k.backups, k.sleutel, k.code], [true, [], true, "VOWK XK5L"]);
  assert.deepEqual(k.schijven.map((s: any) => [s.id, s.kan]), [[SCHIJF, true], [null, false]]);
  assert.equal((await vraag("/api/kastje/schijf", { id: "aaaa-bestaat-niet" })).status, 404);
  assert.equal((await vraag("/api/kastje/schijf", { id: "../../etc" })).status, 400);
});

test("een schijf kiezen: alles gaat er versleuteld op, en is terug te halen met alleen de herstelsleutel", async () => {
  assert.equal((await vraag("/api/kastje/schijf", { id: SCHIJF })).status, 200); assert.deepEqual(gevraagd, ["schijf"]);
  const dir = path.join(schijven, SCHIJF, "Eigen Cloud"), k = () => vraag("/api/kastje").then((r) => r.j);
  await waitFor("de back-up is bij", async () => { const b = (await k()).backups[0]; return b?.aan && b.achter === 0 && !b.stil && fs.existsSync(path.join(dir, "admin-config.enc")); });
  assert.deepEqual((await k()).schijven.map((s: any) => s.id), [null], "de gekozen schijf staat niet meer bij de rest");
  await waitFor("terughalen is geprobeerd", async () => (await vraag("/api/backuptests")).j.doelen.find((d: any) => d.id === "terug").stand !== "nooit");
  const alles = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name)));
  assert.ok(!alles.some((b) => b.includes("Schijf kopen") || b.includes(sleutel)), "op de schijf is niets te lezen");
  const store = { name: "x", type: "fs" as const, dir };
  assert.equal((await leesMetBlad(sleutel, store)).cluster, "thuis");
  await assert.rejects(leesMetBlad("0".repeat(64), store));
  const c = (await vraag("/api/health?fresh=1")).j.checks as Check[]; assert.equal(c.find((x) => x.id === "backup.spread")?.status, "ok"); assert.ok(!c.some((x) => x.id === "backup.schijf"));
});

test("de herstelsleutel komt pas na je wachtwoord, en alleen voor de eigenaar", async () => {
  assert.equal((await vraag("/api/security/kastje-sleutel", { password: "fout-wachtwoord" })).status, 400);
  assert.equal((await vraag("/api/security/kastje-sleutel", { password: WACHT })).j.sleutel, sleutel);
  const t = token; token = ""; for (const p of ["/api/kastje/doe", "/api/kastje/los", "/api/security/kastje-sleutel"]) assert.equal((await vraag(p, p.endsWith("doe") ? { doe: "uit" } : { password: WACHT })).status, 401, p); token = t;
  assert.ok(!gevraagd.includes("uit"));
});

test("na uit en aan staat alles er nog, en uitzetten vraagt het kastje zelf", async () => {
  const dood = new Promise((r) => kind.once("exit", r)); kind.kill("SIGTERM"); await dood; await start();
  const taken = await waitFor("de cloud is er weer", async () => { const r = await vraag("/api/taken/lijsten"); return r.status === 200 && r.tekst; }); assert.match(taken, /Schijf kopen/);
  await waitFor("uitzetten", async () => (await vraag("/api/kastje/doe", { doe: "uit" })).status === 200); assert.equal(gevraagd.at(-1), "uit");
  assert.equal((await vraag("/api/kastje/los", { id: SCHIJF })).status, 200);
  const k = (await vraag("/api/kastje")).j; assert.deepEqual(k.backups, []);
});

test("is je kastje stuk, dan ga je op een leeg kastje verder met de schijf en je herstelsleutel", async () => {
  const dood = new Promise((r) => kind.once("exit", r)); kind.kill("SIGKILL"); await dood;
  fs.renameSync(path.join(base, "data"), path.join(base, "oud")); fs.mkdirSync(path.join(base, "data")); token = ""; stand(); await start();
  await waitFor("het lege kastje antwoordt", async () => (await vraag("/api/kastje")).j?.kastje === "nieuw");
  const terug = (s: string, schijf = SCHIJF) => vraag("/api/kastje/terug", { schijf, sleutel: s });
  assert.equal((await terug(sleutel.slice(1))).status, 400);
  const mis = await terug("0".repeat(64)); assert.equal(mis.status, 400); assert.match(mis.j.error, /hoort niet bij/);
  assert.equal((await terug(sleutel, "aaaa-bestaat-niet")).status, 404);
  assert.equal((await vraag("/api/kastje/terug", { schijf: SCHIJF, sleutel }, { "sec-fetch-site": "cross-site" })).status, 403);
  const kern = path.join(schijven, SCHIJF); fs.renameSync(path.join(kern, "Eigen Cloud"), path.join(kern, "weg"));
  assert.match((await terug(sleutel)).j.error, /geen back-up/); fs.renameSync(path.join(kern, "weg"), path.join(kern, "Eigen Cloud"));
  // Zoals iemand hem van papier overtypt.
  const papier = sleutel.toUpperCase().match(/.{8}/g)!.map((g) => `${g.slice(0, 4)} ${g.slice(4)}`).join("\n").replace(/0/g, "O");
  const r = await terug(papier); assert.equal(r.status, 200, r.tekst);
  await waitFor("de cloud is terug", async () => (await vraag("/healthz?klaar=1")).status === 200);
  token = (await waitFor("inloggen met het oude wachtwoord", async () => (await vraag("/api/login", { password: WACHT })).j?.token)) as string;
  assert.match((await vraag("/api/taken/lijsten")).tekst, /Schijf kopen/);
  assert.equal((await vraag("/api/security/kastje-sleutel", { password: WACHT })).j.sleutel, sleutel, "je papier blijft geldig");
  await waitFor("en bewaart weer op dezelfde schijf", async () => { const b = (await vraag("/api/kastje")).j?.backups; return b?.length === 1 && b[0].aan && b[0].achter === 0 && !b[0].stil; });
  assert.ok((await vraag("/api/taken/lijsten", { naam: "Op het nieuwe kastje" })).status < 300);
});

test("naam, adres en gezondheid zonder cloud eromheen", () => {
  assert.deepEqual(["", "abc", "g".repeat(64), "AB".repeat(32), "Oo Il-".repeat(16)].map(leesSleutel), [null, null, null, "ab".repeat(32), "0011".repeat(16)]);
  assert.deepEqual(["Anna de Vries", "René", "Ömer", "李", " "].map(adresNaam), ["anna", "rene", "omer", "ik", "ik"]);
  const a = kastjeConfig({ naam: "Anna", wachtwoord: WACHT }), b = kastjeConfig({ naam: "Anna", wachtwoord: WACHT });
  assert.notEqual(a.masterKey, b.masterKey); assert.notEqual(a.masterKey, a.kastje.sleutel); assert.ok(!JSON.stringify(a).includes(WACHT)); assert.equal(a.policy.minDataNodes, 1);
  const check = (id: string, status: Check["status"] = "warn"): Check => ({ id, group: "Back-up", title: id, status, detail: "", fix: { action: "x", label: "x" } });
  const l = [check("domain", "fail"), check("mail.relay"), check("backup.snapshot"), check("backup.drill"), check("cluster.nodes", "ok")]; kastjeControles(l, 0);
  assert.deepEqual(l.map((c) => [c.id, c.status, !!c.fix]), [["domain", "skip", false], ["mail.relay", "skip", false], ["backup.schijf", "warn", false], ["cluster.nodes", "ok", true]]);
});

test("een link of adres op een scherm werkt ook buiten de app (cloudAdres, niet location.origin)", () => {
  // Hier gaat het om de pagina zelf of om de app op deze telefoon, niet om een adres dat iemand doorgeeft.
  const MAG = new Set(["features/apps.js", "features/naarapp.js", "features/zelfcontrole.js", "schermen/inloggen.js"]), web = path.resolve(import.meta.dirname, "../web");
  const fout = ["features", "schermen", "uitbreidingen", "stukken"].flatMap((m) => (fs.readdirSync(path.join(web, m), { recursive: true }) as string[]).map((f) => `${m}/${f}`))
    .filter((f) => f.endsWith(".js") && !MAG.has(f) && /\blocation\.(origin|host)\b/.test(fs.readFileSync(path.join(web, f), "utf8")));
  assert.deepEqual(fout, [], "neem cloudAdres() uit web/shared/cloudadres.js: bij een kastje thuis staat er in de app een adres dat nergens anders werkt");
});

test("de zoekbalk noemt op een kastje geen schermen die er niet zijn, ook niet in de uitleg", async () => {
  const { wijzers } = await import("../src/wegwijzer/index.js"), k = { eigenaar: true, kosten: true, logboek: true, app: true, taal: "nl" } as Parameters<typeof wijzers>[0], was = process.env.KASTJE;
  const naar = () => new Set(wijzers(k).map((w) => w.naar)), gewoon = naar();
  try {
    process.env.KASTJE = "1"; const kast = naar();
    for (const s of ["kosten", "profiel", "naarapp", "clouds"]) { assert.ok(gewoon.has(`#instellingen/${s}`), s); assert.ok(!kast.has(`#instellingen/${s}`), s); }
    assert.ok(kast.has("#instellingen/kastje") && !gewoon.has("#instellingen/kastje"));
  } finally { if (was === undefined) delete process.env.KASTJE; else process.env.KASTJE = was; }
});
