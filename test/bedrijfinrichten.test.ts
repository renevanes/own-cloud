/** Je bedrijf inrichten: de server ziet zelf wat er al staat, en overslaan mag. En hoe lang de prullenbak iets bewaart. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-inrichten-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "zaak.test"; process.env.MAIL_FROM = "owner@zaak.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { bewaarDagen } = await import("../src/prullenbak.js");
const { createFolder, trash, purgeTrash } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js");
const { purgeTaken } = await import("../src/taken/store.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const open = async () => ok(await call("GET", "/api/bedrijf-inrichten")).stappen.filter((s: any) => !s.klaar && !s.over).map((s: any) => s.id);
const doen = async (t = owner) => ok(await call("GET", "/api/doen", undefined, t)).items.find((d: any) => d.id === "cloud:bedrijf");

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen bij een bedrijf, en elke stap gaat vanzelf op klaar", async () => {
  assert.equal(await doen(), undefined); ok(await call("PUT", "/api/gebruik", { soort: "bedrijf" }));
  assert.deepEqual(await open(), ["mensen", "overzetten", "groepen", "sets", "veilig", "inloggen", "ruimtes", "gasten", "verlof"]); assert.match((await doen()).uitleg, /Nog 9 stappen/);
  sanneId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" })).user.id; sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
  ok(await call("POST", "/api/users", { name: "Tim", localpart: "tim", invite: true })); ok(await call("POST", "/api/groepen", { naam: "Team", soort: "team", leden: [{ id: sanneId, beheer: true }] }));
  ok(await call("POST", "/api/sets/kantoor", { delen: ["ruimtes"] })); ok(await call("PUT", "/api/beleid", { id: "tweede-stap", stand: "voor", waarde: false })); ok(await call("PUT", "/api/team/verlof/tegoed", { wie: sanneId, jaar: 2027, dagen: 25 }));
  assert.deepEqual(await open(), ["overzetten", "inloggen", "gasten"]); assert.equal(ok(await call("GET", "/api/bedrijf-inrichten")).wachtOp, 1);
  ok(await call("GET", "/api/bedrijf-inrichten", undefined, sanne), 403); ok(await call("PUT", "/api/bedrijf-inrichten", { id: "gasten", over: true }, sanne), 403); assert.equal(await doen(sanne), undefined);
  ok(await call("PUT", "/api/bedrijf-inrichten", { id: "x", over: true }), 400); ok(await call("PUT", "/api/bedrijf-inrichten", { id: "gasten", over: true })); ok(await call("PUT", "/api/bedrijf-inrichten", { id: "inloggen", over: true })); ok(await call("PUT", "/api/bedrijf-inrichten", { id: "overzetten", over: true }));
  assert.deepEqual(await open(), []); assert.equal(await doen(), undefined); ok(await call("PUT", "/api/bedrijf-inrichten", { id: "gasten", over: false })); assert.deepEqual(await open(), ["gasten"]);
  assert.equal(ok(await call("GET", "/api/me")).user.bedrijf, true); assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.bedrijf, undefined);
});

test("de prullenbak bewaart nooit korter dan dertig dagen, en de langste keuze van een groep telt", async () => {
  const DAG = 864e5, nu = Date.now(), zet = (waar: string, waarde: number | null, stand = "verplicht") => call("PUT", waar, { id: "prullenbak", stand: waarde === null ? "vrij" : stand, ...(waarde === null ? {} : { waarde }) });
  const groep = db.prepare("SELECT user_id FROM groepen").pluck().get() as number, tweede = ok(await call("POST", "/api/groepen", { naam: "Twee", soort: "team", leden: [{ id: sanneId }] })).id;
  assert.equal(bewaarDagen(sanneId), 30); ok(await call("PUT", "/api/beleid/mij", { id: "prullenbak", waarde: 7 }, sanne), 400); ok(await call("PUT", "/api/beleid/mij", { id: "prullenbak", waarde: 60 }, sanne)); assert.equal(bewaarDagen(sanneId), 60);
  ok(await zet(`/api/groepen/${groep}/beleid`, 180)); ok(await zet(`/api/groepen/${tweede}/beleid`, 90)); assert.equal(bewaarDagen(sanneId), 180); assert.deepEqual([bewaarDagen(groep), bewaarDagen(tweede)], [180, 90], "wat van de groep is volgt de groep");
  const map = (van: number, naam: string) => { const f = createFolder(van, null, naam); trash(getFile(f.id)!); return f.id; }, s = map(sanneId, "Van Sanne"), g = map(tweede, "Van Twee"), o = map(1, "Van de eigenaar");
  const taak = ok(await call("POST", "/api/taken", { titel: "Weg" }, sanne)).id; ok(await call("DELETE", `/api/taken/${taak}`, undefined, sanne));
  const er = () => [s, g, o].map((id) => !!getFile(id)), later = (d: number) => { purgeTrash(nu + d * DAG); purgeTaken(nu + d * DAG); };
  later(31); assert.deepEqual(er(), [true, true, false]); later(91); assert.deepEqual(er(), [true, false, false]); assert.ok(db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(taak));
  later(181); assert.deepEqual(er(), [false, false, false]); assert.equal(db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(taak), undefined);
  assert.equal(ok(await call("GET", "/api/bestanden?prullenbak=1", undefined, sanne)).bewaarDagen, 180); assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.prullenbak, 180);
});
