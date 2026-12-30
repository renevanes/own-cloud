/** Ineens veel tegelijk (src/ineens): merken dat er veel weggaat of dat bestanden onleesbaar worden, programma's dan tegenhouden, en alles in één keer terugzetten. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-ineens-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "ineens.test"; process.env.MAIL_FROM = "owner@ineens.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { kernNaam, naastElkaar, onleesbaar } = await import("../src/ineens/kern.js");
const { kijk, ineensRonde } = await import("../src/ineens/index.js");
const { laatsteUur, som } = await import("../src/ineens/tellen.js");
const { vanzelf } = await import("../src/ineens/door.js");
let app: Awaited<ReturnType<typeof buildApp>>, base: string, ik: string, lid: string, lidNr: number;
const sha = (s: Buffer) => crypto.createHash("sha256").update(s).digest("hex"), ruis = (n = 5000) => crypto.randomBytes(n);
const web = async (method: string, url: string, token: string, body?: unknown) => { const r = await fetch(base + url, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json().catch(() => null) as any }; };
const goed = async (...a: Parameters<typeof web>) => { const r = await web(...a); assert.equal(r.status, 200, JSON.stringify(r.j)); return r.j; };
const pc = (sleutel: string) => async (method: string, pad: string, body?: unknown) => {
  const rauw = Buffer.isBuffer(body), r = await fetch(`${base}/dav/computer/${pad}`, { method, headers: { authorization: `Bearer ${sleutel}`, ...(body !== undefined ? { "content-type": rauw ? "application/octet-stream" : "application/json" } : {}) }, body: body === undefined ? undefined : rauw ? new Uint8Array(body as Buffer) : JSON.stringify(body) });
  return { status: r.status, j: await r.json().catch(() => null) as any };
};
async function koppel(token: string, password: string, naam: string) {
  const geheim = crypto.randomBytes(32).toString("base64url"), r = await goed("POST", "/api/security/computers", token, { naam, systeem: "linux", poort: 21747, uitdaging: crypto.createHash("sha256").update(geheim).digest("base64url"), staat: "s".repeat(20), password });
  const w = await (await fetch(`${base}/dav/computer/koppel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: new URL(r.url).searchParams.get("code"), geheim }) })).json() as { sleutel: string };
  return pc(w.sleutel);
}
type Pc = ReturnType<typeof pc>;
const nieuw = (p: Pc, map: number, naam: string, b: Buffer) => p("PUT", `nieuw?${new URLSearchParams({ map: String(map), naam, sha: sha(b), datum: "1700000000000" })}`, b);
const over = (p: Pc, id: number, was: string, b: Buffer) => p("PUT", `inhoud/${id}?${new URLSearchParams({ was, sha: sha(b), datum: "1700000000000" })}`, b);
const foto = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`foto ${n}`), ruis(3000)]);
const rij = (id: number) => db.prepare("SELECT name, sha256, deleted_at FROM files WHERE id = ?").get(id) as { name: string; sha256: string; deleted_at: number | null };
const wacht = async (f: () => boolean, ms = 8000) => { for (const tot = Date.now() + ms; !f(); await new Promise((r) => setTimeout(r, 25))) if (Date.now() > tot) throw new Error("duurt te lang"); };
const keer = (id: string) => db.prepare("SELECT * FROM ineens WHERE id = ?").get(id) as { stand: string; klaar: number | null; terug: number };
const melding = (user: number) => db.prepare("SELECT titel FROM meldingen WHERE user_id = ? AND soort = 'veilig.ineens' ORDER BY id").pluck().all(user) as string[];

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); ik = createToken(); base = await app.listen({ port: 0, host: "127.0.0.1" });
  lidNr = (await goed("POST", "/api/users", ik, { name: "Lid", localpart: "lid", password: "lid-password", invite: false })).user.id;
  lid = (await goed("POST", "/api/login", ik, { user: "lid", password: "lid-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wat onleesbaar is, en wat gewoon een bestand is", () => {
  const r = ruis(4096), pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), r]);
  for (const n of ["a.jpg", "a.pdf", "a.docx", "a.txt", "a.zip", "a.mp4", "b.PNG", "a.jpg.xyz"]) assert.ok(onleesbaar(n, r), n);
  assert.ok(!onleesbaar("a.pdf", pdf) && !onleesbaar("a.jpg", foto(1)) && !onleesbaar("a.txt", Buffer.from("gewone tekst ".repeat(100))) && !onleesbaar("a.docx", Buffer.concat([Buffer.from("PK\x03\x04"), r])));
  assert.ok(!onleesbaar("a.onbekend", r) && !onleesbaar("kluis.kdbx", r) && !onleesbaar("a", r), "een soort die we niet kennen, wijzen we nooit aan"); assert.ok(!onleesbaar("a.jpg", r.subarray(0, 200)), "te weinig om iets te zeggen");
  assert.ok(!onleesbaar("a.doc", Buffer.from("<html>".repeat(200))), "een webpagina die Word opent"); assert.ok(!onleesbaar("a.pdf", Buffer.alloc(4096)), "leeg gemaakt is iets anders");
  assert.deepEqual([kernNaam("a.jpg.xyz"), kernNaam("a.tar.gz"), kernNaam("verslag.v2.pdf"), kernNaam("a.jpg"), kernNaam("a.constructor.x")], ["a.jpg", null, null, null, null]);
  assert.ok(naastElkaar("a.pdf.lock", r) && !naastElkaar("a.pdf.bak", pdf) && !naastElkaar("a.jpg.xmp", Buffer.from("<x>".repeat(400))) && !naastElkaar("a.jpg", r));
  let mis = 0; for (let i = 0; i < 300; i++) if (!onleesbaar("a.jpg", ruis(512)) ) mis++; assert.ok(mis < 6, `ook bij kleine bestanden: ${mis}`);
});

test("een computer die bestanden onleesbaar maakt wordt tegengehouden, en alles komt in één keer terug", async () => {
  const p = await koppel(lid, "lid-password", "Laptop"), ander = await koppel(ik, "long-test-password", "Eigen"), map = (await goed("POST", "/api/bestanden/map", lid, { naam: "Werk" })).id;
  const er: { id: number; sha: string; naam: string }[] = []; for (let i = 0; i < 40; i++) { const b = foto(i), r = await nieuw(p, map, `${i}.jpg`, b); assert.equal(r.status, 200, JSON.stringify(r.j)); er.push({ id: r.j.rij[0], sha: sha(b), naam: `${i}.jpg` }); }
  const brief = Buffer.from("een brief die ik zelf schrijf ".repeat(30)), eigen = (await nieuw(p, map, "brief.txt", brief)).j.rij[0]; assert.equal(som(laatsteUur(lidNr).alles.stuk), 0, "gewoon bewaren telt niet");
  // Tien ter plekke, tien ter plekke en daarna een andere naam, en de rest als kopie ernaast met het echte bestand weg.
  for (const f of er.slice(0, 20)) { const r = await over(p, f.id, f.sha, ruis()); assert.equal(r.status, 200, JSON.stringify(r.j)); }
  for (const f of er.slice(10, 20)) await p("POST", "verplaats", { id: f.id, map, naam: `${f.naam}.op-slot` });
  const kopie: number[] = []; for (const f of er.slice(20, 26)) { const r = await nieuw(p, map, `${f.naam}.op-slot`, ruis()); if (r.status !== 200) break; kopie.push(r.j.rij[0]); await p("POST", "weg", { id: f.id, was: f.sha }); }
  await wacht(() => melding(lidNr).length > 0); assert.deepEqual(melding(lidNr), ["Je bestanden worden onleesbaar gemaakt"]); assert.deepEqual(melding(1), ["Je bestanden worden onleesbaar gemaakt"], "ook de eigenaar weet het");
  const dicht = await over(p, eigen, sha(brief), ruis()); assert.equal(dicht.status, 423); assert.match(dicht.j.error, /houdt dit tegen/); assert.equal((await p("GET", "mappen")).status, 200, "kijken kan nog"); assert.equal((await nieuw(ander, 0, "x.txt", brief)).status, 200, "een ander merkt er niets van");
  // In de app zelf gaat alles door.
  await goed("PATCH", `/api/bestanden/${eigen}`, lid, { naam: "brief2.txt" }); assert.ok((await goed("GET", "/api/doen", lid)).items.some((d: any) => d.id === "veilig:ineens"));
  const k = (await goed("GET", "/api/ineens", lid)).keren; assert.equal(k.length, 1); assert.equal(k[0].stand, "rem"); assert.deepEqual(k[0].door, [{ naam: "Laptop", soort: "computer", los: true }]); assert.ok(k[0].wat.stuk.bestanden >= 20);
  assert.equal((await goed("GET", "/api/ineens", ik)).keren.length, 0); assert.equal((await web("POST", `/api/ineens/${k[0].id}`, ik, { doe: "terug" })).status, 404); assert.equal((await web("POST", `/api/ineens/${k[0].id}`, lid, { doe: "anders" })).status, 400);
  await goed("POST", `/api/ineens/${k[0].id}`, lid, { doe: "terug" }); await wacht(() => !!keer(k[0].id).klaar);
  for (const f of er) { const nu = rij(f.id); assert.deepEqual([nu.name, nu.sha256, nu.deleted_at], [f.naam, f.sha, null], f.naam); } for (const id of kopie) assert.ok(rij(id).deleted_at, "de onleesbare kopie ligt in de prullenbak");
  assert.deepEqual([rij(eigen).name, rij(eigen).sha256], ["brief2.txt", sha(brief)]); assert.equal(keer(k[0].id).terug, 20 + kopie.length);
  assert.equal((await p("GET", "mappen")).status, 401, "die computer moet opnieuw gekoppeld worden"); assert.ok(!(await goed("GET", "/api/doen", lid)).items.some((d: any) => d.id === "veilig:ineens"));
  const weer = await koppel(lid, "lid-password", "Schoon"); assert.equal((await nieuw(weer, map, "nieuw.txt", brief)).status, 200, "en daarna werkt alles weer"); 
});

test("klopt het, dan gaat het programma gewoon door", async () => {
  const p = await koppel(ik, "long-test-password", "Versleutelaar"), er: { id: number; sha: string }[] = []; for (let i = 0; i < 22; i++) { const b = foto(i), r = await nieuw(p, 0, `k${i}.jpg`, b); er.push({ id: r.j.rij[0], sha: sha(b) }); }
  for (const f of er.slice(0, 20)) f.sha = (await over(p, f.id, f.sha, ruis())).j.rij[5]; await wacht(() => melding(1).length > 1); assert.equal((await over(p, er[20].id, er[20].sha, ruis())).status, 423);
  const [k] = (await goed("GET", "/api/ineens", ik)).keren; await goed("POST", `/api/ineens/${k.id}`, ik, { doe: "klopt" }); assert.equal((await over(p, er[20].id, er[20].sha, ruis())).status, 200);
  kijk(1); assert.equal((await over(p, er[21].id, er[21].sha, ruis())).status, 200, "en je krijgt de vraag niet nog eens"); assert.equal(keer(k.id).stand, "klopt"); 
});

test("veel mail tegelijk weg: bericht, en alles staat weer waar het stond; wat er al in de prullenbak lag blijft daar", async () => {
  const zet = db.prepare("INSERT INTO messages (user_id, folder, subject, from_addr, date) VALUES (?, ?, ?, 'a@b.nl', ?)"), maak = (folder: string, n: number) => Array.from({ length: n }, (_, i) => Number(zet.run(lidNr, folder, `mail ${i}`, Date.now()).lastInsertRowid));
  const oud = maak("trash", 5), inbox = maak("inbox", 90), archief = maak("archive", 60), folder = (l: number[]) => [...new Set(l.map((id) => db.prepare("SELECT folder FROM messages WHERE id = ?").pluck().get(id)))];
  await goed("PUT", "/api/beleid", ik, { id: "ineens-veel", stand: "voor", waarde: 100 }); const eerder = melding(lidNr).length;
  await goed("POST", "/api/mail/bulk", lid, { ids: inbox, folder: "trash" }); kijk(lidNr); assert.equal(melding(lidNr).length, eerder, "dit is nog niet veel");
  await goed("POST", "/api/mail/bulk", lid, { ids: archief, folder: "trash" }); kijk(lidNr); assert.equal(melding(lidNr).at(-1), "Er is ineens veel weg"); kijk(lidNr); await ineensRonde(); assert.equal(melding(lidNr).length, eerder + 1, "één bericht, niet elke minuut een");
  const [k] = (await goed("GET", "/api/ineens", lid)).keren; assert.equal(k.stand, "open"); assert.deepEqual(k.wat.weg, { mail: 150 }); assert.ok((await web("GET", "/dav/computer/mappen", lid)).status === 401);
  await goed("POST", `/api/ineens/${k.id}`, lid, { doe: "terug" }); await wacht(() => !!keer(k.id).klaar);
  assert.deepEqual([folder(oud), folder(inbox), folder(archief)], [["trash"], ["inbox"], ["archive"]]); assert.equal(keer(k.id).terug, 150); assert.equal(db.prepare("SELECT COUNT(*) FROM ineens_mail").pluck().get(), 0); 
});

test("wat je cloud zelf opruimt telt niet, en na een herstart gaat terugzetten verder", async () => {
  const zet = db.prepare("INSERT INTO photos (user_id, filename, mime, size, sha256, path, taken_at, added) VALUES (?, 'x.jpg', 'image/jpeg', 1, ?, ?, 1, 1)"), ids = Array.from({ length: 120 }, (_, i) => Number(zet.run(lidNr, `h${i}`, `photos/h${i}`).lastInsertRowid));
  const weg = db.prepare("UPDATE photos SET deleted_at = ? WHERE id = ?"); vanzelf(() => ids.slice(0, 60).forEach((id) => weg.run(1, id))); assert.equal(som(laatsteUur(lidNr).alles.weg), 0);
  ids.slice(60).forEach((id) => weg.run(Date.now(), id)); assert.deepEqual(laatsteUur(lidNr).alles.weg, { fotos: 60 }); vanzelf(() => db.prepare("DELETE FROM photos WHERE id = ?").run(ids[0])); assert.deepEqual(laatsteUur(lidNr).alles.leeg, {});
  ids.slice(1, 60).forEach((id) => { weg.run(null, id); weg.run(Date.now(), id); }); kijk(lidNr); const r = db.prepare("SELECT id FROM ineens WHERE user_id = ? AND stand = 'open'").pluck().get(lidNr) as string; assert.ok(r);
  db.prepare("UPDATE ineens SET stand = 'terug' WHERE id = ?").run(r); await ineensRonde(); assert.ok(keer(r).klaar); assert.equal(db.prepare("SELECT COUNT(*) FROM photos WHERE user_id = ? AND deleted_at IS NOT NULL").pluck().get(lidNr), 0);
});
