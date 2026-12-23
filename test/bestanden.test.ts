import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-bestanden-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "drive.test";
process.env.MAIL_FROM = "owner@drive.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { purgeTrash } = await import("../src/bestanden/store.js");
const { deleteUserData } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, member: string, memberId: number;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.includes("json") ? r.json() : r.body; };
const upload = async (files: Record<string, string | Buffer>, map?: number, token = owner) => {
  const b = "grens123", parts = Object.entries(files).flatMap(([n, c]) => [Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${n}"\r\nContent-Type: text/html\r\n\r\n`), Buffer.from(c as string), Buffer.from("\r\n")]);
  return call("POST", `/api/bestanden/upload${map ? `?map=${map}` : ""}`, Buffer.concat([...parts, Buffer.from(`--${b}--\r\n`)]), token, { "content-type": `multipart/form-data; boundary=${b}` });
};
const names = async (query = "", token = owner) => ok(await call("GET", `/api/bestanden${query}`, undefined, token)).items.map((f: any) => f.naam);
const folder = async (naam: string, map: number | null = null) => ok(await call("POST", "/api/bestanden/map", { naam, map })).id as number;
const blob = (text: string) => { const h = crypto.createHash("sha256").update(text).digest("hex"); return path.join(process.env.DATA_DIR!, "files", h.slice(0, 2), h); };
const empty = async () => { for (const f of ok(await call("GET", "/api/bestanden")).items) ok(await call("DELETE", `/api/bestanden/${f.id}`)); ok(await call("DELETE", "/api/bestanden/prullenbak")); };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  memberId = ok(await call("POST", "/api/users", { name: "Member", localpart: "member", password: "member-password", invite: false })).user.id;
  member = ok(await call("POST", "/api/login", { user: "member", password: "member-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("mappen en bestanden: uploaden, dubbele namen, zoeken, hernoemen en verplaatsen", async () => {
  const work = await folder("Werk"), deep = await folder("2026", work);
  assert.deepEqual(ok(await upload({ "verslag.pdf": "een", "notitie.txt": "twee" }, deep)).map((r: any) => r.naam), ["verslag.pdf", "notitie.txt"]);
  assert.equal(ok(await upload({ "verslag.pdf": "een" }, deep))[0].dubbel, true);
  assert.equal(ok(await upload({ "verslag.pdf": "iets anders" }, deep))[0].naam, "verslag (2).pdf", "nooit stil overschrijven");
  const list = ok(await call("GET", `/api/bestanden?map=${deep}`));
  assert.deepEqual(list.pad.map((p: any) => p.name), ["Werk", "2026"]); assert.equal(list.totaal, 3);
  const hit = ok(await call("GET", "/api/bestanden?q=NOTI")).items; assert.equal(hit.length, 1); assert.equal(hit[0].in, "Werk / 2026");
  assert.deepEqual(await names("?q=%25"), [], "een procentteken is geen jokerteken");
  ok(await call("POST", "/api/bestanden/map", { naam: "Werk" }), 409);
  assert.equal(ok(await call("POST", "/api/bestanden/map", { naam: "Werk", hergebruik: true })).id, work);
  for (const naam of ["", "..", "a/b", "a\\b", "a\u0000b", "é".repeat(121)]) ok(await call("POST", "/api/bestanden/map", { naam }), 400);
  ok(await call("PATCH", `/api/bestanden/${work}`, { map: deep }), 400);
  ok(await call("PATCH", `/api/bestanden/${hit[0].id}`, { naam: "verslag.pdf" }), 409);
  ok(await call("PATCH", `/api/bestanden/${hit[0].id}`, { naam: "Kladblok.txt", map: null }));
  assert.deepEqual(await names(), ["Werk", "Kladblok.txt"]);
  assert.deepEqual(await names("?mappen=1"), ["Werk"]);
  assert.deepEqual(await names("?aantal=1&vanaf=1"), ["Kladblok.txt"]);
  let at: number | null = null; for (let i = 0; i < 40; i++) at = await folder(`diep${i}`, at);
  ok(await call("POST", "/api/bestanden/map", { naam: "te diep", map: at }), 400);
  await empty();
});

test("prullenbak: een map gaat met alles erin weg en komt zo terug; na 30 dagen is de inhoud echt weg", async () => {
  const map = await folder("Map"); ok(await upload({ "a.txt": "AAA", "b.txt": "BBB" }, map));
  const [a] = ok(await call("GET", `/api/bestanden?map=${map}`)).items;
  ok(await call("DELETE", `/api/bestanden/${a.id}`)); ok(await call("DELETE", `/api/bestanden/${map}`));
  assert.deepEqual(await names(), []); assert.deepEqual((await names("?prullenbak=1")).sort(), ["Map", "a.txt"]);
  ok(await call("GET", `/api/bestanden?map=${map}`), 404); ok(await call("GET", `/api/bestanden/${a.id}/inhoud/a.txt`), 404);
  // De map is weg: het losse bestand komt op het bovenste niveau terug. De map zelf krijgt een vrije naam.
  assert.equal(ok(await call("POST", `/api/bestanden/${a.id}/terugzetten`)).map, null);
  await folder("Map"); assert.equal(ok(await call("POST", `/api/bestanden/${map}/terugzetten`)).naam, "Map (2)");
  assert.deepEqual(await names(`?map=${map}`), ["b.txt"]);
  ok(await call("DELETE", `/api/bestanden/${map}`));
  purgeTrash(Date.now() + 29 * 864e5); assert.ok(fs.existsSync(blob("BBB")));
  purgeTrash(Date.now() + 31 * 864e5); assert.ok(!fs.existsSync(blob("BBB"))); assert.ok(fs.existsSync(blob("AAA")));
  assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE deleted_at IS NOT NULL").pluck().get(), 0);
  await empty(); assert.ok(!fs.existsSync(blob("AAA")));
});

test("wat iemand uploadt kan nooit als pagina van je cloud draaien, en deelverzoeken werken", async () => {
  const evil = "<script>parent.gehackt=1</script>";
  const [html, svg, txt, pdf] = ok(await upload({ "x.html": evil, "x.svg": evil, "x.txt": evil, "x.pdf": "%PDF-1.4" }));
  const get = (f: any, headers = {}) => call("GET", `/api/bestanden/${f.id}/inhoud/naam`, undefined, owner, headers);
  for (const f of [html, svg]) { const r = await get(f); assert.equal(r.headers["content-type"], "application/octet-stream"); assert.match(String(r.headers["content-disposition"]), /^attachment/); assert.match(String(r.headers["content-security-policy"]), /default-src 'none'.*sandbox/); }
  const t = await get(txt); assert.match(String(t.headers["content-type"]), /^text\/plain/); assert.match(String(t.headers["content-security-policy"]), /sandbox/); assert.equal(t.headers["x-content-type-options"], "nosniff");
  assert.equal((await get(pdf)).headers["content-type"], "application/pdf");
  const part = await get(txt, { range: "bytes=1-6" }); assert.equal(part.statusCode, 206); assert.equal(part.body, "script");
  assert.match(String((await call("GET", "/")).headers["content-security-policy"]), /script-src 'self'/);
  await empty();
});

test("elke gebruiker ziet alleen zijn eigen bestanden; dezelfde inhoud blijft staan zolang iemand hem heeft", async () => {
  const map = await folder("Privé"); const [f] = ok(await upload({ "geheim.txt": "gedeelde inhoud" }, map));
  for (const [m, u, b] of [["GET", `/api/bestanden?map=${map}`], ["GET", `/api/bestanden/${f.id}`], ["GET", `/api/bestanden/${f.id}/inhoud/x`], ["PATCH", `/api/bestanden/${f.id}`, { naam: "x" }], ["DELETE", `/api/bestanden/${f.id}`], ["POST", "/api/bestanden/map", { naam: "x", map }]] as const) ok(await call(m, u, b, member), 404);
  ok(await upload({ "x.txt": "x" }, map, member), 404);
  assert.deepEqual(await names("?q=geheim", member), []);
  ok(await upload({ "mijn.txt": "gedeelde inhoud" }, undefined, member));
  await empty(); assert.ok(fs.existsSync(blob("gedeelde inhoud")));
  assert.equal(ok(await call("GET", "/api/users")).users.find((u: any) => u.id === memberId).storage.files, 15);
  assert.equal((await app.inject({ url: "/api/bestanden" })).statusCode, 401);
});

test("limiet, oudere servers en verwijderen van een gebruiker", async () => {
  ok(await call("PUT", "/api/admin/resources", { userId: memberId, bytes: 100 }));
  ok(await upload({ "groot.bin": Buffer.alloc(5000) }, undefined, member), 507);
  assert.equal(db.prepare("SELECT COUNT(*) FROM _resource_reservations").pluck().get(), 0);
  assert.deepEqual(fs.readdirSync(path.join(process.env.DATA_DIR!, "tmp")), []);
  const missing = runtime.featureMissing; runtime.featureMissing = (n) => n === "bestanden-v1";
  try { ok(await call("POST", "/api/bestanden/map", { naam: "Nog niet" }), 503); ok(await call("GET", "/api/bestanden")); } finally { runtime.featureMissing = missing; }
  deleteUserData(memberId);
  assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE user_id = ?").pluck().get(memberId), 0); assert.ok(!fs.existsSync(blob("gedeelde inhoud")));
});

test("meenemen: de export bevat je mappen zoals ze zijn", async () => {
  const map = await folder("Thuis"); ok(await upload({ "huur.txt": "contract" }, map));
  assert.equal(ok(await call("GET", "/api/export/preview")).files, 1);
  const zip = (await call("GET", "/api/export/download")).rawPayload.toString("latin1");
  assert.ok(zip.includes("bestanden/Thuis/huur.txt"));
});
