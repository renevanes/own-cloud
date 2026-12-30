/**
 * De echte app op een Android-toestel en het echte kastje (het bestand dat iemand op een stick zet, in een nagebootste oude computer) samen op één netwerk, met
 * echte clouds op internet. Hier komt alles samen wat de andere proeven los van elkaar bekijken: vinden, "Is dit van jou?", het certificaat, en het adres en
 * de code doorgeven. Alles op de telefoon gaat met tikken op het scherm.
 *
 *   npx tsx test/toestel/kastje.ts <apk> <map uit kastje-huis.sh>      (.github/workflows/kastje-app.yml)
 *
 * Wat hier niet echt is: de wifi en de telefoon zijn nagebootst, en de app vertrouwt voor deze proef ook de uitgever van de twee clouds.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { _android, type Page } from "@playwright/test";
import "./verbinding.js";

const [apk, map] = process.argv.slice(2), W = path.resolve(map, "huis"), PKG = "nl.eigencloud.app", MIJN = "https://cloud.proef.test", ANDER = "https://anders.proef.test", PW = "vier losse woorden achterelkaar", MAC = "52:54:00:77:00:02";
const uit = path.resolve("toestel-uitvoer"), t0 = Date.now(); fs.mkdirSync(uit, { recursive: true });
const zeg = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s`, ...a), slaap = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function wacht<T>(wat: string, sec: number, f: () => T | Promise<T>): Promise<NonNullable<T>> {
  let laatst: unknown; const eind = Date.now() + sec * 1000;
  while (Date.now() < eind) { try { const r = await f(); if (r) { zeg("✓", wat); return r as NonNullable<T>; } laatst = r; } catch (e) { laatst = (e as Error).message; } await slaap(700); }
  throw new Error(`Duurt te lang: ${wat} (${String(JSON.stringify(laatst)).slice(0, 300)})`);
}
/** De acht tekens op het scherm van het kastje, uit het certificaat dat er echt hangt. */
const controlecode = (v: string) => Array.from({ length: 8 }, (_, i) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[Number(BigInt(`0x${v.slice(0, 10)}`) >> BigInt(5 * (7 - i)) & 31n)]).join("").replace(/^.{4}/, "$& ");
const root = (...a: string[]) => execFileSync("sudo", a, { stdio: ["ignore", "ignore", "inherit"] });

// ───────── De telefoon ─────────
const adb = (...a: string[]) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20, timeout: 90_000 }), sh = (o: string) => adb("shell", o).trim();
const foto = (naam: string) => fs.writeFileSync(path.join(uit, `${naam}.png`), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20, timeout: 20_000 }));
function scherm() {
  const xml = sh("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; [ -s /sdcard/ui.xml ] || uiautomator dump --compressed /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml 2>/dev/null || true");
  return [...xml.matchAll(/<node [^>]*>/g)].map(([n]) => { const at = (k: string) => new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1] ?? "", b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(at("bounds"))!.slice(1).map(Number); return { text: (at("text") || at("content-desc")).trim(), x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, h: b[3] - b[1] }; }).filter((n) => n.text && n.h > 0);
}
async function tik(re: RegExp, sec = 25) { const n = await wacht(`"${re.source}" op het scherm`, sec, () => scherm().find((x) => re.test(x.text))); sh(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`); await slaap(700); }
let film: ChildProcess | null = null, page = null as unknown as Page;
/** Wat er op de telefoon te zien is, voor wie het later wil bekijken. Android neemt hooguit drie minuten achter elkaar op. */
async function neemOp(naam: string) { sh("rm -f /sdcard/film.mp4"); film = spawn("adb", ["shell", "screenrecord", "--time-limit", "180", "--size", "540x1200", "--bit-rate", "3000000", "/sdcard/film.mp4"], { stdio: "ignore" }); await slaap(1500); return async () => { sh("pkill -INT screenrecord || true"); await slaap(2500); adb("pull", "/sdcard/film.mp4", path.join(uit, `${naam}.mp4`)); film = null; }; }

// ───────── De clouds ─────────
const helpers: ChildProcess[] = [], tokens = new Map<string, string>();
function vraag(url: string, o: { method?: string; body?: unknown; kop?: Record<string, string>; los?: boolean } = {}) {
  return new Promise<{ code: number; json: any }>((goed, mis) => {
    const q = https.request(url, { method: o.method ?? "GET", timeout: 60_000, agent: false, ...(o.los ? { rejectUnauthorized: false } : { ca: fs.readFileSync(path.join(W, "ca.crt")) }), headers: { ...(o.body ? { "content-type": "application/json" } : {}), ...o.kop } }, (r) => { let t = ""; r.on("data", (d) => { t += d; }); r.on("end", () => { let json: any = null; try { json = JSON.parse(t); } catch { /* geen JSON */ } goed({ code: r.statusCode!, json }); }); });
    q.on("error", mis); q.on("timeout", () => q.destroy(new Error("geen antwoord"))); q.end(o.body ? JSON.stringify(o.body) : undefined);
  });
}
async function cloud(wie: string, ip: string) {
  helpers.push(spawn("node", ["--import", "tsx", "test/toestel/kastjecloud.ts"], { stdio: ["ignore", fs.openSync(path.join(uit, `${wie}.log`), "a"), "inherit"], env: { ...process.env, HUIS: W, WIE: wie, IP: ip, WACHTWOORD: PW } }));
  const basis = `https://${wie}.proef.test`; await wacht(`${basis} draait`, 90, async () => (await vraag(`${basis}/healthz`)).code === 200);
  tokens.set(basis, (await vraag(`${basis}/api/login`, { method: "POST", body: { password: PW } })).json.token);
}
const bij = async (basis: string, method: string, pad: string, body?: unknown) => { const r = await vraag(basis + pad, { method, body, kop: { authorization: `Bearer ${tokens.get(basis)}` } }); assert.ok(r.code < 300, `${method} ${pad}: ${r.code} ${JSON.stringify(r.json)}`); return r.json; };
const kastjesVan = async (basis: string) => (await bij(basis, "GET", "/api/kastjes")).kastjes as any[];

// ───────── Het kastje ─────────
let doos: ChildProcess | null = null; const QMP = path.join(W, "qmp.sock");
function zetAan() {
  doos = spawn("qemu-system-x86_64", ["-machine", "pc", "-accel", "kvm", "-cpu", "Conroe,-sse4.1,-sse4.2", "-smp", "2", "-m", "2048", "-display", "none", "-vga", "std", "-serial", `file:${uit}/kastje-serieel.log`, "-qmp", `unix:${QMP},server,nowait`,
    "-drive", `file=${W}/schijf.img,format=raw,if=none,id=vast,cache=unsafe`, "-device", "ich9-ahci,id=sata", "-device", "ide-hd,drive=vast,bus=sata.0,serial=5VE0ABCD,model=ST9320325AS",
    "-device", "usb-ehci,id=usb", "-drive", `file=${W}/stick.img,format=raw,if=none,id=stick,cache=unsafe`, "-device", "usb-storage,drive=stick,bus=usb.0,bootindex=1",
    "-netdev", "tap,id=net,ifname=tap-kastje,script=no,downscript=no", "-device", `e1000,netdev=net,id=kaart,mac=${MAC}`], { stdio: "inherit" });
}
async function qmp(execute: string, args?: object) {
  const s = net.connect(QMP); let t = ""; s.on("data", (d) => { t += d; }); await new Promise((g, m) => { s.once("connect", g); s.once("error", m); });
  try { for (const [e, a] of [["qmp_capabilities"], [execute, args]] as [string, object?][]) { const id = crypto.randomUUID(); s.write(`${JSON.stringify({ execute: e, arguments: a, id })}\n`); for (let i = 0; !t.includes(id); i++) { if (i > 200) throw new Error(`${e}: geen antwoord`); await slaap(50); } const r = t.split("\n").find((l) => l.includes(id))!; if (r.includes('"error"')) throw new Error(r); } } finally { s.destroy(); }
}
const doosFoto = (naam: string) => qmp("screendump", { filename: path.join(uit, `${naam}.png`), format: "png" });
/** Welk adres gaf de router aan het kastje? */
const adres = () => fs.readFileSync(path.join(W, "adressen"), "utf8").split("\n").map((l) => l.split(" ")).find((l) => l[1] === MAC)?.[2];
const vingerOp = (ip: string) => new Promise<string>((goed, mis) => { const s = tls.connect({ host: ip, port: 443, rejectUnauthorized: false, timeout: 5000 }, () => { goed(new crypto.X509Certificate(s.getPeerCertificate(true).raw).fingerprint256.replace(/:/g, "").toLowerCase()); s.destroy(); }); s.on("error", mis); s.on("timeout", () => { s.destroy(); mis(new Error("geen antwoord")); }); });

const dlg = () => page.locator("#kastjeDlg[open]"), tekst = async () => (await dlg().innerText({ timeout: 3000 })).replace(/\s+/g, " ");
const zegt = (re: RegExp, sec = 60) => wacht(`de app zegt: ${re.source}`, sec, async () => re.test(await tekst()));
/** De app helemaal opnieuw openen, zoals een tik op het pictogram. */
async function open() {
  sh(`am force-stop ${PKG}`); await slaap(1000); sh(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${PKG}/.MainActivity`);
  const [toestel] = await _android.devices(); page = await (await toestel.webView({ pkg: PKG })).page(); page.setDefaultTimeout(25_000); page.on("dialog", (d) => void d.accept());
}

let goed = false;
try {
  await cloud("cloud", "198.51.100.10"); await cloud("anders", "198.51.100.11"); zetAan();
  sh("svc data disable; settings put system screen_off_timeout 1800000; svc power stayon true; settings put system show_touches 1");
  await wacht("de telefoon zit op de wifi van thuis", 60, () => /192\.168\.77\./.test(sh("ip -4 addr show wlan0"))); zeg("telefoon:", /192\.168\.77\.\d+/.exec(sh("ip -4 addr show wlan0"))![0]);
  const ip = await wacht("de router gaf het kastje een adres", 180, adres), stand = async () => (await vraag(`https://${ip}/kastje-stand.json`, { los: true })).json;
  await wacht("het kastje is klaar en van niemand", 240, async () => (await stand())?.vrij === true); const vinger = await vingerOp(ip), code = controlecode(vinger); zeg("kastje:", ip, "controlecode", code); await doosFoto("kastje-scherm-vrij");

  // ── Verbinden met de cloud die er al is
  adb("install", "-r", apk); sh(`cmd locale set-app-locales ${PKG} --user 0 --locales nl-NL`); await open();
  await page.locator("#haveCloud").click(); await page.locator("#connect input[name=address]").fill(MIJN); await page.locator("#connect button").click();
  await page.locator("#password").fill(PW); await page.locator("#loginForm button.primary").click(); await page.locator("#app").waitFor(); zeg("✓ ingelogd in", MIJN);

  // ── Vinden: de eerste keer vraagt Android of de app in huis mag kijken
  const naarKastjes = async () => { await page.evaluate(() => { location.hash = "#mail"; }); await slaap(400); await page.evaluate(() => { location.hash = "#instellingen/kastjes"; }); await page.locator("[data-zoek]").waitFor(); await page.locator("[data-zoek]").scrollIntoViewIfNeeded(); };
  await naarKastjes(); await wacht("zonder toestemming zoekt de app niet", 20, async () => /mag niet in je thuisnetwerk kijken/.test(await page.locator("[data-sec=kastjes]:not(a)").innerText()));
  await tik(/^Zoeken$/); await tik(/^Verder$/i); await tik(/^(allow|toestaan)$/i);
  await zegt(/Is dit van jou\?/); assert.ok((await tekst()).includes(code), `de controlecode op de telefoon is die van het kastje: ${await tekst()}`); foto("1-is-dit-van-jou");

  // ── Opnieuw openen: nu vindt hij het vanzelf. Dan gaat de app niet alle adressen langs, dus dit komt van wat het kastje op het netwerk rondroept.
  await open(); await page.locator("#app").waitFor(); await zegt(/Is dit van jou\?/); assert.ok((await tekst()).includes(code)); zeg("✓ vanzelf gevonden na het openen van de app");

  // ── Een ander apparaat op hetzelfde adres, met een ander certificaat, dat op alles ja zegt
  await qmp("set_link", { name: "net", up: false }); root("ip", "addr", "add", `${ip}/32`, "dev", "br-thuis");
  const post: string[] = []; let verbonden = 0;
  const vreemd = https.createServer({ key: fs.readFileSync(path.join(W, "vreemd.key")), cert: fs.readFileSync(path.join(W, "vreemd.crt")) }, (q, s) => { let t = ""; q.on("data", (d) => { t += d; }); q.on("end", () => { post.push(`${q.method} ${q.url} ${t}`); s.setHeader("content-type", "application/json"); s.end('{"ok":true}'); }); });
  vreemd.on("connection", (s) => { if (!s.remoteAddress?.endsWith(ip)) verbonden++; s.on("error", () => {}); }); vreemd.on("tlsClientError", () => {});
  await new Promise<void>((r) => vreemd.listen(443, ip, r)); root("arping", "-A", "-c", "3", "-I", "br-thuis", ip); assert.notEqual(await vingerOp(ip), vinger); verbonden = 0;
  await tik(/^Ja, van mij$/); await zegt(/Het kastje geeft geen antwoord/, 100); foto("2-ander-certificaat");
  assert.ok(verbonden > 0, "de app kwam wel bij het andere apparaat uit"); assert.deepEqual(post, [], "maar stuurde het niets, ook geen code");
  assert.deepEqual((await bij(MIJN, "GET", "/__test/codes")).map((c: any) => [c.vinger, c.gebruikt]), [[vinger, 0]]); assert.equal((await kastjesVan(MIJN)).length, 0); zeg("✓ ander certificaat:", verbonden, "keer verbonden, niets verstuurd");
  vreemd.closeAllConnections(); await new Promise((r) => vreemd.close(r)); root("ip", "addr", "del", `${ip}/32`, "dev", "br-thuis"); await qmp("set_link", { name: "net", up: true });
  await wacht("het echte kastje is er weer", 120, async () => await vingerOp(ip) === vinger && (await stand()).vrij); await wacht("ook voor de telefoon", 60, () => / 0% packet loss/.test(sh(`ping -c 1 -W 2 ${ip} || true`)));

  // ── Een code die te laat komt
  await bij(MIJN, "POST", "/__test/verlopen", { aan: true }); await tik(/^Probeer opnieuw$/); await zegt(/De code was verlopen/, 90); foto("3-code-verlopen");
  assert.equal((await kastjesVan(MIJN)).length, 0); assert.equal((await stand()).vrij, true, "het kastje is nog van niemand"); await bij(MIJN, "POST", "/__test/verlopen", { aan: false });

  // ── Terwijl de vraag nog openstaat neemt iemand anders in huis hem, voor een andere cloud
  const { code: zijn } = await bij(ANDER, "POST", "/api/kastjes/code", { vinger }); const eerst = await vraag(`https://${ip}/kastje/aanmelden`, { method: "POST", los: true, kop: { "x-eigen-cloud": "app" }, body: { cloud: ANDER, code: zijn } }); assert.deepEqual([eerst.code, eerst.json], [200, { ok: true }]);
  await wacht("het kastje hoort bij de andere cloud", 90, async () => (await stand())?.fase === "lid" && (await kastjesVan(ANDER))[0]?.gezien);
  await tik(/^Probeer opnieuw$/); await zegt(/hoort al bij een andere cloud\. Diegene kan niet bij jouw gegevens/, 90); foto("4-al-van-een-ander"); assert.equal((await kastjesVan(MIJN)).length, 0); assert.equal((await kastjesVan(ANDER)).length, 1);
  await tik(/^Sluiten$/); await naarKastjes(); await tik(/^Zoeken$/); const rij = page.locator("[data-sec=kastjes]:not(a) li", { hasText: code });
  await wacht("bij het zoeken staat er ook dat het van een ander is", 60, async () => /hoort al bij een andere cloud/.test(await rij.innerText()) && !await rij.locator("button").count()); foto("5-zoeken-van-een-ander");

  // ── Die haalt het weg en het is weer van niemand. De app vraagt het vanzelf bij het openen, en nu lukt het
  await bij(ANDER, "DELETE", `/api/kastjes/${(await kastjesVan(ANDER))[0].id}`); await wacht("het kastje is weer van niemand", 180, async () => (await stand())?.vrij === true);
  await open(); await page.locator("#app").waitFor(); const stop = await neemOp("app-en-kastje"); await zegt(/Is dit van jou\?/); await slaap(1500);
  await tik(/^Ja, van mij$/); await zegt(/Wat gaat dit kastje doen\?/, 90); const [k] = await kastjesVan(MIJN); assert.equal(k.vinger, vinger); assert.equal(k.rol, null, "zonder taak mag het nog nergens bij"); await zegt(/ST9320325AS.*Windows/); await slaap(1500); assert.match(page.url(), /#instellingen\/kastjes$/, "de app staat nu bij Kastjes thuis"); foto("6-taak-kiezen");
  await page.locator("#kastjeDlg [name=password]").fill(PW); await tik(/^Verder$/); await zegt(/Mag deze schijf leeg\?.*ST9320325AS/); foto("7-schijf-wissen"); await slaap(1000); await tik(/^Ja, wis deze schijf$/);
  await wacht("de kopie is compleet", 420, async () => (await kastjesVan(MIJN))[0].stand.kopie?.heel); await wacht("en dat staat in de app", 90, async () => /De kopie is bij/.test(await page.locator("[data-sec=kastjes]:not(a)").innerText())); await page.locator(".kastje-een").scrollIntoViewIfNeeded(); foto("8-de-kopie-is-bij"); await slaap(1500); await stop(); await doosFoto("kastje-scherm-klaar");
  zeg("klaar"); goed = true;
} catch (e) {
  console.log(`::error::${(e as Error).message.replace(/\n/g, " ").slice(0, 900)}`); console.error(e);
  for (const f of [() => foto("mislukt"), () => zeg("scherm:", scherm().map((x) => x.text).join(" | ").slice(0, 1500)), () => zeg("wifi:", sh("ip -4 addr show wlan0; ip neigh; ping -c 1 -W 2 cloud.proef.test; dumpsys connectivity | grep -i 'default network' | head -3")), () => fs.writeFileSync(path.join(uit, "logcat.txt"), adb("logcat", "-d")), () => doosFoto("kastje-mislukt")]) try { await f(); } catch (x) { zeg("  ", (x as Error).message.slice(0, 200)); }
} finally { (film as ChildProcess | null)?.kill(); doos?.kill("SIGKILL"); for (const h of helpers) h.kill("SIGTERM"); setTimeout(() => process.exit(goed ? 0 : 1), 1000); }
