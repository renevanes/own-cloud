/** Inloggen zonder wachtwoord, goedgekeurd op je telefoon (src/security/telefoon.ts). De telefoon is hier een sleutel in het geheugen. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-telefoon-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { getUser } = await import("../src/users.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { goedTekst, koppelTekst, sleutelId, vergeetVragenVoorTests, MAX_VREEMD, MAX_OPEN } = await import("../src/security/telefoon.js");
const { deblokkeer } = await import("../src/security/blokkade.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, beurt = 0;
/** Elke test zijn eigen adres: de rem per bezoeker telt anders door. */
let ip = "";
const call = (method: string, url: string, payload?: unknown, token: string | null = owner, van = ip) =>
  app.inject({ method: method as any, url, payload: payload as any, remoteAddress: van, headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537", ...(token ? { authorization: `Bearer ${token}` } : {}) } });

function telefoon() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ type: "spki", format: "der" }), sign = (b: Buffer) => crypto.sign("sha256", b, privateKey).toString("base64url");
  return { id: sleutelId(spki), sign,
    koppel: (vraag: string) => ({ vraag, publicKey: spki.toString("base64url"), handtekening: sign(koppelTekst(vraag)), label: "Pixel 9" }),
    goed: (id: string, getal: string) => ({ sleutel: sleutelId(spki), getal, handtekening: sign(goedTekst(id, getal)) }) };
}
async function gekoppeld(token = owner, password = "long-test-password") {
  const t = telefoon(), { vraag } = (await call("POST", "/api/security/telefoon/begin", { password }, token)).json();
  const r = await call("POST", "/api/security/telefoon", t.koppel(vraag), token);
  assert.equal(r.statusCode, 200, r.body);
  return t;
}
const start = async (body = {}, van = ip) => (await call("POST", "/api/login/telefoon", body, null, van)).json() as { id: string; geheim: string; getal: string };
const klaar = (v: { id: string; geheim: string }, van = ip) => call("POST", "/api/login/telefoon/klaar", { id: v.id, geheim: v.geheim }, null, van);
const open = async (token = owner) => (await call("GET", "/api/security/telefoon/vragen", undefined, token)).json().vragen as { id: string; apparaat: string; ip: string; zelfdeNetwerk: boolean }[];

before(async () => { app = await buildApp(); setPassword("long-test-password"); });
beforeEach(() => { db.prepare("DELETE FROM telefoon_sleutels").run(); vergeetVragenVoorTests(); deblokkeer(); ip = `203.0.${113 + ++beurt}.7`; owner = createToken(); });
after(async () => { runtime.enabled = false; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("telefoon koppelen vraagt je wachtwoord en een echte handtekening, en kan met dezelfde vraag maar één keer", async () => {
  const t = telefoon();
  assert.equal((await call("GET", "/api/login/info", undefined, null)).json().telefoon, false);
  assert.equal((await call("POST", "/api/security/telefoon/begin", { password: "fout-wachtwoord" })).statusCode, 400);
  const { vraag } = (await call("POST", "/api/security/telefoon/begin", { password: "long-test-password" })).json();
  const goed = t.koppel(vraag);
  assert.equal((await call("POST", "/api/security/telefoon", goed, null)).statusCode, 401);
  assert.equal((await call("POST", "/api/security/telefoon", { ...goed, handtekening: telefoon().sign(koppelTekst(vraag)) })).statusCode, 400);
  assert.equal((await call("POST", "/api/security/telefoon", goed)).statusCode, 400, "de vraag is al gebruikt");
  await gekoppeld();
  assert.equal((await call("GET", "/api/login/info", undefined, null)).json().telefoon, true);
});

test("goedkeuren met het juiste getal logt de computer in; de telefoon krijgt het getal niet te zien", async () => {
  const t = await gekoppeld(), v = await start();
  assert.equal((await klaar(v)).statusCode, 202);
  const lijst = await open();
  assert.equal(lijst.length, 1); assert.equal(lijst[0].apparaat, "Chrome op Windows"); assert.equal(lijst[0].zelfdeNetwerk, true);
  assert.ok(!("getal" in lijst[0]) && !JSON.stringify(lijst).includes(v.geheim));
  const melding = db.prepare("SELECT * FROM meldingen WHERE soort = 'veilig.goedkeuren' ORDER BY id DESC").get() as any;
  assert.ok(!`${melding.titel} ${melding.tekst}`.includes(v.getal)); assert.equal(melding.gelezen, null);

  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, t.goed(v.id, v.getal))).statusCode, 200);
  assert.equal((await klaar({ ...v, geheim: "x".repeat(43) })).statusCode, 410, "zonder het geheim van die browser geen sessie");
  const r = await klaar(v);
  assert.equal(r.statusCode, 200, r.body); assert.ok(r.headers["set-cookie"]);
  assert.equal((await call("GET", "/api/me", undefined, r.json().token)).statusCode, 200);
  assert.equal((await klaar(v)).json().token, r.json().token, "kwam het antwoord niet aan, dan dezelfde sessie en geen tweede");
  assert.ok(db.prepare("SELECT gelezen FROM meldingen WHERE id = ?").pluck().get(melding.id));
  assert.equal((await open()).length, 0);
  assert.match(String(db.prepare("SELECT detail FROM security_events ORDER BY rowid DESC").pluck().all().join("|")), /Goedgekeurd op Pixel 9/);
});

test("verkeerd getal, een andere sleutel of alleen een sessie: niet inloggen", async () => {
  const t = await gekoppeld(), v = await start();
  const fout = v.getal === "42" ? "43" : "42";
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, { ...t.goed(v.id, v.getal), handtekening: telefoon().sign(goedTekst(v.id, v.getal)) })).statusCode, 403);
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, telefoon().goed(v.id, v.getal))).statusCode, 403);
  // Een handtekening voor een andere vraag of een ander getal telt niet.
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, { ...t.goed("0".repeat(32), v.getal) })).statusCode, 403);
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, { ...t.goed(v.id, fout), getal: v.getal })).statusCode, 403);
  assert.equal((await klaar(v)).statusCode, 202);
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, t.goed(v.id, fout))).statusCode, 400);
  assert.equal((await klaar(v)).statusCode, 403);
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, t.goed(v.id, v.getal))).statusCode, 410, "na een fout getal is de vraag voorbij");
});

test("nee zeggen, annuleren en een verwijderde telefoon", async () => {
  const t = await gekoppeld(), v = await start();
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/nee`)).statusCode, 200);
  assert.equal((await klaar(v)).statusCode, 403);
  const w = await start();
  await call("POST", "/api/login/telefoon/stop", { id: w.id, geheim: "x".repeat(43) }, null); assert.equal((await open()).length, 1, "een ander kan hem niet afbreken");
  await call("POST", "/api/login/telefoon/stop", { id: w.id, geheim: w.geheim }, null); assert.equal((await open()).length, 0);
  const x = await start();
  assert.equal((await call("DELETE", `/api/security/telefoon/${t.id}`)).statusCode, 200);
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${x.id}/goed`, t.goed(x.id, x.getal))).statusCode, 403);
});

test("een vreemde kan je telefoon niet blijven laten afgaan", async () => {
  await gekoppeld();
  for (let i = 0; i < MAX_VREEMD; i++) { const v = await start({}, `198.51.${i}.1`); assert.ok(v.id); await call("POST", "/api/login/telefoon/stop", { id: v.id, geheim: v.geheim }, null); }
  assert.equal((await call("POST", "/api/login/telefoon", {}, null, "198.51.99.1")).statusCode, 429);
  // Waar je al eens goed inlogde, blijft het werken.
  assert.equal((await call("POST", "/api/login", { password: "long-test-password" }, null)).statusCode, 200);
  for (let i = 0; i < MAX_OPEN; i++) assert.ok((await start()).id);
  assert.equal((await call("POST", "/api/login/telefoon", {}, null)).statusCode, 429);
});

test("met meer gebruikers: ieder zijn eigen vragen, en een onbekende naam is niet te herkennen", async () => {
  const anna = await call("POST", "/api/users", { name: "Anna", localpart: "anna", password: "paarse-olifant-fietst-42" }); assert.ok(anna.statusCode < 300, anna.body);
  const id = db.prepare("SELECT MAX(id) FROM users").pluck().get() as number, token = createToken(getUser(id)!);
  const t = await gekoppeld(), a = await gekoppeld(token, "paarse-olifant-fietst-42");
  assert.equal((await call("POST", "/api/login/telefoon", {}, null)).statusCode, 400);
  const v = await start({ user: "anna@family.test" });
  assert.equal((await open()).length, 0); assert.equal((await open(token)).length, 1);
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, t.goed(v.id, v.getal))).statusCode, 410);
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, a.goed(v.id, v.getal), token)).statusCode, 200);
  const r = await klaar(v); assert.equal((await call("GET", "/api/me", undefined, r.json().token)).json().user.id, id);
  const n = await call("POST", "/api/login/telefoon", { user: "niemand@family.test" }, null);
  assert.equal(n.statusCode, 200); assert.deepEqual(Object.keys(n.json()), ["id", "geheim", "getal", "duurt"]);
  assert.equal((await klaar(n.json())).statusCode, 202);
  // Ook de grens is voor een onbekende naam dezelfde.
  for (let i = 1; i < MAX_OPEN; i++) assert.ok((await start({ user: "niemand@family.test" })).id);
  assert.equal((await call("POST", "/api/login/telefoon", { user: "niemand@family.test" }, null)).statusCode, 429);
});

test("overal uitloggen met sleutels: passkeys, telefoons en een net gegeven goedkeuring vervallen, maar nooit bij wie geen wachtwoord heeft", async () => {
  const tel = (tabel: string) => db.prepare(`SELECT COUNT(*) FROM ${tabel}`).pluck().get(), uit = async (body: unknown) => { const r = (await call("POST", "/api/security/sessions/revoke-others", body)).json(); owner = r.token; return r.sleutels; };
  const t = await gekoppeld(), v = await start({ user: "owner@family.test" }); db.prepare("INSERT INTO passkeys (id,user_id,public_key,alg,sign_count,label,created) VALUES ('pk',1,'x',-7,0,'Laptop',1)").run();
  // Een oudere app vraagt er niet om en heeft er ook niet voor gewaarschuwd.
  assert.equal(await uit({}), false); assert.equal(tel("passkeys"), 1); assert.equal(tel("telefoon_sleutels"), 1);
  assert.equal((await call("GET", "/api/security")).json().wachtwoord, true);
  assert.equal((await call("POST", `/api/security/telefoon/vragen/${v.id}/goed`, t.goed(v.id, v.getal))).statusCode, 200);
  assert.equal(await uit({ sleutels: true }), true); assert.equal(tel("passkeys"), 0); assert.equal(tel("telefoon_sleutels"), 0);
  assert.equal((await klaar(v)).statusCode, 410);
  await gekoppeld(); const hash = db.prepare("SELECT value FROM settings WHERE key = 'password_hash'").pluck().get();
  db.prepare("DELETE FROM settings WHERE key = 'password_hash'").run();
  assert.equal(await uit({ sleutels: true }), false); assert.equal(tel("telefoon_sleutels"), 1);
  db.prepare("INSERT INTO settings (key,value) VALUES ('password_hash',?)").run(hash);
});
