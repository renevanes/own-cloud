import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
// Hoe Bestanden en Foto's eruitzien: de volgorde, mappen ertussen, kleine voorbeelden en de keuzes die je daarvoor maakt.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bestanden-weergave-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, ik: string, sanne: string, sanneId: number;
const call = (method: string, url: string, payload?: unknown, token = ik, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const upload = async (naam: string, inhoud: Buffer) => { const b = "grens123"; return ok(await call("POST", "/api/bestanden/upload", Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/octet-stream\r\n\r\n`), inhoud, Buffer.from(`\r\n--${b}--\r\n`)]), ik, { "content-type": `multipart/form-data; boundary=${b}` }))[0].id as number; };
const namen = async (vraag: string) => ok(await call("GET", `/api/bestanden?${vraag}`)).items.map((f: any) => f.naam);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); ik = createToken();
  sanneId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id;
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("elke volgorde, met mappen bovenaan of ertussen", async () => {
  ok(await call("POST", "/api/bestanden/map", { naam: "Map" }));
  for (const [i, [naam, groot]] of ([["b.txt", 30], ["a.zip", 10], ["z.pdf", 20], ["kaal", 5], ["C.TXT", 1]] as const).entries()) db.prepare("UPDATE files SET updated = ? WHERE id = ?").run(1000 + i, await upload(naam, Buffer.alloc(groot, 65)));
  db.prepare("UPDATE files SET updated = 5000 WHERE is_folder = 1").run();
  assert.deepEqual(await namen("sorteer=naam"), ["Map", "a.zip", "b.txt", "C.TXT", "kaal", "z.pdf"]);
  assert.deepEqual(await namen("sorteer=naam-af"), ["Map", "z.pdf", "kaal", "C.TXT", "b.txt", "a.zip"]);
  assert.deepEqual(await namen("sorteer=oud"), ["Map", "b.txt", "a.zip", "z.pdf", "kaal", "C.TXT"]);
  assert.deepEqual(await namen("sorteer=klein"), ["Map", "C.TXT", "kaal", "a.zip", "z.pdf", "b.txt"]);
  assert.deepEqual(await namen("sorteer=soort"), ["Map", "kaal", "z.pdf", "b.txt", "C.TXT", "a.zip"]); // op wat er achter de punt staat
  assert.deepEqual(await namen("sorteer=naam&tussen=1"), ["a.zip", "b.txt", "C.TXT", "kaal", "Map", "z.pdf"]);
  assert.deepEqual(await namen("sorteer=nieuw&tussen=1&aantal=2"), ["Map", "C.TXT"]);
  assert.equal((await call("GET", "/api/bestanden?sorteer=iets")).statusCode, 400);
});

test("van een foto komt een klein voorbeeld, van iets anders niet en van een ander ook niet", async () => {
  const foto = await upload("strand.jpg", await sharp({ create: { width: 1600, height: 900, channels: 3, background: "#c8553d" } }).jpeg().toBuffer()), kapot = await upload("kapot.jpg", Buffer.from("geen foto")), tekst = await upload("brief.txt", Buffer.from("hallo"));
  const r = await call("GET", `/api/bestanden/${foto}/mini`); assert.equal(r.statusCode, 200); assert.equal(r.headers["content-type"], "image/webp");
  const m = await sharp(r.rawPayload).metadata(); assert.deepEqual([m.width, m.height], [480, 270]);
  for (const [id, code] of [[kapot, 404], [tekst, 400]]) assert.equal((await call("GET", `/api/bestanden/${id}/mini`)).statusCode, code);
  assert.equal((await call("GET", `/api/bestanden/${foto}/mini`, undefined, sanne)).statusCode, 404);
});

test("de keuzes horen bij de mens en gaan weg met het account", async () => {
  for (const [id, zet, standaard] of [["bestandengedrag", { weergave: "tegels" }, "laatst"], ["fotogedrag", { weergave: "jaren" }, "laatst"]] as const) {
    assert.equal(ok(await call("GET", "/api/me")).user[id], undefined);
    assert.equal(ok(await call("PUT", `/api/settings/${id}`, zet))[id].weergave, zet.weergave); assert.deepEqual(ok(await call("GET", "/api/me")).user[id], zet);
    assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user[id], undefined);
    assert.equal((await call("PUT", `/api/settings/${id}`, { weergave: "raar" })).statusCode, 400);
    assert.equal(ok(await call("PUT", `/api/settings/${id}`, { weergave: null }))[id].weergave, standaard);
    ok(await call("PUT", `/api/settings/${id}`, zet, sanne));
  }
  const over = () => db.prepare("SELECT COUNT(*) FROM settings WHERE key IN (?, ?)").pluck().get(`bestandengedrag:${sanneId}`, `fotogedrag:${sanneId}`);
  assert.equal(over(), 2); ok(await call("DELETE", `/api/users/${sanneId}`, { confirm: "sanne" })); assert.equal(over(), 0);
});
