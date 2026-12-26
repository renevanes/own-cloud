/** Foto's op de kaart en herinneringen: plaatsen, zoeken op plaats, het rekenwerk van de kaart, en verbergen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-kaart-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "kaart.test"; process.env.MAIL_FROM = "owner@kaart.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { plekVan, fotosBij } = await import("../src/photos/plaatsen.js");
const { meldRonde } = await import("../src/meldingen/rondes.js");
const K = await import("../web/features/kaartrekenen.js" as string);
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, member: string;
const call = (method: string, url: string, payload?: unknown, token = owner, headers = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
let n = 0;
const foto = (at: string, extra: { lat?: number; lon?: number; naam?: string; user?: number; ster?: number } = {}) => Number(db.prepare("INSERT INTO photos (sha256, filename, taken_at, path, added, user_id, lat, lon, thumb_path, is_favorite) VALUES (?,?,?,?,0,?,?,?,'x',?)")
  .run(`s${++n}`, extra.naam ?? `f${n}.jpg`, Date.parse(at), `p${n}`, extra.user ?? 1, extra.lat ?? null, extra.lon ?? null, extra.ster ?? 0).lastInsertRowid);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  ok(await call("POST", "/api/users", { name: "Member", localpart: "member", password: "member-password", invite: false }));
  member = ok(await call("POST", "/api/login", { user: "member", password: "member-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een punt krijgt de naam van de plaats, in de taal van de kijker", () => {
  assert.equal(plekVan(41.9022, 12.4539, "nl"), "Rome, Italië"); assert.equal(plekVan(52.0799, 4.3113, "nl"), "Den Haag, Nederland");
  assert.equal(plekVan(52.0799, 4.3113, "en"), "The Hague, Netherlands"); assert.equal(plekVan(50.94, 6.96, "nl", true), "Keulen");
  for (const [lat, lon] of [[0, 0], [0, -140], [null, null]] as [number, number][]) assert.equal(plekVan(lat, lon, "nl"), null);
});

test("zoeken op plaats en land vindt alleen eigen foto's, ook via het gewone zoeken", async () => {
  const rome = foto("2020-05-01T10:00:00Z", { lat: 41.9022, lon: 12.4539 }), haag = foto("2020-06-01T10:00:00Z", { lat: 52.0799, lon: 4.3113 }); foto("2020-07-01T10:00:00Z"); foto("2020-05-01T10:00:00Z", { lat: 41.9022, lon: 12.4539, user: 2 });
  assert.deepEqual(fotosBij(1, "Rome"), [rome]); assert.deepEqual(fotosBij(1, "italie"), [rome]); assert.deepEqual(fotosBij(1, "Italy"), [rome]);
  assert.deepEqual(fotosBij(1, "den haag"), [haag]); assert.deepEqual(fotosBij(1, "ro"), []); assert.deepEqual(fotosBij(1, "ome"), []);
  assert.deepEqual(ok(await call("GET", "/api/photos?q=Den%20Haag")).map((f: any) => f.id), [haag]);
  assert.deepEqual(ok(await call("GET", "/api/zoeken?q=rome&soort=fotos")).groepen[0].items.map((f: any) => f.id), [rome]);
  assert.equal(ok(await call("GET", `/api/photos/${rome}/annotations`)).plek, "Rome, Italië"); assert.equal((await call("GET", `/api/photos/${rome}/annotations`, undefined, member)).statusCode, 404);
});

test("de kaart: eigen foto's met een plaats, foto's in een gebied, en namen in beeld", async () => {
  foto("2020-08-01T10:00:00Z", { lat: 0, lon: 0 });
  const alle = ok(await call("GET", "/api/photos/map")); assert.equal(alle.length, 2); assert.deepEqual(Object.keys(alle[0]).sort(), ["id", "lat", "lon", "taken_at"]);
  assert.equal(ok(await call("GET", "/api/photos?gebied=12,41,13,42")).length, 1); assert.equal(ok(await call("GET", "/api/photos?gebied=-5,41,-4,42")).length, 0);
  for (const g of ["1,2,3", "a,b,c,d", "1,2,3,4;"]) assert.equal((await call("GET", `/api/photos?gebied=${g}`)).statusCode, 400, g);
  const namen = ok(await call("GET", "/api/kaart/plaatsen?gebied=3,50.5,7.5,53.7", undefined, owner, { "accept-language": "nl" })).map((p: any) => p.naam);
  assert.ok(namen.includes("Den Haag") && namen.includes("Amsterdam") && namen.length === 80);
  assert.equal((await app.inject({ url: "/api/kaart/plaatsen?gebied=3,50,7,53" })).statusCode, 401);
  for (const naam of ["wereld", "detail"]) { const k = JSON.parse(fs.readFileSync(`web/kaart/${naam}.json`, "utf8")); assert.ok(k.land.length > 100 && k.grens.length > 100); }
});

test("rekenen: heen en terug, knippen, en foto's bij elkaar nemen", () => {
  for (const lat of [-60, 0, 52.1]) assert.ok(Math.abs(K.naarLat(K.naarY(lat)) - lat) < 1e-9); assert.equal(K.naarLon(K.naarX(4.3)).toFixed(6), "4.300000");
  const vierkant = { p: [0, 0, 1, 0, 1, 1, 0, 1], x0: 0, y0: 0, x1: 1, y1: 1 }, b = { x0: 0.4, y0: 0.4, x1: 0.6, y1: 0.6 }, p = K.knipVlak(vierkant, b);
  assert.equal(p.length, 8); for (const v of p) assert.ok(v >= 0.4 - 1e-9 && v <= 0.6 + 1e-9);
  assert.equal(K.knipVlak({ ...vierkant, p: [0, 0, 0.1, 0, 0.1, 0.1] }, b).length, 0);
  const f = (id: number, lon: number, lat: number) => ({ id, taken_at: id, x: K.naarX(lon), y: K.naarY(lat) }), fotos = [f(1, 4.3, 52.08), f(2, 4.31, 52.081), f(3, 12.45, 41.9)];
  assert.deepEqual(K.groepeer(fotos, 5).map((g: any) => g.fotos.map((x: any) => x.id)), [[2, 1], [3]]);
  assert.equal(K.groepeer(fotos, 0).length, 1); assert.equal(K.groepeer(fotos, 14).length, 3);
  assert.equal(K.groepeer(fotos, 5).reduce((s: number, g: any) => s + g.fotos.length, 0), 3);
});

test("herinneringen: deze dag, anders de dagen eromheen; en wat je verbergt komt nergens meer langs", async () => {
  db.prepare("DELETE FROM photos").run();
  const a = foto("2023-12-26T10:00:00Z", { lat: 41.9022, lon: 12.4539 }), b = foto("2023-12-26T12:00:00Z", { ster: 1 }), c = foto("2019-12-26T12:00:00Z");
  foto("2019-12-26T12:00:00Z", { naam: "Screenshot_2019.png" }); foto("2026-12-26T06:00:00Z"); foto("2023-12-26T10:00:00Z", { user: 2 }); const d = foto("2022-12-28T12:00:00Z");
  const haal = async (dag = "2026-12-26", token = owner) => ok(await call("GET", `/api/photos/herinneringen?dag=${dag}`, undefined, token, { "accept-language": "nl" })), kies = (body: object) => call("PUT", "/api/photos/herinneringen", body).then((r) => ok(r));
  let r = await haal(); assert.equal(r.rond, false);
  assert.deepEqual(r.items, [{ jaar: 2023, geleden: 3, aantal: 2, dag: "2023-12-26", beeld: b, bewerkt: null, plek: "Rome" }, { jaar: 2019, geleden: 7, aantal: 1, dag: "2019-12-26", beeld: c, bewerkt: null, plek: null }]);
  const fotos = async (q: string) => ok(await call("GET", `/api/photos/herinneringen/fotos?dag=${q}`)).map((f: any) => f.id);
  assert.deepEqual(await fotos("2026-12-26&jaar=2023"), [a, b]); assert.deepEqual(await fotos("2026-12-26"), [a, b, c]);
  r = await haal("2026-12-30"); assert.equal(r.rond, true); assert.deepEqual(r.items.map((x: any) => x.jaar), [2022]); assert.deepEqual(await fotos("2026-12-30"), [d]);
  assert.deepEqual((await haal("2026-07-01")).items, []);

  // Een dag en een persoon verbergen, ook in de melding.
  const wie = Number(db.prepare("INSERT INTO face_people (user_id, name, created) VALUES (1, 'Ex', 0)").run().lastInsertRowid);
  db.prepare("INSERT INTO faces (photo_id, user_id, x, y, w, h, score, embedding, cluster, person_id, created) VALUES (?,1,0,0,1,1,1,'',1,?,0)").run(b, wie);
  await kies({ personen: [wie] }); assert.deepEqual(await fotos("2026-12-26"), [a, c]);
  await kies({ dagen: ["2019-12-26"] }); assert.deepEqual(await fotos("2026-12-26"), [a]); assert.deepEqual((await haal()).keuzes, { uit: false, dagen: ["2019-12-26"], personen: [wie] });
  assert.equal((await haal("2026-12-26", member)).items[0].aantal, 1, "een ander heeft eigen keuzes");
  ok(await call("PUT", "/api/meldingen/instellingen", { soort: { id: "fotos.toen", telefoon: true, tijd: "07:30" } })); meldRonde(Date.parse("2026-12-26T06:30:30Z"));
  assert.equal(db.prepare("SELECT tekst FROM meldingen WHERE soort = 'fotos.toen' AND user_id = 1").pluck().get(), "1 foto van 3 jaar geleden");
  assert.deepEqual(ok(await call("GET", "/api/meldingen/toen?dag=2026-12-26")).map((f: any) => f.id), [a]);
  await kies({ uit: true }); assert.deepEqual((await haal()).items, []);
  for (const fout of [{ dagen: ["gisteren"] }, { personen: ["x"] }, { iets: 1 }]) assert.equal((await call("PUT", "/api/photos/herinneringen", fout)).statusCode, 400);
});
