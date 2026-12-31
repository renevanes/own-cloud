/** Waar de schijf van elke server vol mee staat, wat er het hardst groeit, en of een import op de kleinste server past. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-opslagoverzicht-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "ruimte.test";
process.env.MAIL_FROM = "owner@ruimte.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { schijf, meetRustig } = await import("../src/opslag/schijf.js");
const { schijfstand } = await import("../src/opslag/stand.js");
const { groei, onthoud, vult, vultKort } = await import("../src/opslag/verloop.js");
const { veegMee, VEEG_OUD } = await import("../src/opslag/inpakken.js");
const { plaats } = await import("../src/krapste.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { ruimtes, standen } = await import("../src/cluster/schijfstand.js");
const { openMsg, sealMsg } = await import("../src/cluster/transport.js");
const { schijfCheck } = await import("../src/health.js");
const { schijfmeter } = await import("../src/schijfruimte.js");
const { vertaalBericht } = await import("../src/taal/berichten.js");
type Schijf = Awaited<ReturnType<typeof schijf>>;

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, vanSanne: number;
const data = (...p: string[]) => path.join(process.env.DATA_DIR!, ...p), DAG = 864e5, echt = { ruimtes: runtime.ruimtes, meter: schijfmeter.ruimte };
const call = (method: string, url: string, payload?: unknown, token = owner, headers = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const upload = async (naam: string, inhoud: string) => ok(await call("POST", "/api/bestanden/upload", `--g\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\n\r\n${inhoud}\r\n--g--\r\n`, owner, { "content-type": "multipart/form-data; boundary=g" }))[0].id as number;
const mail = (onderwerp: string, folder: "inbox" | "trash", bijlage: string, userId = 1) => storeRawMessage(Buffer.from([`From: a@b.test`, "To: owner@ruimte.test", `Subject: ${onderwerp}`, `Message-ID: <${onderwerp}-${userId}@b.test>`, "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=x", "", "--x", "", "hallo", "--x", "Content-Type: application/pdf", `Content-Disposition: attachment; filename="${onderwerp}.pdf"`, "", bijlage, "--x--", ""].join("\r\n")), { folder, userId });
const deel = (s: Schijf, id: string) => s.delen.find((d) => d.id === id) ?? { bytes: 0, aantal: 0 };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  vanSanne = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" })).user.id;
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de schijf: bijlagen apart, en van een prullenbak telt alleen wat ook echt vrijkomt", async () => {
  await mail("blijft", "inbox", "Z".repeat(50_000)); await mail("zelfde-bijlage", "trash", "Z".repeat(50_000));
  let s = await schijf(true);
  assert.equal(deel(s, "bijlagen").aantal, 1); assert.equal(deel(s, "mail").aantal, 1); assert.equal(deel(s, "weg").aantal, 1, "de bijlage is nog van een andere mail");
  await mail("los", "trash", "L".repeat(50_000)); s = await schijf(true); assert.equal(deel(s, "weg").aantal, 3);
  const id = await upload("weg.txt", "W".repeat(9000)); ok(await call("DELETE", `/api/bestanden/${id}`)); s = await schijf(true); assert.equal(deel(s, "weg").aantal, 4); assert.equal(deel(s, "bestanden").aantal, 0);
  await upload("terug.txt", "W".repeat(9000)); s = await schijf(true); assert.equal(deel(s, "weg").aantal, 3, "dezelfde inhoud staat er nu ook gewoon"); assert.equal(deel(s, "bestanden").aantal, 1);
  assert.equal(s.delen.reduce((n, d) => n + d.bytes, 0), s.gebruikt); assert.ok(s.leeg! >= 0);
  // Op de achtergrond meten geeft hetzelfde, met rust tussen de stukjes.
  let rust = 0; const r = await meetRustig(async () => { rust++; }); assert.ok(rust > 0);
  for (const x of ["mail", "bijlagen", "bestanden", "weg"]) assert.deepEqual(deel(r, x), deel(s, x), x);
});

test("een groot bestand dat lang niet open was, kan ook alleen in de opslag staan", async () => {
  const id = await upload("oud.bin", "O".repeat(1_100_000)), f = data(db.prepare("SELECT path FROM files WHERE id = ?").pluck().get(id) as string);
  assert.equal((await schijf(true)).lang!.aantal, 0);
  const t = (Date.now() - 100 * DAG) / 1000; fs.utimesSync(f, t, t); const { lang } = await schijf(true); assert.equal(lang!.aantal, 1); assert.ok(lang!.bytes >= 1_100_000);
});

test("de eigenaar ziet hoeveel anderen in hun prullenbak hebben, en niet wat; een ander ziet niets van de servers", async () => {
  await mail("geheim-van-sanne", "trash", "S".repeat(20_000), vanSanne);
  const r = await call("GET", "/api/opslag"), o = ok(r); assert.ok(o.anderen > 20_000); assert.ok(!r.body.includes("geheim-van-sanne"));
  const s = ok(await call("GET", "/api/opslag", undefined, sanne)); assert.equal(s.anderen, undefined); assert.equal(s.schijf, undefined);
  ok(await call("GET", "/api/opslag/servers", undefined, sanne), 403);
  const servers = await call("GET", "/api/opslag/servers"); assert.equal(ok(servers).servers.length, 1); assert.equal(servers.json().servers[0].hier, true); assert.ok(servers.json().servers[0].stand.schijf.delen.length); assert.ok(!servers.body.includes("geheim"));
  assert.deepEqual(ok(await call("GET", "/api/opslag/groot?soort=bestanden")).items.map((x: any) => x.soort), ["bestanden"]); assert.deepEqual(ok(await call("GET", "/api/opslag/groot?soort=videos")).items, []); ok(await call("GET", "/api/opslag/groot?soort=anders"), 400);
});

test("grote dingen: samen geteld, zonder prullenbak", async () => {
  assert.deepEqual(ok(await call("GET", "/api/opslag")).groot, []);
  const zet = db.prepare("INSERT INTO messages (message_id, to_addrs, date, raw_path, size, user_id, folder) VALUES (?, '[]', 1, NULL, ?, 1, ?)"), film = db.prepare("INSERT INTO photos (sha256, filename, mime, size, taken_at, path, is_video, added, user_id, deleted_at) VALUES (?, 'f.mp4', 'video/mp4', ?, 1, ?, 1, 1, 1, ?)");
  zet.run("g1", 6e6, "inbox"); zet.run("g2", 4e6, "inbox"); zet.run("g3", 9e6, "trash"); film.run("v1", 200e6, "photos/v1", null); film.run("v2", 300e6, "photos/v2", 1);
  assert.deepEqual(ok(await call("GET", "/api/opslag")).groot, [{ id: "mail", bytes: 6e6, aantal: 1 }, { id: "videos", bytes: 200e6, aantal: 1 }]);
  db.prepare("DELETE FROM messages WHERE message_id IN ('g1','g2','g3')").run(); db.prepare("DELETE FROM photos").run();
});

test("oude databases: elke server ruimt alleen op wat al oud was toen de eigenaar het vroeg", async () => {
  const zet = (naam: string, dagen: number) => { const map = data("orphans", naam); fs.mkdirSync(map, { recursive: true }); fs.writeFileSync(path.join(map, "eigen-cloud.sqlite"), "x".repeat(5000)); const t = (Date.now() - dagen * DAG) / 1000; fs.utimesSync(map, t, t); return map; };
  const oud = zet("oud", 45), later = zet("later", 35), nieuw = zet("nieuw", 5); assert.equal(schijfstand().oud.aantal, 2);
  setSetting(VEEG_OUD, String(Date.now() - 10 * DAG)); assert.ok(await veegMee() > 0); assert.deepEqual([oud, later, nieuw].map((m) => fs.existsSync(m)), [false, true, true]);
  assert.equal(await veegMee(), 0, "één keer per vraag");
  ok(await call("POST", "/api/opslag/opruimen", { wat: "oud" })); assert.deepEqual([later, nieuw].map((m) => fs.existsSync(m)), [false, true]);
});

test("wat het hardst groeit: vergeleken met een week geleden, en alleen als het genoeg is om te noemen", () => {
  const nu = Date.now() + 100 * DAG, punt = (dagen: number, fotos: number, post: number): Schijf => ({ totaal: 100e9, vrij: 10e9, gebruikt: 90e9, gespaard: 0, gemeten: nu - dagen * DAG, delen: [{ id: "fotos", bytes: fotos, aantal: 1 }, { id: "mail", bytes: post, aantal: 1 }] });
  onthoud(punt(20, 1e9, 1e9)); onthoud(punt(7, 40e9, 5e9)); onthoud(punt(0, 40.05e9, 5e9)); assert.equal(groei(), undefined);
  onthoud(punt(0, 40e9, 9.2e9)); assert.deepEqual(groei(), { id: "mail", bytes: 4.2e9, dagen: 7 });
  const v = vult()!; assert.equal(v.meest.id, "fotos"); assert.equal(vultKort(v), vultKort({ ...v, meest: { ...v.meest, bytes: 40.1e9 } }), "een kleine verandering hoeft niet naar de andere servers");
  const bewaard = JSON.parse(fs.readFileSync(data("opslag-verloop.json"), "utf8")); assert.equal(bewaard.laatste.gemeten, nu); assert.ok(bewaard.punten.length >= 3);

  const c = schijfCheck("disk.x", "Vrije schijfruimte op Server Praag", { totaal: 60e9, vrij: 7.4e9, vult: v });
  assert.equal(c.detail, "Nog 7,4 GB vrij (12%). De meeste ruimte gaat op aan foto's (40,0 GB). Het hardst groeide in 7 dagen: mail (4,2 GB erbij).");
  assert.equal(vertaalBericht("en", c.detail, { los: true }), "7.4 GB left (12%). Most space goes to photos (40.0 GB). Grew the most in 7 days: mail (4.2 GB more).");
  assert.equal(vertaalBericht("en", schijfCheck("disk.x", "x", { totaal: 60e9, vrij: 3e9, vult: { at: 1, meest: { id: "weg", bytes: 20e9 } } }).detail, { los: true }), "3.0 GB left (5%). Your cloud clears what can safely go by itself. If this doesn't change, get a bigger server. Most space goes to trash and spam (20.0 GB).");
  assert.equal(schijfCheck("disk", "x", { totaal: 60e9, vrij: 7.4e9 }).detail, "7,4 GB vrij (12%)", "nog niet gemeten, of een oudere versie");
  assert.equal(schijfCheck("disk", "x", { totaal: 60e9, vrij: 40e9, vult: v }).detail, "40,0 GB vrij (67%)");
  assert.equal(schijfCheck("disk", "x", { totaal: 60e9, vrij: 7.4e9, vult: { at: 1, meest: { id: "iets-nieuws" as never, bytes: 1 } } }).detail, "7,4 GB vrij (12%)");
});

test("servers met een andere versie, of zonder antwoord, staan er eerlijk bij", async (t) => {
  const key = crypto.randomBytes(32), gevraagd: string[] = [], stand = { ruimte: { totaal: 50e9, vrij: 9e9 }, schijf: null, oud: { bytes: 0, aantal: 0 }, bezig: true };
  const server = async (antwoord: (type: string) => unknown) => {
    const s = http.createServer((req, res) => { const b: Buffer[] = []; req.on("data", (x) => b.push(x)).on("end", () => { const m = openMsg<{ type: string }>(key, Buffer.concat(b)); gevraagd.push(m.type); res.setHeader("content-type", "application/octet-stream"); res.end(sealMsg(key, antwoord(m.type))); }); });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); t.after(() => s.close()); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };
  const nieuw = await server((type) => (type === "schijfstand" ? stand : { version: "9", features: ["schijfstand-v1"], ruimte: { totaal: 50e9, vrij: 9.1e9 } }));
  const oud = await server((type) => { assert.equal(type, "nodeInfo", "een oudere versie krijgt de nieuwe vraag niet"); return { version: "1", features: [], ruimte: { totaal: 50e9, vrij: 5e9 } }; });
  const n = (id: string, cluster_url: string) => ({ id, provider: id, region: null, kind: "data", cluster_url });
  const svc = { self: { id: "hier" }, dataDir: data(), keys: { cluster: key }, nodes: () => [n("hier", ""), n("nieuw", nieuw), n("oud", oud), n("stil", "http://127.0.0.1:1")] } as any;
  const uit = await standen(svc, false); assert.deepEqual(uit.map((s) => [s.id, s.hier, !!s.stand, s.stil, s.ruimte?.vrij && s.id !== "hier" ? s.ruimte.vrij : null]), [["hier", true, true, false, null], ["nieuw", false, true, false, 9e9], ["oud", false, false, false, 5e9], ["stil", false, false, true, null]]);
  gevraagd.length = 0; assert.deepEqual((await ruimtes(svc)).slice(1).map((s) => s.ruimte?.vrij ?? null), [9.1e9, 5e9, null]); assert.deepEqual(gevraagd, ["nodeInfo", "nodeInfo"]);
});

test("past een import? De server met de minste ruimte telt, en wie niets zegt wordt genoemd", async (t) => {
  t.after(() => { runtime.ruimtes = echt.ruimtes; });
  const s = (naam: string, vrij: number | null, hier = false) => ({ id: naam, naam, hier, ruimte: vrij === null ? null : { totaal: 1e18, vrij } }), zet = (...l: ReturnType<typeof s>[]) => { runtime.ruimtes = async () => l; };
  const alleen = await plaats(); assert.ok(alleen.vrij > 0); assert.equal(alleen.server, undefined); assert.equal(alleen.onbekend, undefined);
  zet(s("Amsterdam", 5000, true), s("Praag", 100)); assert.deepEqual(await plaats(), { vrij: 100, erbij: 0, server: "Praag" });
  zet(s("Amsterdam", 50, true), s("Praag", 100)); assert.deepEqual(await plaats(), { vrij: 50, erbij: 0, server: "Amsterdam" }, "ook als de leider de kleinste is");
  zet(s("Amsterdam", 5000, true), s("Praag", 100), s("Helsinki", null)); assert.deepEqual(await plaats(), { vrij: 100, erbij: 0, server: "Praag", onbekend: ["Helsinki"] });
  zet(s("Amsterdam", 5000, true), s("Helsinki", null)); assert.deepEqual((await plaats()).onbekend, ["Helsinki"]);
  // Mag dit account zelf minder bewaren, dan is niet de server de grens.
  ok(await call("PUT", "/api/admin/resources", { userId: 1, bytes: 3_000_000 })); zet(s("Amsterdam", 1e15, true), s("Praag", 1e15)); const p = await plaats(); assert.equal(p.server, undefined); assert.ok(p.vrij < 3_000_000);
  ok(await call("PUT", "/api/admin/resources", { userId: 1, bytes: 0 }));
});
