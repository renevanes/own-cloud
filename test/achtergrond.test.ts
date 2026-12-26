/** Op de achtergrond (src/achtergrond.ts en druk.ts): zien wat er loopt, stilzetten, verder laten gaan en meteen doen. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-achtergrond-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "achter.test"; process.env.MAIL_FROM = "owner@achter.test";
Object.defineProperty(os, "totalmem", { value: () => 2 * 1024 ** 3 }); // een kleine server: één tegelijk
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const druk = await import("../src/druk.js");
const { morgen } = await import("../src/achtergrond.js");
const { adem, drukBron, drukControle, gaVerder, meter, onverwachtGestopt, geremd, pauze, TAKEN, zetStil, zwaar, zwaarRonde } = druk;
meter.geheugen = () => ({ vrij: 3000, totaal: 4000 }); meter.rust = () => 0;
const even = (ms: number) => new Promise((r) => setTimeout(r, ms)), UUR = 3600_000, magNu = drukBron.magNu;
let app: Awaited<ReturnType<typeof buildApp>>, eigenaar: string, lid: string;
const call = (method: "GET" | "POST", url: string, payload?: object, token = eigenaar) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
const taak = async (id: string) => (await call("GET", "/api/achtergrond")).json().taken.find((t: any) => t.id === id);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); eigenaar = createToken();
  await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" });
  lid = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
});
beforeEach(() => { setSetting("druk_pauze", "{}"); setSetting("druk_rem", "{}"); drukBron.magNu = magNu; });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen de eigenaar; wat niet gebruikt wordt staat er niet bij; back-ups zijn niet stil te zetten", async () => {
  assert.equal((await call("GET", "/api/achtergrond", undefined, lid)).statusCode, 403);
  assert.equal((await call("POST", "/api/achtergrond/scans", { doe: "stil" }, lid)).statusCode, 403); assert.equal(pauze("scans"), null);
  const ids = (await call("GET", "/api/achtergrond")).json().taken.map((t: any) => t.id);
  assert.ok(ids.includes("documenten")); for (const id of ["gmail", "mailkopie", "gdrive", "gezichten", "backup"]) assert.ok(!ids.includes(id), id);
  assert.equal((await call("POST", "/api/achtergrond/backup", { doe: "stil" })).statusCode, 400);
  assert.equal((await call("POST", "/api/achtergrond/toString", { doe: "stil" })).statusCode, 404);
  assert.equal((await call("POST", "/api/achtergrond/alles", { doe: "nu" })).statusCode, 400);
  assert.equal((await call("POST", "/api/achtergrond/alles", { doe: "stil", tot: "uur" })).statusCode, 200);
  for (const t of Object.keys(TAKEN) as (keyof typeof TAKEN)[]) assert.equal(!!pauze(t), t !== "backup", t);
  await call("POST", "/api/achtergrond/alles", { doe: "verder" }); assert.equal(pauze("import"), null);
});

test("stilgezet begint er niets, ook niet wat al in de rij stond; daarna gaat het verder", async () => {
  await call("POST", "/api/achtergrond/scans", { doe: "stil" });
  assert.equal(await zwaarRonde("scans", async () => "gedaan"), undefined); assert.equal((await taak("scans")).stand, "stil"); assert.equal((await taak("scans")).tot, null);
  assert.equal(await zwaar("documenten", async () => "gedaan"), "gedaan", "de rest gaat door");
  gaVerder(["scans"]); let los = () => {}; const eerst = zwaar("import", () => new Promise<void>((r) => { los = r; }));
  await even(20); const rij = zwaar("scans", async () => "gedaan"); assert.equal((await taak("scans")).stand, "beurt"); assert.equal((await taak("import")).stand, "bezig");
  zetStil(["scans"], 0); los(); await eerst; assert.equal(await rij, undefined);
  zetStil(["scans"], Date.now() + 30); await even(40); assert.equal(await zwaar("scans", async () => "gedaan"), "gedaan", "de tijd is om");
});

test("stilgezet tijdens het werk: het wacht zonder een plek bezet te houden, gaat verder waar het was, en kan intussen stoppen", async () => {
  let stap = 0, hoeftNiet = false;
  const werk = () => zwaar("import", async () => { for (let i = 0; i < 50; i++) { await adem(() => hoeftNiet); if (hoeftNiet) return "gestopt"; stap++; await even(10); } return "klaar"; });
  let p = werk(); await even(60); zetStil(["import"], 0); await even(60); const was = stap; assert.ok(was > 0);
  assert.equal(await zwaar("scans", async () => "gedaan"), "gedaan", "de plek is vrij");
  const t = await taak("import"); assert.deepEqual([t.stand, t.afronden], ["stil", false]); assert.equal(stap, was);
  gaVerder(["import"]); assert.equal(await p, "klaar"); assert.equal(stap, 50);
  p = werk(); await even(30); zetStil(["import"], 0); await even(30); hoeftNiet = true; assert.equal(await p, "gestopt");
});

test("nu doen: niet wachten op de nacht of op de rem; na een nieuwe stop remt het een stap langer", async () => {
  drukBron.magNu = () => false; assert.equal(await zwaarRonde("documenten", async () => "gedaan"), undefined);
  await call("POST", "/api/achtergrond/documenten", { doe: "nu" }); assert.equal(await zwaarRonde("documenten", async () => "gedaan"), "gedaan");
  const nu = Date.now(); onverwachtGestopt(["scans"], nu - 2 * 60_000); assert.equal((await taak("scans")).stand, "rem");
  zetStil(["scans"], 0); await call("POST", "/api/achtergrond/scans", { doe: "nu" }); assert.equal(geremd("scans"), null); assert.equal(pauze("scans"), null);
  onverwachtGestopt(["scans"], nu); assert.equal(geremd("scans"), nu + druk.REM_MS[1]);
});

test("hoeveel er nog ligt, en een vergeten pauze komt bij Gezondheid", async () => {
  db.prepare("INSERT INTO import_jobs (id,user_id,uploads,status,progress,created,updated) VALUES ('x',1,'[]','queued','{}',1,1)").run();
  zetStil(["import"], 0); assert.equal((await taak("import")).over, 1);
  const st = (await call("GET", "/api/import/status")).json(); assert.equal(st.stil, true);
  db.prepare("DELETE FROM import_jobs").run();
  assert.equal(drukControle(), null); assert.equal(drukControle(Date.now() + 73 * UUR)?.status, "warn");
});

test("tot morgen is acht uur in Nederland, ook als de klok verzet wordt", () => {
  assert.equal(morgen(Date.UTC(2026, 11, 26, 22)), Date.UTC(2026, 11, 27, 7)); assert.equal(morgen(Date.UTC(2026, 11, 26, 23, 30)), Date.UTC(2026, 11, 28, 7));
  assert.equal(morgen(Date.UTC(2027, 2, 27, 12)), Date.UTC(2027, 2, 28, 6));
});
