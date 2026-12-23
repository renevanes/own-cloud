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

test("delen met iemand in je cloud: kijken of samen wijzigen, alleen binnen die map, en intrekken werkt meteen", async () => {
  const secret = await folder("Privé"), map = await folder("Samen"), sub = await folder("Onder", map);
  const [f] = ok(await upload({ "plan.txt": "plan" }, sub)), [hidden] = ok(await upload({ "geheim.txt": "nee" }, secret));
  const invite = async (role: string, id = map) => ok(await call("POST", "/api/sharing", { kind: "file", resourceId: id, member: "member", role })).id;
  let share = await invite("read");
  ok(await call("GET", `/api/bestanden?map=${map}`, undefined, member), 404); // nog niet aangenomen
  assert.equal(ok(await call("GET", "/api/bestanden/gedeeld", undefined, member)).uitnodigingen[0].naam, "Samen");
  ok(await call("POST", `/api/sharing/${share}/respond`, { accept: true }, member));
  const seen = ok(await call("GET", `/api/bestanden?map=${sub}`, undefined, member));
  assert.deepEqual(seen.pad.map((p: any) => p.name), ["Samen", "Onder"]); assert.equal(seen.van.schrijven, false);
  assert.equal((await call("GET", `/api/bestanden/${f.id}/inhoud/x`, undefined, member)).body, "plan");
  ok(await upload({ "x.txt": "x" }, sub, member), 403); ok(await call("PATCH", `/api/bestanden/${f.id}`, { naam: "y" }, member), 403); ok(await call("DELETE", `/api/bestanden/${f.id}`, undefined, member), 403);
  for (const id of [hidden.id, secret]) ok(await call("GET", `/api/bestanden/${id}`, undefined, member), 404);

  share = await invite("write"); ok(await call("GET", `/api/bestanden/${f.id}`, undefined, member), 404); // nieuwe rechten opnieuw aannemen
  ok(await call("POST", `/api/sharing/${share}/respond`, { accept: true }, member));
  const [mine] = ok(await upload({ "van mij.txt": "hoi" }, sub, member)); assert.equal((await names(`?map=${sub}`)).length, 2);
  assert.equal(db.prepare("SELECT user_id FROM files WHERE id=?").pluck().get(mine.id), 1, "blijft van de eigenaar van de map");
  const own = ok(await call("POST", "/api/bestanden/map", { naam: "Van member" }, member)).id;
  ok(await call("PATCH", `/api/bestanden/${mine.id}`, { map }, member));
  for (const to of [null, secret, own]) assert.ok([403, 404].includes((await call("PATCH", `/api/bestanden/${mine.id}`, { map: to }, member)).statusCode));
  for (const [m, b] of [["PATCH", { naam: "Gekaapt" }], ["DELETE", undefined]] as const) ok(await call(m, `/api/bestanden/${map}`, b, member), 403);
  ok(await call("GET", `/api/bestanden/${map}/delen`, undefined, member), 404); ok(await call("POST", `/api/bestanden/${map}/links`, {}, member), 404);
  ok(await call("DELETE", `/api/bestanden/${mine.id}`, undefined, member)); assert.ok((await names("?prullenbak=1")).includes("van mij.txt"), "in de prullenbak van de eigenaar");
  ok(await call("GET", `/api/bestanden/${mine.id}`, undefined, member), 404);

  ok(await call("DELETE", `/api/sharing/${share}`)); ok(await call("GET", `/api/bestanden/${f.id}/inhoud/x`, undefined, member), 404);
  share = await invite("read"); await empty(); assert.equal(db.prepare("SELECT COUNT(*) FROM resource_shares WHERE kind='file'").pluck().get(), 0);
  ok(await call("DELETE", `/api/bestanden/${own}`, undefined, member));
});

test("delen met een link: standaard uit, met einddatum en wachtwoord, en nooit iets buiten het gedeelde", async () => {
  const map = await folder("Vakantie"), other = await folder("Privé"), [f] = ok(await upload({ "route.txt": "naar het zuiden", "<img onerror=x>.txt": "1" }, map)), [hidden] = ok(await upload({ "geheim.txt": "nee" }, other));
  ok(await call("POST", `/api/bestanden/${map}/links`, {}), 403);
  ok(await call("POST", "/api/security/file-links", { open: true }), 400); ok(await call("POST", "/api/security/file-links", { open: true, password: "member-password" }, member), 403);
  ok(await call("POST", "/api/security/file-links", { open: true, password: "long-test-password" }));
  const link = async (body: unknown, id = map) => new URL(ok(await call("POST", `/api/bestanden/${id}/links`, body)).url).pathname;
  const visit = (url: string, headers = {}) => app.inject({ url, headers });
  const open = await link({});
  const page = await visit(open); assert.equal(page.statusCode, 200); assert.match(page.body, /route\.txt/); assert.ok(!page.body.includes("<img onerror"));
  assert.match(String(page.headers["content-security-policy"]), /default-src 'none'/); assert.equal(page.headers["cache-control"], "private, no-store"); assert.match(String(page.headers["x-robots-tag"]), /noindex/);
  assert.equal((await visit(`${open}/${f.id}/inhoud/route.txt`)).body, "naar het zuiden");
  for (const bad of [`${open}/${hidden.id}`, `${open}/${hidden.id}/inhoud/x`, `${open}/${other}`, open.slice(0, -1) + (open.endsWith("A") ? "B" : "A"), "/d/x", `${open}/abc`]) assert.equal((await visit(bad)).statusCode, 404, bad);
  const stored = JSON.stringify([db.prepare("SELECT * FROM file_links").all(), db.prepare("SELECT * FROM api_operations").all()]); assert.ok(!stored.includes(open.slice(3)), "de link staat nergens leesbaar");
  const info = ok(await call("GET", `/api/bestanden/${map}/delen`)); assert.equal(info.links[0].geopend, 1); assert.ok(!JSON.stringify(info).includes(open.slice(3)));

  ok(await call("POST", `/api/bestanden/${map}/links`, { wachtwoord: "kort" }), 400); ok(await call("POST", `/api/bestanden/${map}/links`, { dagen: 1000 }), 400);
  const locked = await link({ wachtwoord: "zomer2026", dagen: 1 }), inner = `${locked}/${f.id}/inhoud/x`;
  assert.ok(!(await visit(locked)).body.includes("route.txt")); assert.equal((await visit(inner)).statusCode, 303); assert.match((await visit(`${locked}/${map}`)).body, /Wachtwoord nodig/);
  const enter = (wachtwoord: string) => app.inject({ method: "POST", url: locked, payload: new URLSearchParams({ wachtwoord }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal((await enter("fout")).statusCode, 403);
  const good = await enter("zomer2026"); assert.equal(good.statusCode, 303); const [c] = good.cookies as any[]; assert.equal(c.httpOnly, true); assert.equal(c.path, locked);
  assert.equal((await visit(inner, { cookie: `${c.name}=${c.value}` })).body, "naar het zuiden");
  assert.equal((await visit(inner, { cookie: `${c.name}=9${c.value}` })).statusCode, 303, "zelf verlengen kan niet");
  for (let i = 0; i < 10; i++) await enter("fout"); assert.equal((await enter("zomer2026")).statusCode, 429);

  db.prepare("UPDATE file_links SET expires=? WHERE password_hash IS NOT NULL").run(Date.now() - 1); assert.equal((await visit(locked)).statusCode, 404);
  const single = await link({}, f.id); assert.match((await visit(single)).body, /Downloaden/); assert.equal((await visit(`${single}/${map}`)).statusCode, 404);
  ok(await call("POST", "/api/security/file-links", { open: false })); assert.equal((await visit(open)).statusCode, 404); ok(await call("POST", "/api/security/file-links", { open: true, password: "long-test-password" }));
  const { links } = ok(await call("GET", `/api/bestanden/${map}/delen`)); ok(await call("DELETE", `/api/bestanden/${map}/links/${links[0].id}`)); assert.equal((await visit(open)).statusCode, 404);
  ok(await call("DELETE", `/api/bestanden/${f.id}`)); assert.equal((await visit(single)).statusCode, 404);
  await empty(); assert.equal(db.prepare("SELECT COUNT(*) FROM file_links").pluck().get(), 0);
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
