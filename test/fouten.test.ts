import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-fouten-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { getUser } = await import("../src/users.js") as any;
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { MAX_ROWS, KEEP_MS, groep, titel } = await import("../src/fouten.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner: string;
const call = (method: string, url: string, payload?: unknown, token: string | null = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
const crash = (regel: number, bericht = "null") => `java.lang.NullPointerException: ${bericht}\n\tat nl.eigencloud.app.MainActivity.open(MainActivity.java:${regel})\n\tat android.app.Activity.performCreate(Activity.java:8000)`;
const stuur = (fouten: unknown[], token?: string) => call("POST", "/api/fouten", { toestel: "Fairphone 5", android: "14", fouten }, token);

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); });
after(async () => { runtime.enabled = false; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("titel en groep: zonder package, regelnummers en getallen tellen niet mee", () => {
  assert.equal(titel(`Draad: main\n${crash(1, "x")}`), "NullPointerException: x");
  assert.equal(titel("TypeError: a is undefined"), "TypeError: a is undefined");
  assert.equal(groep("CRASH", crash(10, "rij 5")), groep("CRASH", crash(99, "rij 6")));
  assert.notEqual(groep("CRASH", crash(10)), groep("DRAAD", crash(10)));
  assert.notEqual(groep("CRASH", crash(10)), groep("CRASH", crash(10).replace("MainActivity.open", "MainActivity.dicht")));
});

test("dezelfde fout staat één keer in de lijst, een herhaalde verzending telt niet dubbel", async () => {
  const now = Date.now(), a = { soort: "CRASH", at: now - 5000, versie: "1.45", tekst: crash(10) }, b = { soort: "CRASH", at: now - 1000, versie: "1.46", tekst: crash(12) };
  assert.equal((await stuur([a, b])).json().nieuw, 2);
  assert.equal((await stuur([a, b])).json().nieuw, 0);
  let r = (await call("GET", "/api/fouten")).json();
  assert.equal(r.fouten.length, 1); assert.equal(r.nieuw, 2);
  assert.deepEqual([r.fouten[0].aantal, r.fouten[0].versie, r.fouten[0].toestel, r.fouten[0].laatst], [2, "1.46", "Fairphone 5", now - 1000]);
  await call("POST", "/api/fouten/gezien");
  r = (await call("GET", "/api/fouten")).json(); assert.equal(r.nieuw, 0); assert.equal(r.fouten[0].nieuw, 0);
  assert.equal((await call("DELETE", `/api/fouten/${r.fouten[0].id}`)).json().fouten.length, 0);
  assert.equal((await call("DELETE", `/api/fouten/${r.fouten[0].id}`)).statusCode, 404);
});

test("alleen met inlog, onzin wordt geweigerd, oud en te veel wordt opgeruimd", async () => {
  assert.equal((await call("GET", "/api/fouten", undefined, null)).statusCode, 401);
  assert.equal((await call("POST", "/api/fouten", { fouten: [] }, null)).statusCode, 401);
  const now = Date.now();
  assert.equal((await stuur([{ soort: "ANDERS", at: now, versie: "1", tekst: "x" }])).statusCode, 400);
  assert.equal((await stuur([{ soort: "CRASH", at: now, versie: "1", tekst: "x".repeat(10_001) }])).statusCode, 400);
  assert.equal((await stuur([{ soort: "CRASH", at: now - KEEP_MS - 1000, versie: "1", tekst: "oud" }])).json().nieuw, 0);
  for (let i = 0; i < 5; i++) await stuur(Array.from({ length: 50 }, (_, k) => ({ soort: "SCHERM", at: now - 10_000 + i * 50 + k, versie: "1", tekst: `TypeError: ${"abcdefghij"[i]}` })));
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM app_errors").get() as any).n, MAX_ROWS);
  assert.equal((await call("GET", "/api/fouten")).json().fouten[0].titel, "TypeError: e", "de nieuwste blijven");
  await call("DELETE", "/api/fouten");
  assert.equal((await call("GET", "/api/fouten")).json().fouten.length, 0);
});

test("een andere gebruiker ziet jouw fouten niet, en zijn fouten verdwijnen met zijn account", async () => {
  const made = await call("POST", "/api/users", { name: "Sam", localpart: "sam", password: "another-long-password" });
  assert.equal(made.statusCode, 200, made.body);
  const id = (db.prepare("SELECT id FROM users WHERE localpart='sam'").get() as any).id, sam = createToken(getUser(id));
  await stuur([{ soort: "CRASH", at: Date.now(), versie: "1", tekst: "van sam" }], sam);
  assert.equal((await call("GET", "/api/fouten")).json().fouten.length, 0);
  const mine = (await call("GET", "/api/fouten", undefined, sam)).json(); assert.equal(mine.fouten.length, 1);
  assert.equal((await call("DELETE", `/api/fouten/${mine.fouten[0].id}`)).statusCode, 404);
  const gone = await call("DELETE", `/api/users/${id}`, { confirm: "sam@family.test" }); assert.equal(gone.statusCode, 200, gone.body);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM app_errors WHERE user_id=?").get(id) as any).n, 0);
});

test("tijdens een rollende update wordt er nog niet geschreven", async () => {
  const echt = runtime.featureMissing;
  try {
    (runtime as any).featureMissing = (f: string) => f === "fouten-v1";
    assert.equal((await stuur([{ soort: "CRASH", at: Date.now(), versie: "1", tekst: "x" }])).statusCode, 409);
  } finally { (runtime as any).featureMissing = echt; }
});
