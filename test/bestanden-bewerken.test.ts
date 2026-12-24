import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-bewerken-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "drive.test"; process.env.MAIL_FROM = "owner@drive.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, member: string, memberId: number;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const stuur = (url: string, naam: string, inhoud: string, token = owner) => call("POST", url, `--grens\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\n\r\n${inhoud}\r\n--grens--\r\n`, token, { "content-type": "multipart/form-data; boundary=grens" });
const open = async (id: number, token = owner) => { const r = await call("GET", `/api/bestanden/${id}/bewerken`, undefined, token); return { code: r.statusCode, tekst: r.body, versie: String(r.headers["x-versie"]), schrijven: r.headers["x-schrijven"] }; };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  memberId = ok(await call("POST", "/api/users", { name: "Member", localpart: "member", password: "member-password", invite: false })).user.id;
  member = ok(await call("POST", "/api/login", { user: "member", password: "member-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("opslaan houdt het nummer en gaat alleen boven op de inhoud die je opende", async () => {
  const [{ id }] = ok(await stuur("/api/bestanden/upload", "lijst.txt", "een")), a = await open(id);
  assert.deepEqual([a.code, a.tekst, a.schrijven], [200, "een", "1"]);
  const r = ok(await stuur(`/api/bestanden/${id}/bewerken?basis=${a.versie}`, "x", "twee")); assert.equal(r.grootte, 4);
  const b = await open(id); assert.equal(b.tekst, "twee"); assert.equal(b.versie, r.versie);
  ok(await stuur(`/api/bestanden/${id}/bewerken?basis=${a.versie}`, "x", "van een ander"), 409); assert.equal((await open(id)).tekst, "twee");
  // Viel de verbinding weg na het opslaan, dan mag precies dezelfde inhoud nog eens.
  ok(await stuur(`/api/bestanden/${id}/bewerken?basis=${a.versie}`, "x", "twee"));
  ok(await call("GET", "/api/bestanden")).items.forEach((f: any) => assert.equal(f.naam, "lijst.txt"));
});

test("alleen wie mag schrijven slaat op, en alleen documenten", async () => {
  const [{ id }] = ok(await stuur("/api/bestanden/upload", "geheim.txt", "een")), { versie } = await open(id), url = `/api/bestanden/${id}/bewerken?basis=${versie}`;
  assert.equal((await open(id, member)).code, 404); ok(await stuur(url, "x", "stiekem", member), 404);
  const deel = (role: string) => db.prepare("INSERT OR REPLACE INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES ('deel1','file',?,1,?,?,'accepted',0)").run(id, memberId, role);
  deel("read"); assert.equal((await open(id, member)).schrijven, "0"); ok(await stuur(url, "x", "stiekem", member), 403);
  deel("write"); assert.equal((await open(id, member)).schrijven, "1"); ok(await stuur(url, "x", "samen", member)); assert.equal((await open(id)).tekst, "samen"); assert.equal(db.prepare("SELECT user_id FROM files WHERE id=?").pluck().get(id), 1);
  const [foto] = ok(await stuur("/api/bestanden/upload", "foto.jpg", "x")); assert.equal((await open(foto.id)).code, 400);
  ok(await call("DELETE", `/api/bestanden/${id}`)); assert.equal((await open(id)).code, 404); ok(await stuur(url, "x", "te laat"), 404);
});
