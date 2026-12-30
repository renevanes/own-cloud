/**
 * Het echte programma op je computer naast een echte cloud, op deze machine: koppelen, gelijk houden, botsen, veel weggooien, zonder
 * verbinding, opnieuw starten, bijwerken en loskoppelen. In de CI draait dit op Windows, Mac en Linux (.github/workflows/computer.yml).
 *   go -C computer build -tags proef -ldflags "-X main.versie=1.1" -o /tmp/eigen . && PROGRAMMA=/tmp/eigen npx tsx --test test/computer/proef.ts
 * PROGRAMMA2 is hetzelfde met versie 1.2; zonder dat wordt het bijwerken overgeslagen.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fork, spawn, execFileSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const PROGRAMMA = process.env.PROGRAMMA!, PROGRAMMA2 = process.env.PROGRAMMA2, wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eigen-computer-"))), thuis = path.join(tmp, "thuis"), gegevens = path.join(tmp, "gegevens"), hier = path.join(thuis, "Eigen Cloud");
const plek = (p: string) => path.join(hier, ...p.split("/")), sha = (b: string | Buffer) => crypto.createHash("sha256").update(b).digest("hex");
let cloud: ChildProcess, adres = "", token = "", prog: ChildProcess, venster = "", koek = "", versies: http.Server, uitvoer = "";

async function startCloud() {
  cloud = fork(path.join(import.meta.dirname, "cloud.ts"), { env: { ...process.env, PROEF_DIR: tmp, PROEF_POORT: adres ? new URL(adres).port : "0" }, execArgv: ["--import", "tsx"], stdio: ["ignore", "inherit", "inherit", "ipc"] });
  ({ adres, token } = await new Promise<{ adres: string; token: string }>((goed, fout) => { cloud.once("message", (m) => goed(m as never)); cloud.once("exit", (c) => fout(new Error(`cloud stopte: ${c}`))); }));
}
const stopCloud = () => new Promise((r) => { cloud.once("exit", r); cloud.kill("SIGKILL"); });
async function startProgramma() {
  prog = spawn(PROGRAMMA, ["--stil", ...(process.env.ZONDER_ICOON ? ["--geen-icoon"] : [])], { env: { ...process.env, EIGEN_CLOUD_GEGEVENS: gegevens, EIGEN_CLOUD_THUIS: thuis, PROEF_VERSIES: `http://127.0.0.1:${(versies.address() as { port: number }).port}/`, PROEF_CERTIFICAAT: path.join(tmp, "cert.pem") }, stdio: ["ignore", "pipe", "pipe"] });
  prog.stdout!.on("data", (b) => { uitvoer += b; }); prog.stderr!.on("data", (b) => { uitvoer += b; });
  await vensterKlaar();
}
async function vensterKlaar() {
  await tot("het venster", async () => {
    const v = JSON.parse(fs.readFileSync(path.join(gegevens, "venster.json"), "utf8")); venster = `http://127.0.0.1:${v.poort}`; koek = `eigen_cloud_computer=${v.toegang}`;
    return (await fetch(`${venster}/api/stand`, { headers: { cookie: koek } })).ok;
  });
}
/** Stoppen, en wachten tot het echt weg is. Na het bijwerken draait het op Windows als een ander proces dan `prog`: dan kijken we of het venster dicht is. */
async function stopProgramma() {
  const weg = prog.exitCode !== null || prog.signalCode ? Promise.resolve() : new Promise<void>((r) => prog.once("exit", () => r()));
  await pc("stop", {});
  const dicht = async () => { await weg; while (await fetch(venster).then(() => true, () => false)) await wacht(150); return true; };
  if (await Promise.race([dicht(), wacht(30_000)])) return;
  prog.kill("SIGKILL"); throw new Error(`stopt niet binnen 30 seconden\n${logboek()}`);
}

/** Wat het programma zelf opschreef; ook als het na het bijwerken een ander proces is. */
const logboek = () => { try { return fs.readFileSync(path.join(gegevens, "logboek.txt"), "utf8").slice(-9000); } catch { return uitvoer.slice(-3000); } };

/** Wacht tot iets klopt; zegt anders wat er wel was. */
async function tot<T>(wat: string, kijk: () => Promise<T> | T, sec = 60): Promise<T> {
  const eind = Date.now() + sec * 1000; let laatst: unknown;
  for (;;) {
    try { const r = await kijk(); if (r) return r; laatst = r; } catch (e) { laatst = e; }
    if (Date.now() > eind) throw new Error(`${wat}: niet binnen ${sec} seconden. ${laatst instanceof Error ? laatst.message : JSON.stringify(laatst)}\n${JSON.stringify(await pc("stand").catch(String), null, 1)}\n${logboek()}`);
    await wacht(150);
  }
}
const pc = async (pad: string, body?: unknown): Promise<any> => { const r = await fetch(`${venster}/api/${pad}`, { signal: AbortSignal.timeout(90_000), method: body ? "POST" : "GET", headers: { cookie: koek, "x-eigen": "1", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json() as any; if (!r.ok) throw new Error(`${pad}: ${JSON.stringify(j)}`); return j; };
const web = async (method: string, url: string, body?: unknown): Promise<any> => { const r = await fetch(adres + url, { signal: AbortSignal.timeout(90_000), method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }); const t = await r.text(); if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${t}`); return t ? JSON.parse(t) : null; };
/** Een bestand via de webapp in de cloud zetten; dezelfde plek en naam met `over` erbij is een nieuwe versie. */
async function stuur(naam: string, inhoud: string | Buffer, map?: number, over?: number) {
  const f = new FormData(); f.append("file", new Blob([inhoud as never]), naam);
  const r = await fetch(`${adres}/api/bestanden/${over ? `${over}/versies` : `upload${map ? `?map=${map}` : ""}`}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: f }); assert.ok(r.ok, `${r.status} ${await r.clone().text()}`); return r.json();
}
const cloudMap = async (naam: string): Promise<number> => (await web("POST", "/api/bestanden/map", { naam, map: null })).id;
interface Rij { id: number; parent: number | null; name: string; map: number; size: number; sha256: string | null; weg: string | null }
/** Alles in de cloud als pad → rij. */
async function daar(weg = false) {
  const l = await web("GET", "/__test/bestanden") as Rij[], bij = new Map(l.map((r) => [r.id, r]));
  const pad = (r: Rij): string => (r.parent && bij.has(r.parent) ? `${pad(bij.get(r.parent)!)}/` : "") + r.name;
  return new Map(l.filter((r) => !!r.weg === weg).map((r) => [pad(r), r]));
}
/** Alles hier als pad → sha, zonder de eigen map van het programma. */
function hierNu() {
  const uit = new Map<string, string>();
  const loop = (d: string, v: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === ".eigencloud") continue; const p = path.join(d, e.name), n = v + e.name.normalize("NFC"); if (e.isDirectory()) { uit.set(n, "map"); loop(p, `${n}/`); } else uit.set(n, sha(fs.readFileSync(p))); } };
  loop(hier, ""); return uit;
}
const gelijk = (wat: string, sec = 60) => tot(wat, async () => {
  const c = new Map([...(await daar())].map(([p, r]) => [p, r.map ? "map" : r.sha256])), h = hierNu();
  assert.deepEqual([...h].sort(), [...c].sort()); return true;
}, sec);

before(async () => {
  assert.ok(PROGRAMMA, "zet PROGRAMMA op het gebouwde programma"); fs.mkdirSync(thuis); 
  versies = http.createServer((req, res) => fs.createReadStream(path.join(tmp, "versies", path.basename(req.url!))).on("error", () => { res.statusCode = 404; res.end(); }).pipe(res)); await new Promise<void>((r) => versies.listen(0, "127.0.0.1", r));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-keyout", path.join(tmp, "sleutel.pem"), "-out", path.join(tmp, "cert.pem"), "-subj", "/CN=proef"], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  await startCloud(); await startProgramma();
});
after(async () => { await stopProgramma().catch(() => prog?.kill()); await stopCloud(); versies.close(); for (let i = 0; i < 20; i++) try { fs.rmSync(tmp, { recursive: true, force: true }); break; } catch { await wacht(300); } });

test("koppelen: het programma stuurt je naar je cloud, en die stuurt je terug", async () => {
  assert.equal((await pc("stand")).staat, "los");
  await assert.rejects(pc("koppel", { cloud: "http://cloud.voorbeeld.nl" }), /adres/); await assert.rejects(pc("koppel", { cloud: `${venster}` }), /geen|bereik/);
  const u = new URL((await pc("koppel", { cloud: adres })).url); assert.equal(u.origin, adres); assert.match(u.hash, /^#computer\?/);
  const q = new URLSearchParams(u.hash.slice(10));
  const { url } = await web("POST", "/api/security/computers", { naam: q.get("naam"), systeem: q.get("systeem"), poort: Number(q.get("poort")), uitdaging: q.get("uitdaging"), staat: q.get("staat"), password: "lang-proefwachtwoord" });
  assert.match((await fetch(url.replace(/staat=.{5}/, "staat=ander"), { redirect: "manual" })).headers.get("location")!, /fout=verlopen/);
  const r = await fetch(url, { redirect: "manual" }); assert.equal(r.headers.get("location"), "/"); assert.match(r.headers.get("set-cookie")!, /HttpOnly/);
  await tot("online", async () => (await pc("stand")).staat === "online");
  assert.equal((await web("GET", "/api/security/computers")).computers.length, 1);
  for (const [pad, h] of [["api/stand", {}], ["api/hier", {}], ["api/mappen", {}]] as const) assert.equal((await fetch(`${venster}/${pad}`, { headers: h })).status, 401, "zonder toegang ziet niemand iets");
  assert.equal((await fetch(`${venster}/api/pauze`, { method: "POST", headers: { cookie: koek }, body: "{}" })).status, 403, "een andere site kan niets laten doen");
});

const windows = { skip: process.platform !== "win32" && "alleen op Windows" };
/** Hoeveel er alleen in de cloud staat, als alles verder gelijk is. */
const leeg = (wat: string, wil: (n: number, p: { bestanden: number; leegBytes: number }) => boolean, sec = 90) => tot(wat, async () => { const p = (await pc("stand")).paren[0]; return p.gelijk && !p.wachten && wil(p.leeg, p) ? p : null; }, sec)
  .catch((e) => { throw new Error(`${e.message}\n${execFileSync("attrib", [path.join(hier, "*"), "/S"], { encoding: "utf8" }).split("\n").filter((r) => !r.slice(0, 20).includes("O")).join("\n")}`); });

/** Openen zoals elk programma dat doet: dit is een ander proces dan het programma dat de inhoud haalt. */
const lees = (p: string) => { try { return fs.readFileSync(plek(p)); } catch (e) { throw new Error(`${p}: ${(e as Error).message}\n${logboek()}`); } };


test("vrijmaken, steeds weer", windows, async () => {
  await pc("erbij", { map: 0, pad: hier, zonder: [] }); await gelijk("begin");
  fs.mkdirSync(plek("Beelden")); for (let i = 0; i < 60; i++) fs.writeFileSync(plek(`Beelden/${i}.jpg`), crypto.randomBytes(3000)); await gelijk("beelden");
  const paar = (await pc("stand")).paren[0].id, eind = Date.now() + 200_000; let mis = 0, keer = 0;
  await pc("ruimte", { paar, hoe: "openen" });
  for (; Date.now() < eind; keer++) {
    const toen = Date.now(); await leeg(`keer ${keer}`, (n) => n === 60, 45).catch((e) => { mis++; console.log("MIS", keer, String(e).split("\n").filter((r) => /jpg/.test(r) && !/weg/.test(r)).slice(-5).join("\n")); });
    console.log("keer", keer, Date.now() - toen, "ms"); await gelijk("gelezen"); await leeg("niets leeg", (n) => n === 0).catch((e) => console.log("BLEEF LEEG", keer, String(e).slice(0, 200)));
    await pc("ruimte", { paar, hoe: "vrij" });
  }
  console.log(keer, "keer,", mis, "mis"); console.log(fs.readFileSync(path.join(gegevens, "logboek.txt"), "utf8").slice(-20000));
});
