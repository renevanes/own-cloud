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

test("wat er al was komt hier, en wat hier nieuw is komt in de cloud", async () => {
  const werk = await cloudMap("Wérk & co"), zonder = await cloudMap("Niet hier"); await cloudMap("Leeg");
  await stuur("brief.txt", "Beste Jan", werk); await stuur("groot.bin", Buffer.alloc(1000, 1), zonder);
  if (process.platform !== "win32") { assert.equal((await pc("stand")).kanLicht, false); await assert.rejects(pc("erbij", { map: 0, pad: hier, licht: true }), /leegkanniet/); assert.deepEqual(fs.readdirSync(hier), [], "er blijft niets van achter"); }
  await pc("erbij", { map: 0, pad: hier, zonder: [zonder] });
  await tot("brief hier", () => fs.readFileSync(plek("Wérk & co/brief.txt"), "utf8") === "Beste Jan");
  assert.ok(!fs.existsSync(plek("Niet hier")));
  await pc("zonder", { paar: (await pc("stand")).paren[0].id, zonder: [] }); await tot("ook de laatste map", () => fs.statSync(plek("Niet hier/groot.bin")).size === 1000);
  fs.mkdirSync(plek("Nieuw/Diep/Dieper"), { recursive: true }); fs.writeFileSync(plek("Nieuw/Diep/Dieper/café ñ 日本.txt"), "hallo"); fs.writeFileSync(plek("Nieuw/leeg.txt"), "");
  fs.writeFileSync(plek("Nieuw/film.bin"), crypto.randomBytes(21_000_000)); // in stukken
  await gelijk("alles gelijk", 90); assert.ok((await daar()).has("Nieuw/Diep/Dieper/café ñ 日本.txt"));
});

test("wijzigen, hernoemen, verplaatsen en weggooien gaan beide kanten op", async () => {
  const c = await daar(), film = c.get("Nieuw/film.bin")!, brief = c.get("Wérk & co/brief.txt")!;
  fs.writeFileSync(plek("Wérk & co/brief.txt"), "Beste Jan en Piet"); fs.renameSync(plek("Nieuw"), plek("Ander"));
  await gelijk("na hernoemen hier"); const na = await daar(); assert.equal(na.get("Ander/film.bin")!.id, film.id, "verplaatst, niet opnieuw gestuurd"); assert.equal(na.get("Wérk & co/brief.txt")!.id, brief.id);
  await web("PATCH", `/api/bestanden/${brief.id}`, { naam: "Brief Jan.txt" }); await web("DELETE", `/api/bestanden/${na.get("Ander/leeg.txt")!.id}`);
  await gelijk("na wijzigen in de cloud"); assert.ok(fs.existsSync(plek("Wérk & co/Brief Jan.txt"))); assert.ok(!fs.existsSync(plek("Ander/leeg.txt")));
  fs.rmSync(plek("Ander/Diep"), { recursive: true }); await gelijk("na weggooien hier"); assert.ok([...(await daar(true)).keys()].some((p) => p.endsWith("café ñ 日本.txt")), "in de prullenbak");
});

test("zonder verbinding werk je door, en aan twee kanten gewijzigd blijft allebei bewaard", async () => {
  const id = (await daar()).get("Wérk & co/Brief Jan.txt")!.id;
  await stuur("Brief Jan.txt", "van de cloud", undefined, id);
  await stopCloud(); fs.writeFileSync(plek("Wérk & co/Brief Jan.txt"), "van deze computer"); fs.writeFileSync(plek("onderweg.txt"), "in de trein");
  await tot("offline", async () => (await pc("stand")).staat === "offline", 60);
  await startCloud(); await gelijk("weer gelijk", 120);
  const alle = [...hierNu()].filter(([p]) => p.startsWith("Wérk & co/")); assert.deepEqual(alle.map(([, s]) => s).sort(), [sha("van de cloud"), sha("van deze computer")].sort(), JSON.stringify(alle));
  assert.equal(fs.readFileSync(plek("onderweg.txt"), "utf8"), "in de trein");
});

test("veel tegelijk weg: eerst vragen, terugzetten kan, en anders gaat het naar de prullenbak", async () => {
  fs.mkdirSync(plek("Archief")); for (let i = 0; i < 60; i++) fs.writeFileSync(plek(`Archief/stuk ${i}.txt`), `stuk ${i}`);
  await gelijk("archief"); const paar = (await pc("stand")).paren[0].id;
  const vraag = () => tot("vraag", async () => (await pc("stand")).paren[0].vragen?.[0]);
  fs.rmSync(plek("Archief"), { recursive: true }); const v = await vraag(); assert.deepEqual([v.richting, v.aantal], [0, 60]); assert.equal([...(await daar()).keys()].filter((p) => p.startsWith("Archief/")).length, 60, "nog niets weg");
  await pc("beslis", { paar, richting: 0, weg: false }); await gelijk("teruggezet"); assert.equal(fs.readdirSync(plek("Archief")).length, 60);
  await web("DELETE", `/api/bestanden/${(await daar()).get("Archief")!.id}`); assert.equal((await vraag()).richting, 1); assert.equal(fs.readdirSync(plek("Archief")).length, 60);
  await pc("beslis", { paar, richting: 1, weg: true }); await tot("weg", () => !fs.existsSync(plek("Archief"))); await gelijk("daarna gelijk");
  const weg = fs.readdirSync(plek(".eigencloud/weg"), { recursive: true }).filter((p) => String(p).includes("stuk ")); assert.equal(weg.length, 60, "hier nog te vinden bij Weggehaald");
});

test("veel tegelijk veranderd: eerst vragen; en houdt de cloud deze computer tegen, dan wacht het programma op jouw antwoord", async () => {
  const foto = (i: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`foto ${i} `.repeat(300))]), naam = (i: number) => plek(`Beelden/${i}.jpg`), ruis = () => crypto.randomBytes(3000);
  fs.mkdirSync(plek("Beelden")); for (let i = 0; i < 60; i++) fs.writeFileSync(naam(i), foto(i));
  await gelijk("beelden"); const paar = (await pc("stand")).paren[0].id, wolk = async () => { const d = await daar(); return Array.from({ length: 60 }, (_, i) => d.get(`Beelden/${i}.jpg`)?.sha256).filter((s, i) => s === sha(foto(i))).length; };
  // In één keer, want op een trage schijf ziet het programma ze anders in stukjes voorbijkomen en is de cloud eerder dan de vraag. Wat net nog geschreven
  // werd laat het twee tellen liggen (`rustig` in ronde.go), dus daar wachten we ook op.
  await pc("pauze", { minuten: -1 }); for (let i = 0; i < 60; i++) fs.writeFileSync(naam(i), ruis()); await new Promise((r) => setTimeout(r, 2500)); await pc("pauze", { minuten: 0 });
  const v = await tot("vraag", async () => { const x = (await pc("stand")).paren[0].vragen?.[0]; return x?.aantal === 60 && x; }); assert.equal(v.richting, 2); assert.equal(await wolk(), 60, "in de cloud is er nog niets veranderd");
  await pc("beslis", { paar, richting: 2, weg: false }); await gelijk("teruggezet"); for (let i = 0; i < 60; i++) assert.ok(fs.readFileSync(naam(i)).equals(foto(i)), `foto ${i}`);
  // Wie nooit vragen wil: dan houdt de cloud het tegen.
  await pc("instellen", { vraag: 0 }); for (let i = 0; i < 60; i++) fs.writeFileSync(naam(i), ruis());
  await tot("tegengehouden", async () => (await pc("stand")).paren[0].probleem === "tegen"); assert.ok(await wolk() > 0, "niet alles is veranderd"); const [k] = (await web("GET", "/api/ineens")).keren; assert.equal(k.stand, "rem");
  await web("POST", `/api/ineens/${k.id}`, { doe: "klopt" }); await gelijk("daarna gewoon verder", 150); assert.equal(await wolk(), 0); await pc("instellen", { vraag: 50 });
});

test("een map van deze computer erbij, en een map die een ander deelt om te bekijken", async () => {
  const docs = path.join(thuis, "Documenten"); fs.mkdirSync(path.join(docs, "Belasting"), { recursive: true }); fs.writeFileSync(path.join(docs, "Belasting", "2026.txt"), "aangifte");
  await assert.rejects(pc("erbij", { map: 0, pad: path.join(hier, "Ander") }), /binnen/); await assert.rejects(pc("erbij", { nieuw: "Alles", pad: thuis }), /geenmap|binnen/);
  const voor = (await daar()).size;
  await pc("erbij", { nieuw: "Documenten", pad: docs }); await tot("documenten in de cloud", async () => (await daar()).get("Documenten/Belasting/2026.txt")?.sha256 === sha("aangifte"));
  assert.ok(!fs.existsSync(plek("Documenten")), "niet nog een keer in de grote map"); assert.equal((await daar()).size, voor + 3);
  // Iemand anders in de cloud deelt een map, alleen om te bekijken.
  await web("POST", "/api/users", { name: "Piet", localpart: "piet", password: "piet-wachtwoord", invite: false });
  const mij = token; token = (await web("POST", "/api/login", { user: "piet", password: "piet-wachtwoord" })).token;
  const map = await cloudMap("Van Piet"); await stuur("plan.txt", "plan van Piet", map);
  const deel = await web("POST", "/api/sharing", { kind: "file", resourceId: map, member: "rene", role: "read" }); const piet = token; token = mij; await web("POST", `/api/sharing/${deel.id}/respond`, { accept: true });
  const g = (await pc("mappen?in=0")).gedeeld; assert.deepEqual(g.map((x: { naam: string; schrijven: boolean }) => [x.naam, x.schrijven]), [["Van Piet", false]]);
  const samen = path.join(thuis, "Gedeeld in Eigen Cloud", "Van Piet"); await pc("erbij", { map, pad: samen });
  await tot("plan van Piet hier", () => fs.readFileSync(path.join(samen, "plan.txt"), "utf8") === "plan van Piet");
  fs.writeFileSync(path.join(samen, "van mij.txt"), "blijft hier"); await tot("alleen hier", async () => (await pc("stand")).paren.find((p: { map: number }) => p.map === map)?.alleenHier === 1);
  token = piet; const id = (await daar()).get("Van Piet/plan.txt")!.id; await stuur("plan.txt", "nieuw plan", undefined, id); token = mij;
  await tot("nieuw plan hier", () => fs.readFileSync(path.join(samen, "plan.txt"), "utf8") === "nieuw plan"); assert.ok(![...(await daar()).keys()].some((p) => p.includes("van mij")));
  for (const p of (await pc("stand")).paren.slice(1)) await pc("eraf", { paar: p.id });
  assert.ok(fs.existsSync(path.join(samen, "plan.txt")) && fs.existsSync(path.join(docs, "Belasting/2026.txt")), "stoppen met een map haalt niets weg");
  token = piet; await web("DELETE", `/api/bestanden/${map}`); token = mij; await web("DELETE", `/api/bestanden/${(await daar()).get("Documenten")!.id}`);
});

test("de hele map weg is geen opdracht om de cloud leeg te maken", async () => {
  await stopProgramma(); const was = (await daar()).size; fs.renameSync(hier, `${hier} weg`); await startProgramma();
  await tot("gemerkt", async () => (await pc("stand")).paren[0].probleem === "mapweg"); assert.equal((await daar()).size, was);
  fs.renameSync(`${hier} weg`, hier); fs.writeFileSync(plek("daarna.txt"), "x"); await gelijk("weer terug", 90);
});

test("vanzelf bijwerken, en verder met dezelfde mappen", { skip: !PROGRAMMA2 && "geen PROGRAMMA2" }, async () => {
  const d = path.join(tmp, "versies"), naam = path.basename(PROGRAMMA2!), b = fs.readFileSync(PROGRAMMA2!); fs.mkdirSync(d);
  const systeem = process.env.PROEF_SYSTEEM ?? (process.platform === "darwin" ? "mac" : `${process.platform === "win32" ? "windows" : "linux"}-${process.arch === "x64" ? "amd64" : "arm64"}`);
  const lijst = JSON.stringify({ versie: "1.2", bestanden: { [systeem]: { naam, sha256: sha(b), grootte: b.length } } });
  fs.writeFileSync(path.join(d, "programma.json"), lijst); fs.writeFileSync(path.join(d, naam), b); fs.writeFileSync(path.join(d, "programma.json.handtekening"), Buffer.alloc(256).toString("base64"));
  await assert.rejects(pc("bijwerken", {}), /handtekening/, "een vreemde handtekening gaat niet");
  fs.writeFileSync(path.join(d, "programma.json.handtekening"), crypto.sign("sha256", Buffer.from(`eigen-cloud-computer\n${lijst}`), fs.readFileSync(path.join(tmp, "sleutel.pem"))).toString("base64"));
  assert.equal((await pc("bijwerken", {})).versie, "1.2");
  await tot("versie 1.2", async () => { await vensterKlaar(); return (await pc("stand")).versie === "1.2"; }, 30);
  fs.writeFileSync(plek("na het bijwerken.txt"), "y"); await gelijk("gelijk na bijwerken", 90);
});

const windows = { skip: process.platform !== "win32" && "alleen op Windows" };
/** Hoeveel er alleen in de cloud staat, als alles verder gelijk is. */
const leeg = (wat: string, wil: (n: number, p: { bestanden: number; leegBytes: number }) => boolean, sec = 90) => tot(wat, async () => { const p = (await pc("stand")).paren[0]; return p.gelijk && !p.wachten && wil(p.leeg, p) ? p : null; }, sec)
  .catch((e) => { throw new Error(`${e.message}\n${execFileSync("attrib", [path.join(hier, "*"), "/S"], { encoding: "utf8" }).split("\n").filter((r) => !r.slice(0, 20).includes("O")).join("\n")}`); });

/** Openen zoals elk programma dat doet: dit is een ander proces dan het programma dat de inhoud haalt. */
const lees = (p: string) => { try { return fs.readFileSync(plek(p)); } catch (e) { throw new Error(`${p}: ${(e as Error).message}\n${logboek()}`); } };

test("pas ophalen als je iets opent: alles staat er, en de inhoud komt bij het openen", windows, async () => {
  const wil = hierNu(), paar = (await pc("stand")).paren[0].id, ander = await cloudMap("Altijd hier"); await stuur("mee.txt", "ook in de trein", ander); await gelijk("alles hier");
  await pc("ruimte", { paar, hoe: "openen" }); await leeg("alles leeg", (n) => n === [...wil.values()].filter((s) => s !== "map" && s !== sha("")).length + 1);
  assert.equal(fs.statSync(plek("Ander/film.bin")).size, 21_000_000, "de grootte staat er gewoon bij");
  await pc("ruimte", { paar, map: ander, hoe: "hier" }); const n = (await leeg("één map altijd hier", (n, p) => n < p.bestanden && fs.existsSync(plek("Altijd hier/mee.txt")))).leeg;
  await stuur("Brief Jan.txt", "nieuw in de cloud", undefined, (await daar()).get("Wérk & co/Brief Jan.txt")!.id);
  await tot("de nieuwe versie bij het openen", () => String(lees("Wérk & co/Brief Jan.txt")) === "nieuw in de cloud"); await leeg("geteld", (x) => x === n - 1);
  await pc("pauze", { minuten: 60 }); assert.equal(sha(lees("Ander/film.bin")), wil.get("Ander/film.bin"), "ook tijdens een pauze"); await pc("pauze", { minuten: 0 });
  fs.appendFileSync(plek("onderweg.txt"), ", en thuis verder"); await tot("bewerkt in de cloud", async () => (await daar()).get("onderweg.txt")?.sha256 === sha("in de trein, en thuis verder"));
  await pc("ruimte", { paar, hoe: "vrij" }); await leeg("weer leeg", (x) => x === n);
  await stopCloud(); assert.throws(() => fs.readFileSync(plek("onderweg.txt")), "zonder verbinding is dat een fout, en geen leeg bestand"); assert.equal(String(lees("Altijd hier/mee.txt")), "ook in de trein"); await startCloud();
  await tot("weer verbinding", async () => (await pc("stand")).staat === "online"); assert.equal(String(lees("onderweg.txt")), "in de trein, en thuis verder"); await gelijk("alles klopt", 120);
  await leeg("alles gelezen is alles binnen", (x) => x === 0);
});

test("het programma weg, of niet aan: in de cloud verandert er niets", windows, async () => {
  const paar = (await pc("stand")).paren[0].id, was = await daar(), n = [...was].filter(([p, r]) => !r.map && r.sha256 !== sha("") && !p.startsWith("Altijd hier/")).length;
  await pc("ruimte", { paar, hoe: "vrij" }); await leeg("weer leeg", (x) => x === n);
  await stopProgramma(); assert.throws(() => fs.readFileSync(plek("daarna.txt"))); fs.renameSync(hier, `${hier} weg`); await startProgramma(); await tot("de map is weg", async () => (await pc("stand")).paren[0].fout?.startsWith("mapweg"));
  fs.renameSync(`${hier} weg`, hier); await leeg("weer terug", (x) => x === n); assert.equal(String(lees("daarna.txt")), "x");
  if (process.env.CI) { // op een gewone computer zou dit het echte programma weghalen
    execFileSync(PROGRAMMA, ["--verwijder", "--stil"], { env: { ...process.env, EIGEN_CLOUD_GEGEVENS: gegevens, EIGEN_CLOUD_THUIS: thuis } });
    assert.ok(!fs.existsSync(plek("onderweg.txt")) && fs.existsSync(plek("daarna.txt")), "wat leeg was gaat hier weg, de rest blijft"); await startProgramma(); await leeg("staat er weer", (x) => x >= n - 1);
  }
  assert.deepEqual([...(await daar()).keys()].sort(), [...was.keys()].sort());
  // Stoppen met de map, en opnieuw beginnen op een andere plek: meteen licht.
  await pc("eraf", { paar }); assert.ok(!fs.existsSync(plek("onderweg.txt")) && fs.existsSync(plek("daarna.txt")) && !fs.existsSync(plek(".eigencloud/paar.json")));
  fs.renameSync(hier, `${hier} oud`); await pc("erbij", { map: 0, pad: hier, zonder: [], licht: true }); await leeg("vanaf het begin leeg", (x) => x >= n); await gelijk("na openen gelijk", 120);
  assert.deepEqual([...(await daar()).keys()].sort(), [...was.keys()].sort());
});

test("loskoppelen: alles blijft staan en de sleutel werkt niet meer", async () => {
  const was = hierNu(); await pc("los", {}); assert.equal((await pc("stand")).staat, "los"); assert.deepEqual(hierNu(), was); assert.equal((await web("GET", "/api/security/computers")).computers.length, 0);
});
