import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-davmap-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "map.test";
process.env.MAIL_FROM = "owner@map.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, base: string, owner: string, member: string;
const basic = (user: string, pw: string) => `Basic ${Buffer.from(`${user}:${pw}`).toString("base64")}`;
const api = async (method: string, url: string, token: string, body?: unknown) => { const r = await fetch(base + url, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); assert.ok(r.ok, JSON.stringify(j)); return j as any; };
const dav = async (method: string, at: string, o: { auth?: string; body?: string; headers?: Record<string, string> } = {}) => {
  const r = await fetch(`${base}/dav/files/${at}`, { method, headers: { authorization: o.auth ?? ownerPw, ...o.headers }, body: o.body });
  return { status: r.status, text: await r.text(), headers: r.headers };
};
const status = async (code: number, ...a: Parameters<typeof dav>) => { const r = await dav(...a); assert.equal(r.status, code, `${a[0]} ${a[1]}: ${r.text}`); return r; };
const to = (at: string, extra = {}) => ({ headers: { destination: `${base}/dav/files/${at}`, ...extra } });
const names = async (at = "", auth = ownerPw) => [...(await status(207, "PROPFIND", at, { auth, headers: { depth: "1" } })).text.matchAll(/<D:displayname>([^<]*)/g)].map((m) => m[1]).slice(1);
let ownerPw: string, memberPw: string, ownerToken: string, memberToken: string;

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); ownerToken = createToken();
  base = await app.listen({ port: 0, host: "127.0.0.1" });
  await api("POST", "/api/users", ownerToken, { name: "Member", localpart: "member", password: "member-password", invite: false });
  memberToken = (await api("POST", "/api/login", ownerToken, { user: "member", password: "member-password" })).token;
  const make = async (token: string, password: string, scopes: string[]) => { const c = await api("POST", "/api/security/credentials", token, { password, label: "pc", scopes }); return basic(c.username, c.password); };
  ownerPw = await make(ownerToken, "long-test-password", ["bestanden"]); memberPw = await make(memberToken, "member-password", ["bestanden"]);
  owner = await make(ownerToken, "long-test-password", ["caldav", "mail"]); member = basic("member", "member-password");
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("inloggen kan alleen met een app-wachtwoord voor bestanden, en dat kan nergens anders bij", async () => {
  for (const auth of [owner, member, basic("owner", "long-test-password"), `Bearer ${ownerToken}`, ""]) await status(401, "PROPFIND", "", { auth });
  assert.match((await dav("PROPFIND", "", { auth: "" })).headers.get("www-authenticate")!, /^Basic/);
  assert.match((await status(200, "OPTIONS", "")).headers.get("dav")!, /1, 2/);
  assert.equal((await fetch(`${base}/dav/calendars/1/`, { method: "PROPFIND", headers: { authorization: ownerPw } })).status, 403);
  assert.equal((await fetch(`${base}/api/bestanden`, { headers: { authorization: ownerPw } })).status, 401);
});

test("bewaren, bladeren, verplaatsen, kopiëren en weggooien vanaf de computer", async () => {
  await status(201, "MKCOL", "Werk"); await status(405, "MKCOL", "Werk"); await status(409, "PUT", "Niets/x.txt", { body: "x" });
  await status(201, "PUT", "Werk/verslag%20%C3%A9%C3%A9n%25.txt", { body: "eerste versie" });
  const id = db.prepare("SELECT id FROM files WHERE name='verslag één%.txt'").pluck().get();
  const first = await status(200, "GET", "Werk/verslag%20%C3%A9%C3%A9n%25.txt"); assert.equal(first.text, "eerste versie");
  await status(412, "PUT", "Werk/verslag%20%C3%A9%C3%A9n%25.txt", { body: "x", headers: { "if-match": '"oud"' } });
  await status(204, "PUT", "Werk/verslag%20%C3%A9%C3%A9n%25.txt", { body: "tweede", headers: { "if-match": first.headers.get("etag")! } });
  // Zo bewaart Office: een nieuw bestand over het oude schuiven. Het nummer, en dus delen en links, blijft.
  await status(201, "PUT", "Werk/~tmp1", { body: "derde" }); await status(204, "MOVE", "Werk/~tmp1", to("Werk/verslag%20%C3%A9%C3%A9n%25.txt"));
  assert.equal((await dav("GET", "Werk/verslag%20%C3%A9%C3%A9n%25.txt")).text, "derde"); assert.deepEqual(await names("Werk/"), ["verslag één%.txt"]);
  assert.equal(db.prepare("SELECT id FROM files WHERE name='verslag één%.txt' AND deleted_at IS NULL").pluck().get(), id);
  assert.equal(fs.readdirSync(path.join(process.env.DATA_DIR!, "files")).flatMap((d) => fs.readdirSync(path.join(process.env.DATA_DIR!, "files", d))).length, 3, "de twee vorige versies blijven bewaard");
  assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions WHERE file_id=?").pluck().get(id), 2);

  await status(201, "COPY", "Werk", to("Kopie")); assert.deepEqual(await names("Kopie/"), ["verslag één%.txt"]); await status(412, "COPY", "Werk", to("Kopie", { overwrite: "F" }));
  await status(409, "MOVE", "Werk", to("Werk/Binnen")); await status(502, "MOVE", "Werk", { headers: { destination: "http://elders.test/dav/files/x" } });
  await status(201, "MOVE", "Kopie", to("Archief")); assert.deepEqual(await names(), ["Archief", "Werk"]);
  await status(204, "DELETE", "Archief"); await status(404, "GET", "Archief/verslag%20%C3%A9%C3%A9n%25.txt");
  assert.deepEqual((await api("GET", "/api/bestanden?prullenbak=1", ownerToken)).items.map((f: any) => f.naam).sort(), ["Archief", "~tmp1"]);
  await status(403, "PROPFIND", "", { headers: { depth: "infinity" } }); await status(400, "PROPFIND", "", { body: '<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>' });
  await status(201, "PUT", "pagina.html", { body: "<script>1</script>" }); assert.match((await dav("GET", "pagina.html")).headers.get("content-disposition")!, /^attachment/);
  assert.equal((await fetch(`${base}/dav/files/Werk/..%2f..%2fetc`, { headers: { authorization: ownerPw } })).status, 400);
});

test("een geopend bestand zit op slot; hulpbestanden van Mac en Windows komen niet in je cloud", async () => {
  const lock = '<?xml version="1.0"?><D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype><D:owner>Word</D:owner></D:lockinfo>';
  const r = await status(201, "LOCK", "Werk/brief.docx", { body: lock }), token = r.headers.get("lock-token")!;
  await status(423, "PUT", "Werk/brief.docx", { body: "ander" }); await status(423, "DELETE", "Werk"); await status(423, "LOCK", "Werk/brief.docx", { body: lock });
  await status(204, "PUT", "Werk/brief.docx", { body: "met slot", headers: { if: `(${token})` } });
  await status(200, "LOCK", "Werk/brief.docx", { headers: { if: `(${token})`, timeout: "Second-600" } });
  await status(204, "UNLOCK", "Werk/brief.docx", { headers: { "lock-token": token } }); await status(204, "PUT", "Werk/brief.docx", { body: "zonder slot" });
  await status(201, "PUT", "Werk/._brief.docx", { body: "mac" }); await status(201, "PUT", ".DS_Store", { body: "mac" }); assert.equal((await dav("GET", "Werk/._brief.docx")).text, "mac");
  assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE name LIKE '.%'").pluck().get(), 0);
});

test("gedeelde mappen staan er ook bij, met dezelfde rechten als in de app", async () => {
  await status(201, "MKCOL", "Samen"); await status(201, "PUT", "Samen/a.txt", { body: "van eigenaar" });
  const id = db.prepare("SELECT id FROM files WHERE name='Samen'").pluck().get() as number;
  const share = async (role: string) => { const s = await api("POST", "/api/sharing", ownerToken, { kind: "file", resourceId: id, member: "member", role }); await api("POST", `/api/sharing/${s.id}/respond`, memberToken, { accept: true }); return s.id; };
  assert.deepEqual(await names("", memberPw), []); const as = { auth: memberPw }, dir = "Gedeeld%20met%20mij/Samen";
  await share("read"); assert.deepEqual(await names("", memberPw), ["Gedeeld met mij"]); assert.deepEqual(await names(`${dir}/`, memberPw), ["a.txt"]);
  await status(403, "PUT", `${dir}/a.txt`, { ...as, body: "x" }); await status(403, "DELETE", `${dir}/a.txt`, as); await status(403, "MKCOL", `${dir}/x`, as);
  await status(404, "GET", "Werk/brief.docx", as);
  const s = await share("write"); await status(201, "PUT", `${dir}/b.txt`, { ...as, body: "van member" }); assert.equal((await dav("GET", "Samen/b.txt")).text, "van member");
  await status(403, "DELETE", dir, as); await status(403, "MOVE", dir, { ...as, ...to("Gekaapt") }); await status(403, "DELETE", "Gedeeld%20met%20mij", as);
  await status(201, "MOVE", `${dir}/b.txt`, { ...as, ...to("mijn.txt") }); assert.equal((await dav("GET", "mijn.txt", as)).text, "van member"); await status(404, "GET", "Samen/b.txt");
  await api("DELETE", `/api/sharing/${s}`, ownerToken); await status(404, "GET", `${dir}/a.txt`, as);
});
