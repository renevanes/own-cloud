/** Meer domeinen en meer adressen (src/domeinen): bewijzen, ontvangen, versturen, inloggen en meeverhuizen bij vertrek. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-domeinen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "een.test"; process.env.MAIL_FROM = "owner@een.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { recipientUser, findLogin } = await import("../src/users.js");
const { net } = await import("../src/health.js");
const { senderFor, isLocalRecipient } = await import("../src/mail/send.js");
const { extraAdressen, onsDomein } = await import("../src/domeinen/index.js");
const { runtime } = await import("../src/cluster/runtime.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, txt: Record<string, string[]> = {}, stuk = false;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  const niets = () => Object.assign(new Error("weg"), { code: stuk ? "ETIMEOUT" : "ENOTFOUND" });
  net.resolver = { resolveMx: async () => { throw niets(); }, resolveTxt: async (n: string) => { if (stuk || !txt[n]) throw niets(); return txt[n].map((v) => [v]); }, resolve4: async () => [], reverse: async () => [] } as never;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een domein telt pas mee als de code in de DNS staat", async () => {
  const [, sanne] = await add("Sanne");
  ok(await call("GET", "/api/domeinen", undefined, sanne), 403); ok(await call("POST", "/api/domeinen", { domein: "twee.test" }, sanne), 403);
  for (const domein of ["een.test", "geen domein", "twee", "a@b.test", "127.0.0.1"]) ok(await call("POST", "/api/domeinen", { domein }), 400);
  const d = ok(await call("POST", "/api/domeinen", { domein: " Twee.TEST. " })).domeinen[0]; assert.equal(d.domein, "twee.test"); ok(await call("POST", "/api/domeinen", { domein: "twee.test" }), 400);
  assert.equal(onsDomein("twee.test"), false); ok(await call("POST", "/api/adressen", { adres: "info@twee.test", id: 1 }), 400);
  const kijk = async () => ok(await call("POST", "/api/domeinen/twee.test/controleren"));
  let r = await kijk(); assert.equal(r.domeinen[0].bewezen, null); assert.equal(r.gezien.regels[0].goed, false);
  stuk = true; r = await kijk(); assert.equal(r.gezien.regels[0].goed, null); stuk = false;
  txt["twee.test"] = ["eigen-cloud-domein=verkeerd"]; assert.equal((await kijk()).domeinen[0].bewezen, null);
  txt["twee.test"] = ["v=spf1 a:mail.een.test ~all", d.regels[0].waarde]; r = await kijk();
  assert.ok(r.domeinen[0].bewezen); assert.deepEqual(r.gezien.regels.filter((x: any) => x.goed).map((x: any) => x.id), ["code", "spf"]);
  assert.equal(onsDomein("twee.test"), true);
});

test("een extra adres ontvangt, verstuurt en logt in; een onbekend adres op het extra domein wordt geweigerd", async () => {
  const sanne = findLogin("sanne")!.id, bij = (adres: string, id = sanne) => call("POST", "/api/adressen", { adres, id });
  ok(await bij("Info@twee.test")); ok(await bij("verkoop@een.test")); ok(await bij("sanne@twee.test", 1));
  for (const adres of ["info@twee.test", "sanne@een.test", "owner@een.test", "abuse@twee.test", "x@drie.test", "a@b@twee.test", "in fo@twee.test"]) ok(await bij(adres), 400);
  ok(await bij("los@twee.test", 999), 400); ok(await call("POST", "/api/users", { name: "Verkoop", localpart: "verkoop", password: "verkoop-password" }), 400);
  assert.equal(recipientUser("INFO+bon@twee.test"), sanne); assert.equal(recipientUser("verkoop@een.test"), sanne); assert.equal(recipientUser("sanne@twee.test"), 1);
  assert.equal(recipientUser("onbekend@twee.test"), null); assert.equal(recipientUser("onbekend@een.test"), 1);
  assert.equal(await isLocalRecipient("info@twee.test"), true); assert.equal(await isLocalRecipient("onbekend@twee.test"), false);
  assert.equal(findLogin("info@twee.test")!.id, sanne);
  assert.match(senderFor(sanne, "info@twee.test").from, /"Sanne" <info@twee\.test>/); assert.match(senderFor(1, "sanne@twee.test").from, /sanne@twee\.test/);
  assert.throws(() => senderFor(sanne, "sanne@twee.test")); assert.throws(() => senderFor(sanne, "owner@een.test"));
  const token = ok(await call("POST", "/api/login", { user: "sanne", password: "Sanne-password" })).token;
  ok(await call("POST", "/api/mail/send", { to: "owner@een.test", subject: "Hoi", text: "x", van: "owner@een.test" }, token), 400);
  ok(await call("POST", "/api/mail/send", { to: "owner@een.test", subject: "Hoi", text: "x", van: "info@twee.test" }, token));
  assert.equal(db.prepare("SELECT from_addr FROM messages WHERE user_id=1 AND subject='Hoi'").pluck().get(), "info@twee.test");
  assert.deepEqual(ok(await call("GET", "/api/postvakken", undefined, token)).own.adressen, ["info@twee.test", "verkoop@een.test"]);
  ok(await call("DELETE", "/api/domeinen/twee.test"), 409);
});

test("een adres is los te halen, en gaat bij vertrek mee naar het postvak", async () => {
  const sanne = findLogin("sanne")!.id, [timId] = await add("Tim"), url = `/api/users/${sanne}/vertrek`;
  ok(await call("DELETE", "/api/adressen/verkoop@een.test")); assert.equal(recipientUser("verkoop@een.test"), 1); ok(await call("DELETE", "/api/adressen/verkoop@een.test"), 404);
  ok(await call("POST", url, { naar: timId, delen: ["mail"], adres: true })); const token = ok(await call("POST", "/api/login", { user: "sanne", password: "Sanne-password" })).token;
  ok(await call("PUT", "/api/vertrek", { akkoord: true }, token)); const { postvak } = ok(await call("POST", `${url}/uitvoeren`, { confirm: "sanne" }));
  assert.deepEqual(extraAdressen(postvak), ["info@twee.test"]); assert.equal(recipientUser("info@twee.test"), postvak);
  // Wie zonder overdracht weggaat, laat geen adres achter dat nog mail aanneemt.
  ok(await call("POST", "/api/adressen", { adres: "tim@twee.test", id: timId })); ok(await call("DELETE", `/api/users/${timId}`, { confirm: "tim" }));
  assert.equal(recipientUser("tim@twee.test"), null);
  const log = ok(await call("GET", "/api/logboek")); assert.ok(JSON.stringify(log).includes("domein-bij"));
});

test("zolang niet elke server het kent, komt er niets bij", async (t) => {
  t.mock.method(runtime, "featureMissing", (f: string) => f === "domeinen-v1");
  ok(await call("POST", "/api/domeinen", { domein: "drie.test" }), 409); ok(await call("POST", "/api/adressen", { adres: "x@een.test", id: 1 }), 409); assert.ok(ok(await call("GET", "/api/domeinen")).reden);
});
