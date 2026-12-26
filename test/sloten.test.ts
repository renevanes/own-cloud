/** Geheimen in de database: op slot zodra het mag, en nooit eerder dan elke versie waar je naar terug kunt het kan lezen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sloten-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "slot.test", MAIL_FROM: "rene@slot.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { hashPassword, setPassword, setUserPassword, verifyPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting, sluitInstellingen } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { config } = await import("../src/config.js");
const { erbij, slotOveral } = await import("../src/cluster/vorige.js");

let app: Awaited<ReturnType<typeof buildApp>>;
const WW = "vier losse woorden achterelkaar", ruw = (k: string) => db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(k) as string;
const inloggen = (password: string, remoteAddress = "192.0.2.1") => app.inject({ method: "POST", url: "/api/login", payload: { password }, remoteAddress });
before(async () => { app = await buildApp(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("postvakwachtwoorden: eerst zoals het was, daarna op slot, en altijd te lezen", () => {
  runtime.nieuwSlot = () => false;
  setSetting("gmail_password", "abcdefgh"); setSetting("mailkopie_token_x", "toestemming"); setSetting("mail_from", "a@slot.test"); setSetting("mail_relay", "");
  assert.equal(ruw("gmail_password"), "abcdefgh"); sluitInstellingen(); assert.equal(ruw("gmail_password"), "abcdefgh", "nog niet");
  runtime.nieuwSlot = () => true; sluitInstellingen();
  for (const [k, v] of [["gmail_password", "abcdefgh"], ["mailkopie_token_x", "toestemming"]]) { assert.match(ruw(k), /^slot1:/); assert.doesNotMatch(ruw(k), new RegExp(v)); assert.equal(getSetting(k), v); }
  assert.equal(ruw("mail_from"), "a@slot.test"); assert.equal(ruw("mail_relay"), "", "leeg blijft leeg");
  const was = ruw("gmail_password"); setSetting("gmail_password", "abcdefgh"); sluitInstellingen(); assert.equal(ruw("gmail_password"), was, "niet telkens opnieuw schrijven");
  db.prepare("UPDATE settings SET value = ? WHERE key = 'mailkopie_token_x'").run(was); assert.equal(getSetting("mailkopie_token_x"), undefined, "een slot hoort bij één instelling");
  const secret = config.sessionSecret; config.sessionSecret = "een-ander"; assert.equal(getSetting("gmail_password"), undefined, "geen fout, wel weg"); config.sessionSecret = secret;
});

test("pas als elke versie waar je naar terug kunt het ook kan", () => {
  const nu = Date.now(), uur = 3600_000, oud = [{ version: "1.1", image: null, caddyImage: null, at: nu - 200 * uur }];
  let lijst = oud as ReturnType<typeof erbij> & object; assert.equal(slotOveral([], "1.2"), false); assert.equal(slotOveral(lijst, "1.1"), false);
  for (const [v, t] of [["1.2", 190], ["1.3", 180], ["1.4", 175]] as const) lijst = erbij(lijst, { version: v, image: null, caddyImage: null }, nu - t * uur)!;
  assert.equal(slotOveral(lijst, "1.4", nu - 174 * uur), false, "1.1 is nog te kiezen");
  lijst = erbij(lijst, { version: "1.5", image: null, caddyImage: null }, nu - 170 * uur)!;
  assert.equal(slotOveral(lijst, "1.5", nu), true, "1.1 valt af");
});

test("inloggen maakt een oud wachtwoord sterker zonder je ergens uit te loggen", async () => {
  runtime.nieuwSlot = () => false; setPassword(WW); assert.match(ruw("password_hash"), /^scrypt\$/);
  const token = createToken(undefined, "test"), mag = async () => (await app.inject({ url: "/api/settings", headers: { authorization: `Bearer ${token}` } })).statusCode;
  assert.equal((await inloggen(WW)).statusCode, 200); assert.match(ruw("password_hash"), /^scrypt\$/, "nog niet");
  runtime.nieuwSlot = () => true; assert.equal((await inloggen("fout wachtwoord hier")).statusCode, 401); assert.match(ruw("password_hash"), /^scrypt\$/);
  assert.equal((await inloggen(WW)).statusCode, 200); assert.match(ruw("password_hash"), /^scrypt5\$/); assert.equal(await mag(), 200);
  assert.equal((await inloggen(WW)).statusCode, 200); assert.equal((await inloggen("fout wachtwoord hier", "192.0.2.3")).statusCode, 401);
  assert.ok(verifyPassword(WW, hashPassword(WW)) && verifyPassword(WW, hashPassword(WW, "scrypt")) && !verifyPassword("x", hashPassword(WW)));
  assert.ok(!verifyPassword(WW, "anders$00$00") && !verifyPassword(WW, "constructor$00$00"));
});

test("een ander lid ook, en veel pogingen tegelijk komen niet langs de rem", async () => {
  runtime.nieuwSlot = () => false; const nu = Date.now();
  db.prepare("INSERT INTO users (id, localpart, name, status, session_gen, created, updated) VALUES (2,'tim','Tim','active',0,?,?)").run(nu, nu); setUserPassword(2, WW);
  runtime.nieuwSlot = () => true; const hash = () => db.prepare("SELECT password_hash FROM users WHERE id = 2").pluck().get() as string;
  assert.match(hash(), /^scrypt\$/);
  assert.equal((await app.inject({ method: "POST", url: "/api/login", payload: { user: "tim", password: WW }, remoteAddress: "192.0.2.5" })).statusCode, 200); assert.match(hash(), /^scrypt5\$/);
  const codes = (await Promise.all(Array.from({ length: 12 }, () => inloggen("fout wachtwoord hier", "192.0.2.9")))).map((r) => r.statusCode);
  assert.equal(codes.filter((c) => c === 401).length, 5); assert.equal(codes.filter((c) => c === 429).length, 7);
});

test("niet wachten: de eigenaar zet het slot nu aan, en versies van daarvoor zijn dan niet meer te kiezen", async () => {
  const { nieuwSlot, terugKeuzes, zetSlotNu, FEATURES } = await import("../src/cluster/updates.js");
  process.env.EIGEN_VERSION = "1.3";
  const nu = Date.now(), v = "1.3", waarden = new Map<string, string>([["versies_gedraaid", JSON.stringify([{ version: "1.1", image: "x@1", caddyImage: null, at: nu - 9e6 }, { version: "1.2", image: "x@2", caddyImage: null, at: nu - 6e6, slot: true }, { version: v, image: "x@3", caddyImage: null, at: nu - 3e6, slot: true }])]]);
  let kent = false;
  const svc = { cfg: {}, self: { id: "a" }, db, getSetting: (k: string) => waarden.get(k) ?? getSetting(k), nodes: () => [{ id: "b", kind: "data", status: "ready" }] } as any;
  const infos = () => waarden.set("node_info", JSON.stringify({ b: { version: v, features: kent ? FEATURES : [] } })); infos();
  assert.throws(() => zetSlotNu(svc), /nieuwste versie/);
  kent = true; infos(); assert.equal(nieuwSlot(svc), false);
  assert.deepEqual(terugKeuzes(svc).map((g) => g.version), ["1.2", "1.1"]); zetSlotNu(svc);
  assert.equal(nieuwSlot(svc), true); assert.deepEqual(terugKeuzes(svc).map((g) => g.version), ["1.2"]);
  delete process.env.EIGEN_VERSION;
});
