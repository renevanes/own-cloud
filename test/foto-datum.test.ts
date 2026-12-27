/** De datum van meer foto's tegelijk wijzigen: opschuiven, allemaal hetzelfde, terug, en een import die jouw keuze laat staan. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-datum-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "foto.test"; process.env.MAIL_FROM = "owner@foto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { voegFotoToe } = await import("../src/import/photos.js");
let app: Awaited<ReturnType<typeof buildApp>>, ik: string, mijn: number[] = [], zijn: number, n = 0;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${ik}` } });
const ok = async (method: string, url: string, payload?: unknown) => { const r = await call(method, url, payload); assert.equal(r.statusCode, 200, `${method} ${url}: ${r.body.slice(0, 300)}`); return r.json(); };
const dag = (d: number, uur = 12) => Date.UTC(2020, 4, d, uur, 0, 7);
const bestand = (i: number) => path.join(tmp, `${i}-x.png`);
const zet = async (wanneer: number, userId = 1) => { const f = bestand(++n); fs.writeFileSync(f, await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: n * 20, g: 90, b: 90 } } }).png().toBuffer()); return (await addPhotoFromFile(f, { filename: `f${n}.png`, takenAt: wanneer }, { userId })).id; };
const datums = () => mijn.map((id) => db.prepare("SELECT taken_at FROM photos WHERE id=?").pluck().get(id));
const onthouden = () => db.prepare("SELECT COUNT(*) FROM foto_datums").pluck().get();

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); ik = createToken();
  const ander = (await ok("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id;
  mijn = [await zet(dag(1)), await zet(dag(3)), await zet(dag(9))]; zijn = await zet(dag(2), ander);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("opschuiven houdt de tijd ertussen gelijk, en ongedaan maken zet alles terug", async () => {
  assert.deepEqual(await ok("POST", "/api/photos/datum/stand", { ids: [...mijn, zijn] }), { aantal: 3, eerste: dag(1), laatste: dag(9), gewijzigd: 0 });
  const r = await ok("POST", "/api/photos/datum", { ids: [...mijn, zijn], schuif: 2 * 864e5 }); assert.equal(r.ander, 1); assert.equal(r.was.length, 3);
  assert.deepEqual(datums(), [dag(3), dag(5), dag(11)]); assert.equal(db.prepare("SELECT taken_at FROM photos WHERE id=?").pluck().get(zijn), dag(2)); assert.equal(onthouden(), 3);
  assert.equal((await ok("POST", "/api/photos/datum/terug", { was: [...r.was, [zijn, 5]] })).aantal, 3); assert.deepEqual(datums(), [dag(1), dag(3), dag(9)]); assert.equal(onthouden(), 0);
});

test("allemaal hetzelfde moment, daarna terug naar de eerste datum", async () => {
  const oud = Date.UTC(1964, 6, 1, 12);
  await ok("POST", "/api/photos/datum", { ids: mijn.slice(0, 2), op: oud }); await ok("POST", "/api/photos/datum", { ids: mijn, schuif: 36e5 }); assert.deepEqual(datums(), [oud + 36e5, oud + 36e5, dag(9, 13)]);
  assert.deepEqual(((await ok("GET", "/api/photos?limit=9")) as { id: number }[]).map((p) => p.id), [mijn[2], mijn[1], mijn[0]]);
  assert.equal((await ok("POST", "/api/photos/datum/stand", { ids: mijn })).gewijzigd, 3);
  const r = await ok("POST", "/api/photos/datum", { ids: mijn, eigen: true }); assert.deepEqual(datums(), [dag(1), dag(3), dag(9)]); assert.equal(onthouden(), 0);
  await ok("POST", "/api/photos/datum/terug", { was: r.was }); assert.equal(datums()[0], oud + 36e5); await ok("POST", "/api/photos/datum", { ids: mijn, eigen: true });
});

test("de toekomst en een lege keuze mogen niet, en dan verandert er niets", async () => {
  for (const body of [{ ids: mijn, op: Date.now() + 5 * 864e5 }, { ids: mijn, schuif: 100 * 365 * 864e5 }, { ids: mijn, op: Date.UTC(1700, 0) }, { ids: mijn }, { ids: mijn, op: dag(1), schuif: 5 }, { ids: [], op: dag(1) }]) assert.equal((await call("POST", "/api/photos/datum", body)).statusCode, 400);
  assert.deepEqual(datums(), [dag(1), dag(3), dag(9)]); assert.equal(onthouden(), 0);
});

test("wat je zelf koos blijft staan als een import dezelfde foto nog eens brengt", async () => {
  const nog = (op: number) => voegFotoToe(bestand(1), { meta: { filename: "f1.png", takenAt: op }, google: true }, 1);
  await nog(dag(20)); assert.equal(datums()[0], dag(20));
  await ok("PATCH", `/api/photos/${mijn[0]}`, { taken_at: dag(25) }); assert.equal(onthouden(), 1); await nog(dag(21)); assert.equal(datums()[0], dag(25));
  // Definitief weg: dan is er ook niets meer te onthouden.
  db.prepare("DELETE FROM photos WHERE id=?").run(mijn[0]); assert.equal(onthouden(), 0);
});
