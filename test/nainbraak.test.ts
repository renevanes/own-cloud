/** Je cloud begon na een inbraak opnieuw: iedereen eruit voordat er iemand in kan, en een lijst met wat de eigenaar buiten de cloud nog vervangt (src/nainbraak). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-nainbraak-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "inbraak.test"; process.env.MAIL_FROM = "owner@inbraak.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { generateDkim, dkimPublic } = await import("../src/health.js");
const { sluitAf } = await import("../src/nainbraak/start.js"), { getUser } = await import("../src/users.js");
const PW = "long-test-password";
let app: Awaited<ReturnType<typeof buildApp>>, owner: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const login = (user: string, password: string) => call("POST", "/api/login", { user, password }, "");
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await login(name.toLowerCase(), `${name}-password`)).token as string] as const; };
const punten = async () => ok(await call("GET", "/api/inbraak")).punten as { id: string; titel: string; gedaan: boolean; uitleg: string; vanzelf: boolean }[];
const taak = async () => (ok(await call("GET", "/api/doen")).items as { id: string; uitleg: string }[]).find((d) => d.id === "veilig:inbraak");

before(async () => { app = await buildApp(); setPassword(PW); owner = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("zonder inbraak staat er niets, en een ander komt er niet bij", async () => {
  assert.deepEqual(ok(await call("GET", "/api/inbraak")), { at: null, punten: [] }); assert.equal(await taak(), undefined);
  const [, bram] = await add("Bram"); ok(await call("GET", "/api/inbraak", undefined, bram), 403); ok(await call("PUT", "/api/inbraak", { id: "datalek", gedaan: true }), 404);
});

test("niemand komt nog binnen met iets van vroeger, behalve met een passkey", async () => {
  const [sanneId, sanne] = await add("Sanne"), [timId, tim] = await add("Tim"), nu = Date.now(); generateDkim(); const dkim = dkimPublic();
  db.prepare("INSERT INTO telefoon_sleutels (id, user_id, public_key, label, created) VALUES ('t', ?, 'p', 'Telefoon', ?)").run(timId, nu);
  for (const id of [1, sanneId]) db.prepare("INSERT INTO user_mfa (user_id, secret, recovery, updated) VALUES (?, 'geheim', '[]', ?)").run(id, nu);
  db.prepare("INSERT INTO koppelsleutels (id, user_id, naam, hash, rechten, generation, gemaakt) VALUES ('k', 1, 'Script', 'h', '[]', 0, ?)").run(nu);
  setSetting("thuiskopie", JSON.stringify({ sinds: 5, heel: nu, backup: nu, bestanden: 9, totaal: 9 })); setSetting("gmail_password", "abcdefgh"); setSetting("admin_config", JSON.stringify({ v: 1, dns: [{ type: "desec" }] })); const eigenaar = getSetting("password_hash");
  const s = db.transaction(() => sluitAf(db, nu))(); assert.equal(s.tweestap.length, 2);

  for (const t of [owner, sanne, tim]) ok(await call("GET", "/api/settings", undefined, t), 401);
  ok(await login("sanne", "Sanne-password"), 401); ok(await login("tim", "Tim-password"), 401); assert.equal(getSetting("password_hash"), eigenaar, "het wachtwoord van de eigenaar koos hij in Beheer"); owner = ok(await login("owner", PW)).token;
  const status = (id: number) => db.prepare("SELECT status FROM users WHERE id = ?").pluck().get(id); assert.equal(status(sanneId), "invited"); assert.equal(status(timId), "active", "de telefoon van Tim mag hem nog binnenlaten");
  assert.equal(db.prepare("SELECT COUNT(*) FROM koppelsleutels").pluck().get(), 0); assert.equal(dkimPublic(), null); generateDkim(); assert.notEqual(dkimPublic(), dkim);

  // De lijst: alleen wat er is, en wat de cloud zelf ziet gaat vanzelf op klaar.
  const l = await punten(); assert.deepEqual(l.map((p) => p.id), ["mensen", "tweestap", "aanbieder", "nas", "domein", "postvakken", "datalek"]); assert.ok(l.every((p) => !p.gedaan)); assert.match(l[0].titel, /^2 mensen/); assert.match((await taak())!.uitleg, /7 dingen/);
  assert.deepEqual(JSON.parse(getSetting("thuiskopie")!), { sinds: 5 }, "wat er op de NAS stond telt niet voor de nieuwe map");
  ok(await call("PUT", "/api/inbraak", { id: "mensen", gedaan: true }), 404); ok(await call("DELETE", "/api/inbraak"), 409);
  for (const id of s.mensen) { const code = new URL(ok(await call("POST", `/api/users/${id}/reset`, {})).inviteUrl).searchParams.get("uitnodiging"); assert.ok(code); db.prepare("UPDATE users SET status = 'active', password_hash = 'x' WHERE id = ?").run(id); }
  db.prepare("INSERT INTO user_mfa (user_id, secret, recovery, updated) VALUES (1, 'nieuw', '[]', ?)").run(nu);
  db.prepare("INSERT INTO app_credentials VALUES ('nas', 1, 'x', 'Kopie thuis', '[\"thuiskopie\"]', 1, ?, ?)").run(nu + 1e9, getUser(1)!.sessionGen);
  assert.deepEqual((await punten()).filter((p) => p.gedaan).map((p) => p.id), ["mensen", "tweestap", "nas"]);
  for (const id of ["aanbieder", "domein", "postvakken", "datalek"]) ok(await call("PUT", "/api/inbraak", { id, gedaan: true })); assert.match((await taak())!.uitleg, /Alles na de inbraak/);
  ok(await call("PUT", "/api/inbraak", { id: "domein", gedaan: false })); assert.match((await taak())!.uitleg, /nog één ding/); ok(await call("DELETE", "/api/inbraak"), 409); ok(await call("PUT", "/api/inbraak", { id: "domein", gedaan: true }));
  assert.deepEqual(ok(await call("DELETE", "/api/inbraak")), { at: null, punten: [] }); assert.equal(await taak(), undefined);
});

test("houdt iemand zijn DNS zelf bij, dan staat de handtekening van de mail erbij; en een back-up van een oudere versie mist soms een tabel", async () => {
  setSetting("admin_config", JSON.stringify({ v: 2, dns: [] })); db.exec("ALTER TABLE telefoon_sleutels RENAME TO even_weg");
  try { db.transaction(() => sluitAf(db, Date.now()))(); } finally { db.exec("ALTER TABLE even_weg RENAME TO telefoon_sleutels"); }
  owner = ok(await login("owner", PW)).token; const l = await punten(); assert.ok(l.some((p) => p.id === "handtekening")); assert.ok(!l.some((p) => p.id === "domein"));
  ok(await call("DELETE", "/api/inbraak"), 409);
});
