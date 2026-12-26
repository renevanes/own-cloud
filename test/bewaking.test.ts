/** Bewaking (src/bewaking.ts): meten, onderbrekingen herkennen, waarschuwen, rechten en opnieuw starten. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-bewaking-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "bewaking.test";
process.env.MAIL_FROM = "owner@bewaking.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const b = await import("../src/bewaking.js");
const MIN = 60_000, T0 = Date.UTC(2026, 11, 23, 10);
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, waarde = { cpu: 20, mem: 50, schijf: 40 };
const call = (method: string, url: string, token = owner) => app.inject({ method: method as any, url, headers: { authorization: `Bearer ${token}` }, ...(method === "POST" ? { payload: {} } : {}) });
const loop = (van: number, minuten: number) => { for (let i = 0; i <= minuten; i++) b.bewaakRonde(van + i * MIN); return van + minuten * MIN; };
const storingen = () => JSON.parse(getSetting("bewaking_storingen") ?? "[]") as import("../src/bewaking.js").Storing[];
const berichten = () => db.prepare("SELECT titel, tekst FROM meldingen WHERE soort = 'cloud.storing'").all() as { titel: string; tekst: string }[];
const hart = path.join(tmp, "data", "bewaking.hart"), bestand = path.join(tmp, "data", "bewaking.json");

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  await app.inject({ method: "POST", url: "/api/users", headers: { authorization: `Bearer ${owner}` }, payload: { name: "Sanne", localpart: "sanne", password: "sanne-password" } });
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
  b.meter.meet = () => ({ ...waarde });
});
beforeEach(() => {
  db.exec("DELETE FROM settings WHERE key LIKE 'bewaking_%'; DELETE FROM meldingen; DELETE FROM cluster_jobs; DELETE FROM cluster_events;");
  for (const f of [hart, bestand]) fs.rmSync(f, { force: true });
  waarde = { cpu: 20, mem: 50, schijf: 40 }; runtime.isLeader = () => true; delete b.bewakingBron.herstart; b.begin(T0);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("meten: blokken van vijf minuten, een dagtotaal, en na een herstart gaat het verder", () => {
  let t = loop(T0, 30); waarde.cpu = 80; t = loop(t + MIN, 29);
  const p = JSON.parse(fs.readFileSync(bestand, "utf8"));
  assert.equal(p.length, 12); assert.deepEqual([p[0].cpu, p.at(-1).cpu], [20, 80]);
  assert.equal(storingen().length, 0);
  const dag = () => JSON.parse(getSetting("bewaking_dagen")!)["2026-12-23"];
  assert.deepEqual([dag().m, dag().cpu, dag().cpuMax], [12, 50, 80]);
  b.begin(t + MIN); t = loop(t + MIN, 60);
  assert.equal(dag().m, 24, "het dagtotaal telt door"); assert.equal(dag().cpu, 65);
  assert.equal(JSON.parse(fs.readFileSync(bestand, "utf8")).length, 24);
});

test("een onderbreking wordt herkend, op de minuut, met één bericht", () => {
  const t = loop(T0, 12); b.begin(t + 2 * MIN); loop(t + 2 * MIN, 1);
  assert.equal(storingen().length, 0, "twee minuten is een gewone herstart");
  const u = loop(t + 4 * MIN, 1); b.begin(u + 21 * MIN); loop(u + 21 * MIN, 5);
  assert.deepEqual(storingen(), [{ van: u, tot: u + 21 * MIN, reden: "storing" }]);
  assert.equal(berichten().length, 1); assert.match(berichten()[0].tekst, /Van ongeveer 11:17 tot 11:38, 21 minuten/);
  const h = b.bereikbaar(u + 26 * MIN); assert.ok(h.procent > 50 && h.procent < 53, String(h.procent));
});

test("op een nieuwe schijf blijft het tijdstip uit de back-up over; tot acht minuten zegt dat niets", () => {
  const t = loop(T0, 10); fs.rmSync(hart); b.begin(t + 6 * MIN); b.bewaakRonde(t + 6 * MIN); assert.equal(storingen().length, 0);
  loop(t + 6 * MIN, 5); fs.rmSync(hart); b.begin(t + 60 * MIN); b.bewaakRonde(t + 60 * MIN); assert.equal(storingen().length, 1);
});

test("bijwerken, zelf herstarten en slapen zijn geen storing", () => {
  let t = loop(T0, 10); const weg = (min: number) => { b.begin(t + min * MIN); t = loop(t + min * MIN, 10); };
  db.prepare("INSERT INTO cluster_jobs (id,type,params,state,status,created,updated) VALUES ('u','update','{}','{}','done',?,?)").run(t - MIN, t + 6 * MIN); weg(5);
  db.exec("DELETE FROM cluster_jobs"); setSetting("bewaking_herstart", String(t)); weg(4);
  t = loop(t + MIN, 10); db.prepare("INSERT INTO cluster_events (ts,level,kind,message) VALUES (?,'info','sleep','slaapt')").run(t); weg(600);
  assert.deepEqual(storingen().map((s) => s.reden), ["slapen", "herstart", "bijwerken"]);
  assert.equal(berichten().length, 0); assert.ok(b.bereikbaar(t).procent > 80, "slapen telt niet mee");
});

test("een andere server neemt het over: geen onderbreking, en wie niet leidt schrijft niets", () => {
  const t = loop(T0, 10); runtime.isLeader = () => false; const voor = getSetting("bewaking_hart"); loop(t + MIN, 60);
  assert.equal(getSetting("bewaking_hart"), voor);
  setSetting("bewaking_hart", String(t + 58 * MIN)); runtime.isLeader = () => true; b.bewaakRonde(t + 62 * MIN);
  assert.equal(storingen().length, 0);
});

test("Gezondheid: te weinig metingen zegt niets, vol geheugen is een probleem, een drukke processor een aandachtspunt", () => {
  const stand = () => Object.fromEntries(b.bewakingControles().map((c) => [c.id, c.status]));
  assert.deepEqual(stand(), {});
  let t = loop(T0, 50); assert.deepEqual(stand(), { "load.mem": "ok", "load.cpu": "ok" });
  waarde = { cpu: 97, mem: 98, schijf: 40 }; t = loop(t + MIN, 60); assert.deepEqual(stand(), { "load.mem": "fail", "load.cpu": "warn" });
  const d = (schijf: number) => ({ m: 1, cpu: 1, cpuMax: 1, mem: 1, memMax: 1, schijf, n: 0, f: 0 });
  assert.equal(b.dagenTotVol({ "2026-12-01": d(50), "2026-12-02": d(52) }), null);
  assert.equal(b.dagenTotVol({ "2026-12-01": d(80), "2026-12-02": d(82), "2026-12-03": d(84), "2026-12-04": d(86) }), 7);
  const op = (schijf: number, server: string) => ({ ...d(schijf), server });
  assert.equal(b.dagenTotVol({ "2026-12-01": op(20, "a"), "2026-12-02": op(20, "a"), "2026-12-03": op(80, "b"), "2026-12-04": op(80, "b") }), null, "een andere server met een kleinere schijf is geen groei");
  assert.equal(b.dagenTotVol({ "2026-12-01": d(80), "2026-12-02": d(80), "2026-12-03": d(79), "2026-12-04": d(80) }), null);
});

test("alleen de eigenaar ziet het scherm; de telefoon hoort of hij moet opletten", async () => {
  for (const [m, u] of [["GET", "/api/bewaking"], ["POST", "/api/bewaking/herstart"]]) { assert.equal((await call(m, u, sanne)).statusCode, 403); assert.equal((await app.inject({ method: m as any, url: u })).statusCode, 401); }
  const r = await call("GET", "/api/bewaking"); assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual([r.json().gebruikers, r.json().herstart, r.json().werk.mail], [{ totaal: 2, actief: 2 }, false, 0]);
  assert.deepEqual((await call("GET", "/api/meldingen/telefoon")).json().bewaak, { aan: true, belang: "gewoon", naam: "Je cloud is of was niet bereikbaar" });
  assert.equal((await call("GET", "/api/meldingen/telefoon", sanne)).json().bewaak, undefined);
});

test("opnieuw starten: niet waar het niet kan, niet tijdens een back-up, en niet twee keer achter elkaar", async () => {
  assert.equal((await call("POST", "/api/bewaking/herstart")).statusCode, 400);
  let n = 0; b.bewakingBron.herstart = () => { n++; };
  db.prepare("INSERT INTO cluster_jobs (id,type,status,created,updated) VALUES ('s','snapshot','running',0,0)").run(); assert.equal((await call("POST", "/api/bewaking/herstart")).statusCode, 409);
  db.exec("DELETE FROM cluster_jobs"); assert.equal((await call("POST", "/api/bewaking/herstart")).statusCode, 200);
  assert.equal((await call("POST", "/api/bewaking/herstart")).statusCode, 409);
  await new Promise((r) => setTimeout(r, 700)); assert.equal(n, 1);
});

test("bijwerken met een te volle schijf: geen verzoek aan de server, wel een duidelijke uitslag", async () => {
  const { writeUpdateRequest, localNodeInfo } = await import("../src/cluster/updates.js"), { config } = await import("../src/config.js");
  const f = (n: string) => path.join(config.dataDir, n), req = { id: "v-1", app: "ghcr.io/a/b@sha256:1", version: "9.9" };
  fs.writeFileSync(f("updater.json"), '{"v":2}');
  writeUpdateRequest(req, 2.4e9);
  assert.equal(fs.existsSync(f("update-request.json")), false);
  const r = localNodeInfo().result!;
  assert.deepEqual([r.id, r.ok], ["v-1", false]); assert.match(r.error!, /te weinig ruimte op de schijf: 2,4 GB vrij/);
  writeUpdateRequest(req, 50e9);
  assert.equal(fs.existsSync(f("update-request.json")), true);
  fs.rmSync(f("updater.json")); fs.rmSync(f("update-request.json")); fs.rmSync(f("update-result.json"));
});
