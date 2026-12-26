/** Bestanden ontvangen met een link: wat een bezoeker wel en niet kan, de grenzen, en opruimen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ontvangen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { purgeLinks } = await import("../src/bestanden/delen.js");
const { setLinks } = await import("../src/bestanden/linksaan.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", map = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
/** Zoals een browser het formulier stuurt, zonder ingelogd te zijn. */
const stuur = (url: string, bestanden: [string, string][], van = "", json = true) => {
  const b = "grens123", deel = (kop: string, inhoud: string) => `--${b}\r\nContent-Disposition: form-data; ${kop}\r\n\r\n${inhoud}\r\n`;
  return app.inject({ method: "POST", url, payload: deel('name="van"', van) + bestanden.map(([n, i]) => deel(`name="bestand"; filename="${n}"\r\nContent-Type: application/octet-stream`, i)).join("") + `--${b}--\r\n`, headers: { "content-type": `multipart/form-data; boundary=${b}`, ...(json ? { accept: "application/json" } : { accept: "text/html" }) } });
};
const link = async (body: object = {}, in_ = map) => { const r = ok(await call("POST", `/api/bestanden/${in_}/ontvangen`, body)); return { id: r.id as string, pad: new URL(r.url).pathname }; };
const namen = async (in_ = map) => ok(await call("GET", `/api/bestanden?map=${in_}`)).items.map((i: any) => i.naam);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-wachtwoord-1", invite: false }));
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-wachtwoord-1" })).token;
  map = ok(await call("POST", "/api/bestanden/map", { naam: "Boekhouding" })).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("pas als links aanstaan, alleen voor je eigen map, en de link zelf wordt nergens bewaard", async () => {
  assert.equal((await call("POST", `/api/bestanden/${map}/ontvangen`, {})).statusCode, 403); setLinks(true);
  assert.equal((await call("POST", `/api/bestanden/${map}/ontvangen`, {}, sanne)).statusCode, 404);
  assert.equal((await app.inject({ method: "POST", url: `/api/bestanden/${map}/ontvangen`, payload: {} })).statusCode, 401);
  assert.equal((await call("POST", `/api/bestanden/${map}/ontvangen`, { gb: 500 })).statusCode, 400);
  const l = await link(), sleutel = l.pad.split("/").at(-1)!; assert.match(l.pad, /^\/d\/ontvang\/[\w-]{43}$/);
  for (const t of ["ontvang_links", "api_operations"]) assert.equal(JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()).includes(sleutel), false, t);
  assert.equal(ok(await call("GET", "/api/bestanden")).items[0].gedeeld, true);
  ok(await call("DELETE", `/api/bestanden/${map}/ontvangen/${l.id}`)); assert.equal((await app.inject(l.pad)).statusCode, 404); assert.equal((await stuur(l.pad, [["a.txt", "a"]])).statusCode, 404);
});

test("een bezoeker zet er iets in, ziet niets en overschrijft niets", async () => {
  const l = await link(), bestaand = await stuur(l.pad, [["bon.txt", "eerste"]]); assert.deepEqual(ok(bestaand), { ok: true, aantal: 1 });
  const pagina = await app.inject(l.pad); assert.equal(pagina.statusCode, 200); assert.match(pagina.body, /Boekhouding/); assert.doesNotMatch(pagina.body, /bon\.txt/);
  assert.match(String(pagina.headers["content-security-policy"]), /default-src 'none'.*script-src 'self'/); assert.match(String(pagina.headers["cache-control"]), /no-store/);
  // Dezelfde naam met iets anders erin komt ernaast; hetzelfde bestand nog eens verklapt niet dat het er al is.
  ok(await stuur(l.pad, [["bon.txt", "tweede"]])); assert.deepEqual(ok(await stuur(l.pad, [["bon.txt", "eerste"]])), { ok: true, aantal: 1 });
  assert.deepEqual(await namen(), ["bon (2).txt", "bon.txt"]);
  // Met een naam erbij komt het in een eigen map, ook als die er al is; paden doen niets.
  ok(await stuur(l.pad, [["../../x.txt", "x"], ["y.html", "<script>"]], "Piet / ../<b>")); ok(await stuur(l.pad, [["z.txt", "z"]], "Piet / ../<b>"));
  const piet = ok(await call("GET", `/api/bestanden?map=${map}`)).items.find((i: any) => i.isMap); assert.equal(piet.naam, "Piet .. <b>"); assert.deepEqual(await namen(piet.id), ["x.txt", "y.html", "z.txt"]);
  ok(await stuur(l.pad, [["w.txt", "w"]], "bon.txt")); assert.ok((await namen()).includes("w.txt"), "een bestand met die naam: dan in de map zelf");
  const html = await stuur(l.pad, [["v.txt", "v"]], "", false); assert.match(html.body, /<h1>Gelukt<\/h1>/);
  assert.equal((await stuur(l.pad, [])).statusCode, 400);
  // Lezen kan nergens via deze link.
  const id = ok(await call("GET", `/api/bestanden?map=${map}`)).items.find((i: any) => i.naam === "bon.txt").id, sleutel = l.pad.split("/").at(-1);
  for (const u of [`${l.pad}/${id}`, `/d/${sleutel}`, `/d/${sleutel}/${id}`, `/d/${sleutel}/${id}/inhoud/bon.txt`, `/d/album/${sleutel}`]) assert.equal((await app.inject(u)).statusCode, 404, u);
  const [rij] = ok(await call("GET", `/api/bestanden/${map}/ontvangen`)).links; assert.equal(rij.aantal, 8);
  const m = db.prepare("SELECT titel, tekst FROM meldingen WHERE soort='delen.ontvangen' AND user_id=1").all() as { tekst: string }[]; assert.equal(m.length, 3, "één per afzender per uur"); assert.ok(m.some((x) => x.tekst.includes("Piet")));
  ok(await call("DELETE", `/api/bestanden/${map}/ontvangen/${l.id}`));
});

test("grenzen: ruimte van de link, aantal, volle cloud, verlopen, weggegooid, uitgezet en een blokkade", async () => {
  const l = await link({ gb: 1 }), voor = (await namen()).length;
  db.prepare("UPDATE ontvang_links SET max_bytes=10 WHERE id=?").run(l.id);
  const vol = await stuur(l.pad, [["groot.bin", "x".repeat(2000)]]); assert.equal(vol.statusCode, 413); assert.match(vol.json().error, /past er niets meer bij/);
  const [a, b] = await Promise.all([stuur(l.pad, [["een.bin", "123456"]]), stuur(l.pad, [["twee.bin", "654321"]])]); assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 413], "samen te veel: er past er maar één");
  assert.equal((await namen()).length, voor + 1); assert.equal(db.prepare("SELECT bytes FROM ontvang_links WHERE id=?").pluck().get(l.id), 6);
  db.prepare("UPDATE ontvang_links SET max_bytes=1000000, aantal=1000 WHERE id=?").run(l.id); assert.equal((await stuur(l.pad, [["c.txt", "c"]])).statusCode, 413); assert.match((await app.inject(l.pad)).body, /past er niets meer bij/);
  db.prepare("UPDATE ontvang_links SET aantal=0 WHERE id=?").run(l.id);

  db.prepare("INSERT INTO settings (key, value) VALUES ('storage_limit:1', '1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  const cloudVol = await stuur(l.pad, [["c.txt", "c"]]); assert.equal(cloudVol.statusCode, 413); assert.match(cloudVol.json().error, /niet genoeg ruimte/); assert.doesNotMatch(cloudVol.body, /account/);
  db.prepare("DELETE FROM settings WHERE key='storage_limit:1'").run();

  const echt = runtime.featureMissing;
  try { (runtime as any).featureMissing = (f: string) => f === "ontvangen-v1"; assert.equal((await stuur(l.pad, [["c.txt", "c"]])).statusCode, 503); assert.equal((await call("POST", `/api/bestanden/${map}/ontvangen`, {})).statusCode, 503); } finally { (runtime as any).featureMissing = echt; }
  setLinks(false); assert.equal((await stuur(l.pad, [["c.txt", "c"]])).statusCode, 404); setLinks(true);
  ok(await call("DELETE", `/api/bestanden/${map}`)); assert.equal((await stuur(l.pad, [["c.txt", "c"]])).statusCode, 404); ok(await call("POST", `/api/bestanden/${map}/terugzetten`, {}));
  assert.equal((await app.inject(l.pad)).statusCode, 200);
  db.prepare("UPDATE ontvang_links SET expires=? WHERE id=?").run(Date.now() - 1, l.id); assert.equal((await app.inject(l.pad)).statusCode, 404); purgeLinks(); assert.equal(db.prepare("SELECT COUNT(*) FROM ontvang_links").pluck().get(), 0);

  const weg = ok(await call("POST", "/api/bestanden/map", { naam: "Weg" })).id; await link({}, weg); ok(await call("DELETE", `/api/bestanden/${weg}`)); ok(await call("DELETE", `/api/bestanden/${weg}`)); assert.equal(db.prepare("SELECT COUNT(*) FROM ontvang_links").pluck().get(), 0, "map definitief weg: de link ook");
  assert.deepEqual(fs.readdirSync(path.join(tmp, "tmp")).filter((d) => d.startsWith("bestand-")), [], "geen halve bestanden achtergebleven");
});
