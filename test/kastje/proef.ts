/**
 * Een kastje van begin tot eind, zoals iemand het thuis doet: aanzetten, wachten tot de cloud er is, naam en wachtwoord kiezen, een USB-schijf voor de back-up,
 * opnieuw starten, en kijken of alles er nog staat. Draait in .github/workflows/kastje.yml tegen het echte bestand voor het kastje.
 *
 *   ADRES=https://127.0.0.1:8443 QMP=/tmp/qmp.sock BEELDEN=map npx tsx test/kastje/proef.ts
 *
 * QMP (alleen bij een nagebootste computer): de USB-schijf eruit trekken en een foto van het aangesloten beeldscherm.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { chromium, type Page } from "playwright";
import sharp from "sharp";

const ADRES = process.env.ADRES!, u = new URL(ADRES), BEELDEN = process.env.BEELDEN ?? "kastje-beelden", WACHT = "proef-wachtwoord-1", t0 = Date.now();
fs.mkdirSync(BEELDEN, { recursive: true });
const zeg = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s`, ...a), slaap = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function wacht<T>(wat: string, sec: number, f: () => Promise<T | false | null | undefined> | T | false | null | undefined): Promise<T> {
  let fout: unknown; const tot = Date.now() + sec * 1000;
  while (Date.now() < tot) { try { const r = await f(); if (r) { zeg("✓", wat); return r; } } catch (e) { fout = e; } await slaap(1000); }
  await foto("mislukt").catch(() => {}); throw new Error(`Duurt te lang: ${wat}${fout ? ` (${(fout as Error).message})` : ""}`);
}
/** Het certificaat van het kastje, zoals de app het ook als eerste bekijkt. */
const certificaat = () => new Promise<crypto.X509Certificate>((goed, mis) => {
  const s = tls.connect({ host: u.hostname, port: Number(u.port || 443), rejectUnauthorized: false, timeout: 5000 }, () => { goed(new crypto.X509Certificate(s.getPeerCertificate(true).raw)); s.destroy(); });
  s.on("error", mis); s.on("timeout", () => { s.destroy(); mis(new Error("geen antwoord")); });
});
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const code = (vinger: string) => { let n = BigInt(`0x${vinger.slice(0, 10)}`), uit = ""; for (let i = 0; i < 8; i++) { uit = B32[Number(n & 31n)] + uit; n >>= 5n; } return `${uit.slice(0, 4)} ${uit.slice(4)}`; };

/** Een opdracht voor de nagebootste computer. */
async function qmp(...cmd: [string, object?][]) {
  if (!process.env.QMP) return false;
  const s = net.connect(process.env.QMP), regels: any[] = []; let rest = "";
  s.on("data", (d) => { const l = (rest + d).split("\n"); rest = l.pop()!; for (const x of l) if (x.trim()) regels.push(JSON.parse(x)); });
  await new Promise((g, m) => { s.once("connect", g); s.once("error", m); });
  try {
    for (const [execute, args] of [["qmp_capabilities"] as [string], ...cmd]) {
      const id = crypto.randomUUID(); s.write(`${JSON.stringify({ execute, arguments: args, id })}\n`);
      for (let i = 0; ; i++) { const r = regels.find((x) => x.id === id); if (r) { if (r.error) throw new Error(`${execute}: ${r.error.desc}`); break; } if (i > 100) throw new Error(`${execute}: geen antwoord`); await slaap(50); }
    }
    return true;
  } finally { s.destroy(); } // er past er maar één tegelijk op deze lijn
}
const fotoVan = (naam: string) => path.resolve(BEELDEN, `${naam}-scherm.png`), foto = (naam: string) => qmp(["screendump", { filename: fotoVan(naam), format: "png" }]);
/** Leest de code op het aangesloten beeldscherm, zoals een telefoon dat doet. */
async function schermcode() {
  await foto("code"); const { default: jsQR } = await import(new URL("../../web/kluis/hulp/qrlezer.mjs", import.meta.url).href);
  const { data, info } = await sharp(fotoVan("code")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height, { inversionAttempts: "attemptBoth" })?.data as string | undefined;
}

const cert = await wacht("het kastje antwoordt", 420, certificaat), vinger = cert.fingerprint256.replace(/:/g, "").toLowerCase();
const pin = crypto.createHash("sha256").update(cert.publicKey.export({ type: "spki", format: "der" })).digest("base64");
const b = await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${pin}`] });
const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, locale: "nl-NL", timezoneId: "Europe/Amsterdam", serviceWorkers: "block" })).newPage();
p.on("dialog", (d) => void d.accept());
const beeld = (naam: string, q: Page = p) => q.screenshot({ path: path.join(BEELDEN, `${naam}.png`) });

await p.goto(ADRES); await beeld("1-wachten"); await foto("1"); zeg("wachtscherm:", (await p.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 160));
let toen = "";
await wacht("je cloud is opgehaald en vraagt een naam", 480, async () => {
  if (await p.locator("#naam").isVisible()) return true;
  const nu = (await p.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 120); if (nu !== toen) zeg("intussen:", toen = nu); // zo staat in het logboek waar het blijft hangen
  await slaap(4000); return false;
});
await beeld("2-begin"); await foto("2");
if (process.env.QMP) {
  // Verdergaan met een back-up: het lege kastje koppelt de schijf aan, kijkt erop en laat hem weer los.
  await p.click("#had"); await p.waitForSelector("#schijven label", { timeout: 60_000 }); await p.locator("#schijven input").first().check(); await p.fill("#sleutel", "0".repeat(64)); await p.click("#terug .hoofd");
  await wacht("op de lege schijf staat nog geen back-up", 60, async () => { const t = await p.locator("#mis2").innerText().catch(() => ""); if (t && !/geen back-up/.test(t)) throw new Error(t); return !!t; }); await beeld("2-terug"); await p.click("#toch");
}
await p.fill("#naam", "Anna de Vries"); await p.fill("#wachtwoord", WACHT); await p.click("#wie .hoofd");
await p.waitForSelector("#blad:not([hidden])"); const sleutel = (await p.locator("#groepen").innerText()).replace(/\s+/g, ""); assert.ok(sleutel.length >= 64); await beeld("3-sleutel");
await p.click("#bewaard"); await p.waitForSelector("#app:not([hidden])", { timeout: 120_000 }); zeg("✓ ingelogd in de eigen cloud"); await slaap(2000); await beeld("4-vandaag");

const vraag = (pad: string, body?: unknown) => p.evaluate(async ([pad, body]) => { const r = await fetch(pad as string, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); return { status: r.status, j: await r.json().catch(() => null) }; }, [pad, body] as const);
const kast = async () => { const r = await vraag("/api/kastje"); if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(r.j)}`); return r.j; };
assert.ok((await vraag("/api/taken/lijsten", { naam: "Op het kastje bewaard" })).status < 300);
const k = await wacht("het kastje vertelt waar het staat", 60, async () => { const x = await kast(); return x.gezien && x.adressen.length && x; });
assert.equal(k.code, code(vinger), "de controlecode hoort bij het certificaat"); zeg("kastje:", k.apparaat || "onbekend", k.adressen.join(" "), k.naam, k.code);

const naarKastje = async () => { await p.evaluate(() => { location.hash = "#instellingen/kastje"; }); await p.waitForSelector("[data-sec=kastje] .meer-status"); await slaap(500); };
if (process.env.QMP) assert.equal(await wacht("de code op het beeldscherm is te scannen", 30, schermcode).catch(async (e) => {
  // Dan willen we zien wat er wel staat. Klein genoeg voor in het logboek: base64 van een plaatje in vier kleuren.
  console.log(`scherm: ${(await sharp(fotoVan("code")).png({ palette: true, colours: 4, compressionLevel: 9 }).toBuffer()).toString("base64")}`); throw e;
}), `https://renevanes.github.io/own-cloud/kastje.html#a=${k.adressen[0]}&v=${vinger}`);
if (process.env.QMP) {
  await wacht("de USB-schijf staat in de lijst", 60, async () => (await kast()).schijven.some((s: any) => s.kan));
  await naarKastje(); await beeld("5-schijf-kiezen"); await p.locator("[data-kies]").first().click();
  await wacht("de back-up op de schijf is bij", 180, async () => { const x = (await kast()).backups[0]; return x?.aan && x.achter === 0 && !x.stil; });
  await wacht("terughalen van de schijf is geprobeerd", 180, async () => (await vraag("/api/backuptests")).j.doelen.find((d: any) => d.id === "terug").stand !== "nooit");
  await naarKastje(); await beeld("6-back-up");
  await qmp(["device_del", { id: "usbschijf" }]);
  await wacht("de schijf is eruit getrokken en de app ziet dat", 60, async () => (await kast()).backups[0]?.aan === false);
  assert.ok((await vraag("/api/taken/lijsten", { naam: "Zonder schijf bewaard" })).status < 300, "de cloud werkt door"); await naarKastje(); await beeld("7-schijf-eruit");
  await qmp(["device_add", { driver: "usb-storage", id: "usbschijf", drive: "usbdata", bus: "usb.0" }]).catch(async () => { await qmp(["blockdev-add", { driver: "raw", "node-name": "usbweer", file: { driver: "file", filename: process.env.USB } }], ["device_add", { driver: "usb-storage", id: "usbschijf2", drive: "usbweer", bus: "usb.0" }]); });
  await wacht("de schijf zit er weer in en de back-up is weer bij", 180, async () => { const x = (await kast()).backups[0]; return x?.aan && x.achter === 0 && !x.stil; });
}

// Opnieuw starten in de app. Bij een echt bestand gaat de hele machine uit en aan, en moet alles vanzelf terugkomen.
assert.equal((await vraag("/api/kastje/doe", { doe: "herstart" })).status, 200);
const weg = async () => !(await fetch(`${ADRES}/healthz`, { signal: AbortSignal.timeout(5000) }).then(() => true, (e) => !/ECONNREFUSED|ECONNRESET|socket|closed|timeout/i.test(String(e.cause?.code ?? e.cause ?? e))));
if (process.env.QMP) await wacht("het kastje is even weg", 120, weg);
else await wacht("het kastje is even weg", 40, weg).catch(async () => {
  // Een hokje sluit zichzelf niet altijd af, een echte computer (de proef hierboven) wel. Dan doen we wat thuis ook gebeurt: de stekker eruit.
  const doe = (...c: string[]) => spawnSync(c[0], c.slice(1), { encoding: "utf8", timeout: 20_000 }).stdout ?? "", baas = doe("machinectl", "show", "kastje", "-p", "Leader", "--value").trim(); assert.match(baas, /^[1-9]\d+$/);
  zeg("het hokje sluit niet af; de stekker eruit", baas); console.log(doe("sh", "-c", `cat /proc/${Number(baas)}/wchan /proc/${Number(baas)}/stack; ps -eo pid,ppid,stat,wchan:24,args | grep -v ' \\[' | tail -n 60 | cut -c1-160`));
  process.kill(Number(baas), "SIGKILL"); await wacht("het kastje is weg", 30, weg);
});
await wacht("en komt vanzelf terug", 420, async () => (await vraag("/api/taken/lijsten")).status === 200);
const lijsten = JSON.stringify((await vraag("/api/taken/lijsten")).j); assert.match(lijsten, /Op het kastje bewaard/); if (process.env.QMP) assert.match(lijsten, /Zonder schijf bewaard/);
assert.equal((await certificaat()).fingerprint256, cert.fingerprint256, "de app herkent het kastje nog"); await foto("3");
if (process.env.QMP) await wacht("ook de schijf is er weer", 120, async () => (await kast()).backups[0]?.aan);
await p.reload(); await p.waitForSelector("#app:not([hidden])", { timeout: 60_000 }); await naarKastje(); await beeld("8-na-herstart");
await b.close(); zeg("klaar");
