/** Een server die bijna vol is: wat kan wachten wacht, nieuwe mail komt door, er gaat niets weg, er wordt niets gekocht, en met ruimte gaat het vanzelf verder. */
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "grens-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "grens.test", MAIL_FROM: "rene@grens.test" });
const { buildApp } = await import("../src/server.js");
const { createToken, setPassword } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { drainImports } = await import("../src/import/persistent.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { meetServers } = await import("../src/krapste.js");
const { houdVrij, schijfmeter, ServerVol } = await import("../src/schijfruimte.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { ruimteStraks } = await import("../src/opslag/ruimtestraks.js");

/** Een schijf van 100 GB: oud stopt bij 5 GB vrij, nieuw bij 2 GB, en post bij 1 GB. */
const GB = 1e9, echt = { ruimte: schijfmeter.ruimte, ruimtes: runtime.ruimtes }; let vrij = 50, app: Awaited<ReturnType<typeof buildApp>>, token = "", n = 0;
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) } }); return { code: r.statusCode, json: r.json() }; };
const mail = (oud = false) => storeRawMessage(Buffer.from(`From: a@b.test\r\nTo: rene@grens.test\r\nSubject: ${oud ? "oud" : "nieuw"}\r\nMessage-ID: <m${++n}@x>\r\n\r\nhoi`), { oud });
async function bestand() {
  const f = new FormData(); f.append("file", new Blob([new Uint8Array(crypto.randomBytes(1000))]), `b${++n}.bin`); const q = new Response(f);
  const r = await app.inject({ method: "POST", url: "/api/bestanden/upload", payload: Buffer.from(await q.arrayBuffer()), headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID(), "content-type": q.headers.get("content-type")! } });
  return { code: r.statusCode, json: r.json() };
}
const tel = (t: string) => db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get() as number;
const wacht = async () => (await vraag("GET", "/api/opslag/servers")).json.wacht;
const status = async () => (await vraag("GET", "/api/import/status")).json;
const klaar = async () => { await drainImports(); for (;;) { const s = await status(); if (!s.running) return s; await new Promise((r) => setTimeout(r, 20)); } };

before(async () => { app = await buildApp(); setPassword("een-goed-wachtwoord-123"); token = createToken(undefined, "test"); schijfmeter.ruimte = () => ({ totaal: 100 * GB, vrij: vrij * GB }); });
afterEach(() => { vrij = 50; });
after(async () => { schijfmeter.ruimte = echt.ruimte; runtime.ruimtes = echt.ruimtes; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wat kan wachten stopt het eerst, dan foto's en bestanden, en nieuwe mail het laatst", () => {
  for (const t of [20, 60, 100, 1000]) { const [post, nieuw, oud] = (["post", "nieuw", "oud"] as const).map((v) => houdVrij(t * GB, v)); assert.ok(post < nieuw && nieuw <= oud, `${t} GB`); }
});

test("bijna vol: er gaat niets weg, er wordt niets gekocht, en nieuwe mail komt binnen", async () => {
  assert.ok(await mail()); assert.ok(await mail(true)); assert.equal((await bestand()).code, 200); const files = tel("files"), mails = tel("messages");

  vrij = 4; await assert.rejects(mail(true), (e: Error) => e instanceof ServerVol && /Daarna gaat het vanzelf verder\. Nieuwe mail komt gewoon binnen\.$/.test(e.message));
  assert.equal((await bestand()).code, 200, "nieuwe foto's en bestanden gaan nog door"); assert.ok(await mail());

  vrij = 1.5; const vol = await bestand(); assert.equal(vol.code, 507); assert.match(vol.json.error, /blijft over voor nieuwe mail/); assert.ok(await mail(), "nieuwe mail komt nog steeds binnen");
  await drainImports(); assert.deepEqual([tel("files"), tel("messages")], [files + 1, mails + 2]); assert.equal(tel("cluster_jobs"), 0);

  vrij = 50; assert.ok(await mail(true)); assert.equal((await bestand()).code, 200);
});

test("een import wacht op ruimte, gaat vanzelf verder, en begint niet telkens opnieuw", async () => {
  const data = Buffer.from(Array.from({ length: 30 }, (_, i) => `From x@y Mon Jan 01 00:00:00 +0000 2024\r\nMessage-ID: <imp-${i}@x>\r\nSubject: imp ${i}\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\n\r\nhoi\r\n\r\n`).join(""));
  const u = (await vraag("POST", "/api/import/uploads", { name: "oud.mbox", size: data.length })).json; assert.equal((await vraag("PUT", `/api/import/uploads/${u.id}?offset=0`, data)).code, 200);
  vrij = 4; assert.equal((await vraag("POST", "/api/import/start", {})).code, 200); let s = await klaar();
  assert.partialDeepStrictEqual(s, { status: "paused", wacht: true }); assert.match(s.error, /Daarna gaat het vanzelf verder/);
  assert.equal(db.prepare("SELECT titel FROM meldingen WHERE soort = 'cloud.import' ORDER BY id DESC LIMIT 1").pluck().get(), "De import wacht op ruimte"); assert.equal((await vraag("GET", "/api/import/uploads")).json.length, 1, "wat je uploadde blijft staan");
  const komtWacht = await wacht(); assert.equal(komtWacht?.wat, "oud");

  vrij = 4.2; assert.equal((await klaar()).status, "paused", "nog niet genoeg"); vrij = 50; s = await klaar(); assert.equal(s.status, "done", s.error); assert.equal(s.wacht, false);
  assert.equal(db.prepare("SELECT COUNT(*) FROM messages WHERE subject LIKE 'imp %'").pluck().get(), 30); assert.equal(await wacht(), null);
});

test("stop je een import die wacht, dan begint hij niet vanzelf weer", async () => {
  const data = Buffer.from("From x@y Mon Jan 01 00:00:00 +0000 2024\r\nMessage-ID: <stop@x>\r\nSubject: stop\r\n\r\nhoi\r\n\r\n");
  const u = (await vraag("POST", "/api/import/uploads", { name: "stop.mbox", size: data.length })).json; await vraag("PUT", `/api/import/uploads/${u.id}?offset=0`, data);
  vrij = 4; await vraag("POST", "/api/import/start", {}); const s = await klaar(); assert.equal(s.wacht, true); await vraag("POST", `/api/import/jobs/${s.id}/cancel`, {});
  vrij = 50; const na = await klaar(); assert.partialDeepStrictEqual(na, { status: "cancelled", wacht: false }); assert.match(na.error, /Import gestopt/); assert.equal(db.prepare("SELECT COUNT(*) FROM messages WHERE subject = 'stop'").pluck().get(), 0);
});

test("een volle reserve houdt oude mail tegen, maar geen nieuwe foto's of bestanden", async () => {
  let reserve = 1.5; runtime.ruimtes = async () => [{ id: "a", naam: "Amsterdam", hier: true, ruimte: { totaal: 100 * GB, vrij: 50 * GB } }, { id: "p", naam: "Praag", hier: false, ruimte: { totaal: 100 * GB, vrij: reserve * GB } }] as never;
  await meetServers(true); const r = await vraag("POST", "/api/import/uploads", { name: "x.zip", size: 1000 }); assert.equal(r.code, 507); assert.match(r.json.error, /Op Praag/);
  assert.equal((await bestand()).code, 200); assert.ok(await mail()); reserve = 50; await meetServers(true); assert.equal((await vraag("POST", "/api/import/uploads", { name: "x.zip", size: 1000 })).code, 200);
  runtime.ruimtes = echt.ruimtes; await meetServers(true);
});

test("Gezondheid zegt dat er iets wacht, en waar", () => {
  const s = (vrij: number, naam = "Praag") => ({ id: naam, naam, totaal: 100 * GB, vrij: vrij * GB });
  assert.match(ruimteStraks([s(4), s(50, "Amsterdam")], GB)!.detail, /^Op Praag is nog 4,0 GB vrij\. Oude mail, imports .* wachten/); assert.match(ruimteStraks([s(4)], GB)!.detail, /^Er is nog 4,0 GB vrij\./);
  assert.match(ruimteStraks([s(5.5)], GB)!.detail, /past misschien niet/, "nog niet gestopt, wel krap");
});
