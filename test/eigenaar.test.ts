/** De cloud overdragen aan een nieuwe eigenaar, en daarna de vorige eigenaar zonder verlies laten vertrekken (src/eigenaar). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-eigenaar-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "baas.test"; process.env.MAIL_FROM = "owner@baas.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken, tokenUser } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { config } = await import("../src/config.js");
const users = await import("../src/users.js");
const { GELDIG_MS } = await import("../src/eigenaar/index.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { base32Decode, totpCode } = await import("../src/security/totp.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, tim: string, timId: number, noor: string, noorId: number, timGeheim = "", timCodes: string[] = [];
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string): Promise<[number, string]> => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token]; };
const mail = (onderwerp: string, extra = {}) => storeRawMessage(Buffer.from(`From: x@y.test\r\nTo: a@baas.test\r\nMessage-ID: <${onderwerp}@y.test>\r\nSubject: ${onderwerp}\r\n\r\nHallo`), { folder: "inbox", ...extra } as any);
const WW = "long-test-password";
const stapAan = async (token: string, password: string) => {
  const { secret } = ok(await call("POST", "/api/security/mfa/enrol", { password }, token));
  const r = ok(await call("POST", "/api/security/mfa/confirm", { code: totpCode(base32Decode(secret)) }, token));
  return { token: r.token as string, secret: secret as string, codes: r.recoveryCodes as string[] };
};

before(async () => { app = await buildApp(); setPassword(WW); owner = createToken(); [timId, tim] = await add("Tim"); [noorId, noor] = await add("Noor"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("vragen kan alleen de eigenaar, met wachtwoord, aan een gewoon lid", async () => {
  ok(await call("POST", "/api/eigenaar", { naar: timId, password: WW }, noor), 403);
  ok(await call("POST", "/api/eigenaar", { naar: timId, password: "verkeerd-wachtwoord" }), 400);
  ok(await call("POST", "/api/eigenaar", { naar: 1, password: WW }), 400);
  setSetting("mailkopie_bronnen", JSON.stringify([{ id: "a" }])); ok(await call("POST", "/api/eigenaar", { naar: timId, password: WW }), 409); setSetting("mailkopie_bronnen", "[]");
  setSetting("gmail_mode", "naast"); assert.match(ok(await call("GET", "/api/eigenaar")).reden, /Gmail/); setSetting("gmail_mode", "uit");
  const mist = runtime.featureMissing; (runtime as any).featureMissing = () => true; ok(await call("POST", "/api/eigenaar", { naar: timId, password: WW }), 409); (runtime as any).featureMissing = mist;
  assert.equal(ok(await call("GET", "/api/eigenaar", undefined, tim)).vraag, null); ok(await call("POST", "/api/eigenaar/aannemen", { password: "Tim-password" }, tim), 404);
});

test("de ander kan weigeren, de eigenaar kan intrekken en na twee weken vervalt de vraag", async () => {
  const vraag = async () => ok(await call("POST", "/api/eigenaar", { naar: timId, password: WW }));
  assert.equal((await vraag()).vraag.naar, "Tim"); assert.equal(ok(await call("GET", "/api/me", undefined, tim)).user.eigenaarGevraagd, true);
  assert.ok(ok(await call("GET", "/api/doen", undefined, tim)).items.some((x: any) => x.id === "cloud:eigenaar")); assert.equal(ok(await call("GET", "/api/eigenaar", undefined, noor)).vraag, null);
  ok(await call("DELETE", "/api/eigenaar", undefined, noor), 404); ok(await call("POST", "/api/eigenaar/aannemen", { password: "Noor-password" }, noor), 404);
  ok(await call("DELETE", "/api/eigenaar", undefined, tim)); ok(await call("POST", "/api/eigenaar/aannemen", { password: "Tim-password" }, tim), 404);
  await vraag(); assert.equal(ok(await call("DELETE", "/api/eigenaar")).vraag, null);
  await vraag(); setSetting("eigenaar_vraag", JSON.stringify({ van: 1, naar: timId, gevraagd: Date.now() - GELDIG_MS })); ok(await call("POST", "/api/eigenaar/aannemen", { password: "Tim-password" }, tim), 404);
});

test("na het aannemen is de ander de eigenaar, houdt iedereen zijn gegevens en opent een oud bewijs niets", async () => {
  const vanOwner = await mail("Van de oude eigenaar"), vanTim = await mail("Van Tim", { userId: timId });
  const agenda = ok(await call("POST", "/api/calendars", { name: "Samen", color: "#112233" })).id; const s = ok(await call("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member: "tim", role: "write" })).id; ok(await call("POST", `/api/sharing/${s}/respond`, { accept: true }, tim));
  ok(await call("PUT", `/api/users/${timId}/rol`, { rol: "betaler" })); setSetting(`storage_limit:${timId}`, "1000000"); setSetting("gmail_password", "geheim"); setSetting("alert_email", "oud@elders.test"); setSetting("owner_session_gen", "0"); owner = createToken();
  const exp = String(Date.now() + 1e9), oudste = `${exp}.${crypto.createHmac("sha256", config.sessionSecret).update(exp).digest("base64url")}`; assert.equal(tokenUser(oudste), 1);
  ok(await call("PUT", "/api/noodhulp", { wie: noorId, password: WW }));
  db.prepare("INSERT INTO app_credentials VALUES ('nas',1,'x','Kopie thuis','[\"thuiskopie\"]',1,?,0)").run(Date.now() + 1e9);

  ok(await call("POST", "/api/eigenaar", { naar: timId, password: WW }));
  const timStap = await stapAan(tim, "Tim-password"); tim = timStap.token; timGeheim = timStap.secret; timCodes = timStap.codes;
  ok(await call("POST", "/api/eigenaar/aannemen", { password: "Verkeerd-password", code: timStap.codes[0] }, tim), 400); assert.equal(users.OWNER_ID, 1);
  assert.equal(ok(await call("POST", "/api/eigenaar/aannemen", { password: "Tim-password", code: timStap.codes[0] }, tim)).eigenaar, true);
  assert.equal(users.OWNER_ID, timId); assert.equal(getSetting("mail_from"), "tim@baas.test");

  // Het alleroudste soort bewijs hoorde bij gebruiker 1: dat mag de cloud van Tim niet openen.
  assert.equal(tokenUser(oudste), null);
  const me = (t: string) => call("GET", "/api/me", undefined, t).then((r) => ok(r).user);
  const nu = await me(tim), oud = await me(owner); assert.deepEqual([nu.id, nu.owner, nu.address], [timId, true, "tim@baas.test"]); assert.deepEqual([oud.id, oud.owner, oud.address], [1, false, "owner@baas.test"]);
  ok(await call("GET", "/api/users", undefined, owner), 403); assert.equal(ok(await call("GET", "/api/users", undefined, tim)).users.length, 3);
  ok(await call("POST", "/api/login", { user: "owner", password: WW })); ok(await call("POST", "/api/login", { user: "tim", password: "Tim-password", code: totpCode(base32Decode(timGeheim), Date.now() + 30_000) })); ok(await call("POST", "/api/login", { user: "tim", password: WW }), 401);
  ok(await call("GET", `/api/mail/messages/${vanOwner}`, undefined, owner)); ok(await call("GET", `/api/mail/messages/${vanOwner}`, undefined, tim), 404); ok(await call("GET", `/api/mail/messages/${vanTim}`, undefined, tim));
  assert.equal(ok(await call("GET", "/api/calendars", undefined, tim)).find((c: any) => c.id === agenda).role, "write"); assert.equal(ok(await call("GET", "/api/calendars", undefined, owner)).find((c: any) => c.id === agenda).role, "owner");
  assert.equal(users.recipientUser("owner@baas.test"), 1); assert.equal(users.recipientUser("tim@baas.test"), timId);
  const zonder = await mail("Zonder adres"); assert.equal(db.prepare("SELECT user_id FROM messages WHERE id=?").pluck().get(zonder), timId);
  for (const k of ["gmail_password", "alert_email", `storage_limit:${timId}`, "eigenaar_vraag"]) assert.equal(getSetting(k), undefined, k);
  for (const t of ["rollen", "app_credentials", "noodhulp"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(), 0, t);
  assert.ok(ok(await call("GET", "/api/logboek", undefined, tim)).regels.some((x: any) => x.soort === "eigenaar"));
});

test("een nieuw lid krijgt een vrij nummer en de vorige eigenaar kan daarna vertrekken zonder verlies", async () => {
  const id = ok(await call("POST", "/api/users", { name: "Bo", localpart: "bo", password: "Bo-password-1" }, tim)).user.id; assert.ok(![1, timId, noorId].includes(id));
  const url = "/api/users/1/vertrek", d = ok(await call("GET", url, undefined, tim)); ok(await call("POST", url, { naar: timId, delen: d.delen.map((x: any) => x.id) }, tim)); ok(await call("PUT", "/api/vertrek", { akkoord: true }, owner));
  const { postvak } = ok(await call("POST", `${url}/uitvoeren`, { confirm: "owner" }, tim));
  ok(await call("GET", "/api/me", undefined, owner), 401); assert.equal(users.recipientUser("owner@baas.test"), postvak);
  assert.equal(db.prepare("SELECT user_id FROM messages WHERE subject='Van de oude eigenaar'").pluck().get(), postvak); assert.equal(ok(await call("GET", "/api/calendars", undefined, tim)).filter((c: any) => c.name.startsWith("Samen"))[0].role, "owner");
  assert.throws(() => users.deleteUserData(timId));
});

test("de cloud kan ook weer terug naar iemand anders", async () => {
  tim = createToken(users.getUser(timId)!); ok(await call("POST", "/api/eigenaar", { naar: noorId, password: "Tim-password", code: timCodes[1] }, tim));
  const noorStap = await stapAan(noor, "Noor-password"); noor = noorStap.token;
  ok(await call("POST", "/api/eigenaar/aannemen", { password: "Noor-password", code: noorStap.codes[0] }, noor));
  assert.equal(users.OWNER_ID, noorId); assert.equal(ok(await call("GET", "/api/me", undefined, tim)).user.owner, false); assert.equal(ok(await call("GET", "/api/me", undefined, noor)).user.owner, true);
  ok(await call("DELETE", `/api/users/${timId}`, { confirm: "tim" }, noor)); ok(await call("GET", "/api/me", undefined, tim), 401);
});
