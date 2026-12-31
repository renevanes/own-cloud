/** Een import past pas als hij op elke server past. Een volle of stille reserve houdt gewone mail niet tegen. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "krapste-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "krap.test", MAIL_FROM: "rene@krap.test" });
const { buildApp } = await import("../src/server.js");
const { createToken, setPassword } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { getUser } = await import("../src/users.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { drainImports } = await import("../src/import/persistent.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { meetServers } = await import("../src/krapste.js");

const MB = 1024 ** 2, TB = 1e12, echt = runtime.ruimtes; let app: Awaited<ReturnType<typeof buildApp>>, token = "", ander = "";
const call = async (method: string, url: string, payload?: unknown, wie = token) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${wie}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) } }); return { status: r.statusCode, json: r.json() }; };
/** De server die het werk doet heeft genoeg; Praag krijgt zoveel vrij boven wat altijd vrij blijft. null: Praag zegt niets. */
const praag = (over: number | null) => { runtime.ruimtes = async () => [{ id: "a", naam: "Amsterdam", hier: true, ruimte: { totaal: TB, vrij: TB } }, { id: "p", naam: "Praag", hier: false, ruimte: over === null ? null : { totaal: 100 * MB, vrij: 64 * MB + over } }]; return meetServers(true); };
const mbox = (naam: string, n: number) => Buffer.from(Array.from({ length: n }, (_, i) => `From x@y Mon Jan 01 00:00:00 +0000 2024\r\nMessage-ID: <${naam}-${i}@x>\r\nSubject: ${naam} ${i}\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\n\r\n${"z".repeat(20_000)}\r\n\r\n`).join(""));
const klaar = async () => { await drainImports(); for (;;) { const s = (await call("GET", "/api/import/status")).json; if (!s.running) return s; await new Promise((r) => setTimeout(r, 30)); } };

before(async () => {
  app = await buildApp(); setPassword("een-goed-wachtwoord-123"); token = createToken(undefined, "test");
  const r = await call("POST", "/api/users", { name: "Sam", localpart: "sam", password: "nog-een-goed-wachtwoord-1" }); assert.equal(r.status, 200, JSON.stringify(r.json));
  ander = createToken(getUser(r.json.user.id)!, "test");
});
after(async () => { runtime.ruimtes = echt; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("het scherm en het begin van een upload rekenen met de server met de minste ruimte", async () => {
  await praag(10 * MB); assert.deepEqual((await call("GET", "/api/import/ruimte")).json, { vrij: 74 * MB, erbij: 10 * MB, server: "Praag" });
  assert.deepEqual((await call("GET", "/api/import/ruimte", undefined, ander)).json, { vrij: 74 * MB, erbij: 10 * MB }, "een ander ziet geen namen van servers");
  const r = await call("POST", "/api/import/uploads", { name: "groot.zip", size: 5 * MB }); assert.equal(r.status, 507); assert.match(r.json.error, /Op Praag is niet genoeg ruimte/); assert.deepEqual((await call("GET", "/api/import/uploads")).json, []);
  const s = await call("POST", "/api/import/uploads", { name: "groot.zip", size: 5 * MB }, ander); assert.equal(s.status, 507); assert.doesNotMatch(s.json.error, /Praag/);
  assert.equal((await call("POST", "/api/import/uploads", { name: "klein.zip", size: 4 * MB }, ander)).status, 200);
});

test("een server die niets zegt houdt niets tegen, maar het scherm zegt dat het niet zeker is", async () => {
  await praag(null); assert.deepEqual((await call("GET", "/api/import/ruimte")).json.onbekend, ["Praag"]);
  const u = await call("POST", "/api/import/uploads", { name: "stil.zip", size: 50 * MB }); assert.equal(u.status, 200); await call("DELETE", `/api/import/uploads/${u.json.id}`);
});

test("loopt een andere server onderweg vol, dan stopt het op tijd, blijft alles staan, en gaat het later verder", async () => {
  const data = mbox("half", 60), half = data.length >> 1; await praag(50 * MB);
  const u = (await call("POST", "/api/import/uploads", { name: "half.mbox", size: data.length })).json, put = (van: number, tot: number) => call("PUT", `/api/import/uploads/${u.id}?offset=${van}`, data.subarray(van, tot));
  assert.equal((await put(0, half)).status, 200); await praag(half - 1); const vol = await put(half, data.length); assert.equal(vol.status, 507); assert.match(vol.json.error, /Praag/);
  await praag(1.5 * half); const [a, b] = await Promise.all([put(half, data.length), put(half, data.length)]); assert.deepEqual([a.status, b.status].filter((x) => x === 200).length >= 1, true); assert.equal((await call("GET", "/api/import/uploads")).json[0].received, data.length);

  await praag(-1); assert.equal((await call("POST", "/api/import/start", {})).status, 200); let s = await klaar(); assert.equal(s.status, "paused"); assert.match(s.error, /Op Praag is niet genoeg ruimte/); assert.equal((await call("GET", "/api/import/uploads")).json.length, 1);
  const post = await storeRawMessage(Buffer.from("From: a@b.test\r\nTo: rene@krap.test\r\nSubject: gewone post\r\nMessage-ID: <gewoon@x>\r\n\r\nhoi")); assert.ok(post, "gewone mail komt gewoon binnen");
  await praag(50 * MB); assert.equal((await call("POST", `/api/import/jobs/${s.id}/resume`, {})).status, 200); s = await klaar(); assert.equal(s.status, "done", s.error); assert.equal(db.prepare("SELECT COUNT(*) FROM messages WHERE subject LIKE 'half %'").pluck().get(), 60);
});

test("met één server verandert er niets", async () => {
  runtime.ruimtes = async () => null; await meetServers(true); const r = (await call("GET", "/api/import/ruimte")).json; assert.ok(r.vrij > 0); assert.deepEqual(Object.keys(r), ["vrij", "erbij"]);
  const u = await call("POST", "/api/import/uploads", { name: "een.zip", size: MB }); assert.equal(u.status, 200);
});
