/** Voorstellen en eigen regels voor het archief (src/opslag/archief/regels.ts): wat er aan de beurt is, wat nooit mee gaat, en wat er na een ja gebeurt. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-archiefregels-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "archief.test"; process.env.MAIL_FROM = "owner@archief.test";
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js");
const { createFolder, trash } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js"), { setClusterService } = await import("../src/cluster/routes.js");
const { groepen, regelRonde, ligtKlaar, voorstel } = await import("../src/opslag/archief/regels.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, teller = 0;
const DAG = 864e5, MB = 1024 ** 2, NU = Date.now(), A = "/api/bestanden/archief";
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
/** Een bestand dat `dagen` geleden kwam. `open`: zo lang geleden voor het laatst geopend. */
const zet = (map: number | null, naam: string, dagen: number, o: { groot?: number; open?: number; wie?: number } = {}) => {
  const rel = `files/aa/${String(++teller).padStart(64, "0")}`, op = NU - dagen * DAG;
  if (o.open !== undefined) db.prepare("INSERT INTO bestand_gebruik (rel, laatst, dagen) VALUES (?,?,1)").run(rel, NU - o.open * DAG);
  return Number(db.prepare("INSERT INTO files (user_id, parent_id, name, is_folder, path, size, sha256, created, updated) VALUES (?,?,?,0,?,?,?,?,?)").run(o.wie ?? 1, map, naam, rel, o.groot ?? 2 * MB, rel.slice(9), op, op).lastInsertRowid);
};
const map = (naam: string, ouder: number | null = null) => createFolder(1, ouder, naam).id, keuze = (id: number) => db.prepare("SELECT wijze FROM opslag_vast WHERE file_id = ?").pluck().get(id);
const kort = async (hoe: "voorstel" | "vanzelf" = "voorstel", houd: number[] = [], nu = NU) => (await groepen(1, hoe, houd, nu)).map((g) => `${g.heel ? "heel" : "los"} ${g.naam ?? "-"} ${g.aantal}${g.wijze === "diep" ? " diep" : ""}`).sort();
const regel = (b: Record<string, unknown>) => call("PUT", `${A}/regels`, { soort: "alles", dagen: 365, wijze: "archief", hoe: "voorstel", ...b });

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  const store = (purpose: string, region: string) => ({ name: `scaleway-${region}-${purpose}`, type: "s3", purpose, region });
  const stores = [store("replica", "nl-ams"), store("backup", "fr-par")];
  setClusterService({ db, cfg: { stores }, stores: stores.map((s) => ({ name: s.name, config: s })), getSetting: (k: string) => db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(k), policy: () => ({}), elders: { lijst: new Map() }, gewonePrijs: () => 0.015, verdeelNu() {} } as any);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { for (const t of ["archief_regels", "archief_nee", "archief_stand", "offline_houd", "opslag_vast", "opslag_archief", "bestand_gebruik", "file_links", "files"]) db.exec(`DELETE FROM ${t}`); });

test("een map die helemaal oud is gaat in zijn geheel, anders alleen wat oud is", async () => {
  const oud = map("Oud"), diep = map("Diep", oud), half = map("Half"), leeg = map("Leeg", oud), nieuw = map("Nieuw"); void leeg;
  zet(oud, "a.bin", 400); zet(oud, "klein.txt", 400, { groot: 9 }); zet(diep, "b.bin", 500);
  zet(half, "c.bin", 400); zet(half, "d.bin", 10); zet(half, "e.bin", 400, { open: 3 }); zet(half, "f.bin", 400, { open: 380 }); zet(half, "klein.txt", 400, { groot: 9 });
  zet(nieuw, "g.bin", 5); zet(null, "h.bin", 700); zet(map("Alleen klein"), "x.txt", 900, { groot: 9 });
  assert.deepEqual(await kort(), ["heel Oud 3", "los - 1", "los Half 2"]);
  const v = await voorstel(1); assert.deepEqual([v.aantal, v.bytes], [6, 10 * MB + 9]); assert.ok(v.groepen.every((g: any) => g.scheelt > 0));
  assert.deepEqual(v.groepen.map((g) => [g.pad, g.heel]).sort(), [["", false], ["", false], ["", true]]);
  // Komt er een nieuw bestand bij in een map eronder, dan gaat de rest per map.
  zet(diep, "vers.bin", 1); assert.deepEqual(await kort(), ["los - 1", "los Diep 1", "los Half 2", "los Oud 1"]);
});

test("wat je deelt, offline bewaart, zelf koos of weggooide zit er nooit bij", async () => {
  const m = map("Map"), sub = map("Sub", m), a = zet(m, "a.bin", 400), b = zet(m, "b.bin", 400), c = zet(sub, "c.bin", 400), d = zet(m, "d.bin", 400), e = zet(m, "e.bin", 400), f = zet(m, "f.bin", 400); void f;
  assert.deepEqual(await kort(), ["heel Map 6"]);
  ok(await call("POST", "/api/security/file-links", { open: true, password: "long-test-password" })); ok(await call("POST", `/api/bestanden/${sub}/links`, { dagen: 7 })); assert.deepEqual(await kort(), ["los Map 5"]);
  assert.deepEqual(await kort("voorstel", [a]), ["los Map 4"], "op dit toestel offline");
  db.prepare("INSERT INTO opslag_vast (file_id, user_id, wijze) VALUES (?, 1, 'snel')").run(b); trash(getFile(d)!); assert.deepEqual(await kort(), ["los Map 3"]);
  // Een ander toestel zegt wat daar offline staat; na uitloggen telt dat niet meer.
  ok(await call("PUT", `${A}/offline`, { ids: [e, c] })); const sessie = db.prepare("SELECT sessie FROM offline_houd WHERE file_id = ?").pluck().get(e) as string;
  assert.ok(sessie, "deze sessie"); assert.deepEqual(await kort(), ["los Map 2"]);
  db.prepare("UPDATE auth_sessions SET revoked = ? WHERE id = ?").run(NU, sessie); assert.deepEqual(await kort(), ["los Map 3"]);
  db.prepare("UPDATE auth_sessions SET revoked = 0 WHERE id = ?").run(sessie); ok(await call("PUT", `${A}/offline`, { ids: [] })); assert.deepEqual(await kort(), ["los Map 3"]);
});

test("eigen regels: de dichtste map gaat voor, dan de soort, dan de rest", async () => {
  const film = map("Films"), vak = map("Vakantie", film), werk = map("Werk"); zet(film, "a.MP4", 100); zet(vak, "b.mov", 100); zet(vak, "c.pdf", 100); zet(werk, "d.mp4", 100); zet(werk, "e.docx", 800);
  assert.deepEqual(await kort(), ["los Werk 1"]);
  ok(await regel({ soort: "type", ding: "film", dagen: 90, wijze: "diep" })); assert.deepEqual(await kort(), ["los Films 1 diep", "los Vakantie 1 diep", "los Werk 1", "los Werk 1 diep"]);
  ok(await regel({ soort: "map", ding: String(film), dagen: 90, hoe: "vanzelf" })); assert.deepEqual(await kort(), ["los Werk 1", "los Werk 1 diep"]); assert.deepEqual(await kort("vanzelf"), ["heel Films 3"]);
  ok(await regel({ soort: "map", ding: String(vak), hoe: "niets" })); assert.deepEqual(await kort("vanzelf"), ["los Films 1"]);
  ok(await regel({ hoe: "niets" })); assert.deepEqual(await kort(), ["los Werk 1 diep"]);
  const r = ok(await call("GET", A)).regels; assert.deepEqual(r.map((x: any) => [x.soort, x.naam, x.hoe, x.eigen]), [["alles", null, "niets", true], ["map", "Films", "vanzelf", true], ["map", "Vakantie", "niets", true], ["type", null, "voorstel", true]]);
  for (const x of r) ok(await call("DELETE", `${A}/regels/${x.id}`)); assert.equal((await call("DELETE", `${A}/regels/${r[0].id}`)).statusCode, 404);
  const s = ok(await call("GET", A)).regels; assert.deepEqual([s.length, s[0].eigen, s[0].hoe, s[0].dagen], [1, false, "voorstel", 365], "terug naar de standaard");
  for (const [b, code] of [[{ dagen: 12 }, 400], [{ soort: "type", ding: "raar" }, 400], [{ soort: "map", ding: "99999" }, 404], [{ hoe: "wissen" }, 400]] as const) assert.equal((await regel(b)).statusCode, code, JSON.stringify(b));
});

test("ja gaat naar het archief, nee blijft een jaar staan, en meer dan er nu ligt kan niet", async () => {
  const oud = map("Oud"), half = map("Half"), a = zet(oud, "a.bin", 400), b = zet(half, "b.bin", 400), c = zet(half, "c.bin", 1), d = zet(null, "d.bin", 400); void a;
  assert.equal(ligtKlaar(1), null); const v = ok(await call("POST", `${A}/voorstel`, {})), s = (naam: string | null) => v.groepen.find((g: any) => g.naam === naam).sleutel as string;
  assert.deepEqual(ok(await call("POST", `${A}/antwoord`, { nee: [s(null)] })), { aantal: 0, bytes: 0, ids: [], overgeslagen: 1 });
  const ids = ok(await call("POST", `${A}/antwoord`, { ja: [s("Oud"), s("Half"), s(null), "heel:12345:archief"] })); assert.deepEqual([ids.aantal, ids.ids.sort()], [2, [oud, b].sort()]);
  assert.deepEqual([keuze(oud), keuze(b), keuze(c), keuze(d)], ["archief", "archief", undefined, undefined]); assert.deepEqual(ok(await call("GET", A)).items.map((i: any) => i.door), ["voorstel", "voorstel"]);
  assert.deepEqual(await kort(), []); assert.deepEqual(await kort("voorstel", [], NU + 366 * DAG), ["los - 1", "los Half 1"], "na een jaar weer");
  assert.equal((await call("POST", `${A}/antwoord`, { ja: ["alles"] })).statusCode, 400);
});

test("de ronde: vanzelf wat mag, en een seintje bij Wat moet er nog", async () => {
  const film = map("Films"), a = zet(film, "a.mp4", 100), b = zet(null, "b.bin", 400, { groot: 200 * MB }); ok(await regel({ soort: "map", ding: String(film), dagen: 90, hoe: "vanzelf" }));
  await regelRonde(); assert.deepEqual([keuze(film), keuze(a), keuze(b)], ["archief", undefined, undefined]); assert.equal(ok(await call("GET", A)).items[0].door, "regel");
  assert.deepEqual(ligtKlaar(1), { aantal: 1, bytes: 200 * MB }); const doen = ok(await call("GET", "/api/doen")).items.find((d: any) => d.id === "mij:archief"); assert.match(doen.uitleg, /209,7 MB/); assert.equal(doen.naar, "archief");
  assert.equal(ok(await call("GET", "/api/verband")).schermen.find((x: any) => x.sec === "archief").nu, "Er ligt een voorstel klaar");
  const later = zet(film, "x.mp4", 100); db.prepare("DELETE FROM opslag_vast").run(); await regelRonde(); assert.equal(keuze(film), undefined, "hooguit één keer per dag"); void later;
  await regelRonde(NU + DAG); assert.equal(keuze(film), "archief");
});
