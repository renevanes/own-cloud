import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-faces-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { drainFaces, eraseFaces, setFaceEngine } = await import("../src/photos/faces/index.js");
const { onnxEngine, cosine, modelDir, MODEL_FILES } = await import("../src/photos/faces/engine.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, member: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.includes("json") ? r.json() : r.body; };

/** Nagebootste herkenner: de kleur van de foto bepaalt wie erop staat (rood = A, blauw = B, groen = A en B). */
const person = (axis: number, wobble = 0) => { const v = new Float32Array(128); v[axis] = 1; v[(axis + 7) % 128] = wobble; const n = Math.hypot(1, wobble); return v.map((x) => x / n); };
setFaceEngine({
  async analyze(file) {
    const { channels } = await sharp(file).stats();
    const [r, g, b] = channels.map((c) => c.mean);
    const face = (axis: number, x: number) => ({ box: [x, 0.2, 0.3, 0.4] as [number, number, number, number], score: 0.9, embedding: person(axis, (r + b) % 7 / 20) });
    if (g > 150) return [face(1, 0.1), face(2, 0.6)];
    if (r > 150) return [face(1, 0.3)];
    if (b > 150) return [face(2, 0.3)];
    return [];
  },
});
let n = 0;
async function photo(color: { r: number; g: number; b: number }) {
  const file = path.join(tmp, `p${++n}.jpg`);
  await sharp({ create: { width: 64 + n, height: 48, channels: 3, background: color } }).jpeg().toFile(file);
  return (await addPhotoFromFile(file, { takenAt: Date.UTC(2026, 0, n) })).id;
}

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  ok(await call("POST", "/api/users", { name: "Member", localpart: "member", password: "member-password", invite: false }));
  member = ok(await call("POST", "/api/login", { user: "member", password: "member-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("face recognition stays off until switched on, groups similar faces, names them, and erases everything when switched off", async () => {
  const red1 = await photo({ r: 220, g: 10, b: 10 }), red2 = await photo({ r: 230, g: 20, b: 10 });
  const blue1 = await photo({ r: 10, g: 10, b: 220 }), blue2 = await photo({ r: 10, g: 20, b: 230 });
  const both = await photo({ r: 10, g: 220, b: 10 });
  assert.equal(await drainFaces(), 0);
  assert.deepEqual(ok(await call("GET", "/api/faces")).groups, []);
  ok(await call("PUT", "/api/faces/settings", { enabled: true }));
  assert.equal(await drainFaces(), 5);
  let s = ok(await call("GET", "/api/faces"));
  assert.deepEqual(s.progress, { done: 5, total: 5 });
  assert.equal(s.groups.length, 2);
  assert.deepEqual(s.groups.map((g: any) => g.count), [3, 3]);

  const groupOf = async (id: number) => ok(await call("GET", `/api/photos/${id}/faces`))[0];
  const a = await groupOf(red1);
  const cluster = (db.prepare("SELECT cluster FROM faces WHERE id=?").get(a.id) as { cluster: number }).cluster;
  assert.equal(ok(await call("GET", `/api/faces/list?cluster=${cluster}`)).length, 3);
  const anna = ok(await call("POST", "/api/faces/name", { cluster, name: "  Anna  " })).person;
  const annaPhotos = ok(await call("GET", `/api/photos?person=${anna}`)).map((p: any) => p.id).sort();
  assert.deepEqual(annaPhotos, [red1, red2, both].sort());
  s = ok(await call("GET", "/api/faces"));
  assert.deepEqual(s.people.map((p: any) => [p.name, p.count]), [["Anna", 3]]);
  assert.equal(s.groups.length, 1);

  // Een nieuwe foto van Anna krijgt vanzelf haar naam.
  const red3 = await photo({ r: 200, g: 30, b: 30 });
  assert.equal(await drainFaces(), 1);
  assert.equal((await groupOf(red3)).name, "Anna");

  // "Dit is iemand anders" haalt één gezicht eruit.
  ok(await call("POST", `/api/faces/${(await groupOf(red2)).id}/remove`, {}));
  assert.equal((await groupOf(red2)).name, null);
  assert.equal(ok(await call("GET", `/api/photos?person=${anna}`)).length, 3);

  // Dezelfde naam voor de andere groep voegt samen; hernoemen naar een bestaande naam ook.
  const b = await groupOf(blue1);
  const bert = ok(await call("POST", "/api/faces/name", { face: b.id, name: "Bert" })).person;
  ok(await call("PATCH", `/api/faces/people/${bert}`, { name: "Anna" }));
  assert.equal(ok(await call("GET", "/api/faces")).people.length, 1);
  assert.ok(ok(await call("GET", `/api/photos?person=${anna}`)).some((p: any) => p.id === blue1));

  const image = await call("GET", `/api/faces/${a.id}/image`);
  assert.equal(image.statusCode, 200); assert.equal(image.headers["content-type"], "image/webp");

  // Andere gebruikers zien niets.
  ok(await call("GET", `/api/faces/${a.id}/image`, undefined, member), 404);
  ok(await call("POST", "/api/faces/name", { face: a.id, name: "X" }, member), 404);
  assert.equal(ok(await call("GET", "/api/faces", undefined, member)).enabled, false);

  ok(await call("PUT", "/api/faces/settings", { enabled: false }));
  for (const t of ["faces", "face_scans", "face_people"]) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, 0, t);
  assert.equal(await drainFaces(), 0);
  void blue2;
});

test("someone taken out of a group can form a group of their own that you can name", async () => {
  ok(await call("PUT", "/api/faces/settings", { enabled: true }));
  await drainFaces();
  const all = ok(await call("GET", "/api/faces"));
  const row = ok(await call("GET", `/api/faces/list?cluster=${all.groups[0].cluster}`))[0];
  ok(await call("POST", `/api/faces/${row.id}/remove`, {}));
  // Een ander gezicht komt bij het losgehaalde gezicht: samen zijn ze een groep van twee.
  const other = db.prepare("SELECT id FROM faces WHERE id<>? AND cluster=?").get(row.id, all.groups[0].cluster) as { id: number };
  db.prepare("UPDATE faces SET cluster=(SELECT cluster FROM faces WHERE id=?) WHERE id=?").run(row.id, other.id);
  const own = (db.prepare("SELECT cluster FROM faces WHERE id=?").get(row.id) as { cluster: number }).cluster;
  assert.ok(ok(await call("GET", "/api/faces")).groups.some((g: any) => g.cluster === own));
  assert.equal(ok(await call("GET", `/api/faces/list?cluster=${own}`)).length, 2);
  ok(await call("POST", "/api/faces/name", { cluster: own, name: "Carla" }));
  ok(await call("PUT", "/api/faces/settings", { enabled: false }));
});

test("switching off while a photo is being looked at leaves nothing behind", async () => {
  await photo({ r: 210, g: 40, b: 10 });
  ok(await call("PUT", "/api/faces/settings", { enabled: false }));
  ok(await call("PUT", "/api/faces/settings", { enabled: true }));
  const { runtime } = await import("../src/cluster/runtime.js");
  const enabled = Object.getOwnPropertyDescriptor(runtime, "enabled"), wait = runtime.waitDurable;
  let switched = false;
  // Uitzetten precies terwijl de cloud wacht tot alles op de andere server staat.
  Object.defineProperty(runtime, "enabled", { value: true, configurable: true, writable: true });
  (runtime as any).waitDurable = async () => {
    if (!switched) { switched = true; eraseFaces(1); db.prepare("UPDATE face_users SET enabled=0").run(); }
    return true;
  };
  try { await drainFaces(1); } finally {
    if (enabled) Object.defineProperty(runtime, "enabled", enabled); else delete (runtime as any).enabled;
    runtime.waitDurable = wait;
  }
  assert.ok(switched);
  for (const t of ["faces", "face_scans"]) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, 0, t);
});

const models = Object.values(MODEL_FILES).every((f) => fs.existsSync(path.join(modelDir(), f)));
test("the real on-server models find and recognise a face", { skip: models ? false : "modellen niet opgehaald (node scripts/face-models.mjs)" }, async () => {
  // test/fixtures/astronaut.jpg: Eileen Collins, NASA (publiek domein), via scikit-image.
  const fixture = path.resolve("test/fixtures/astronaut.jpg");
  const flipped = path.join(tmp, "flipped.jpg");
  await sharp(fixture).flop().modulate({ brightness: 1.15 }).toFile(flipped);
  const [one] = await onnxEngine.analyze(fixture);
  const [two] = await onnxEngine.analyze(flipped);
  assert.ok(one && two, "gezicht gevonden");
  assert.equal((await onnxEngine.analyze(fixture)).length, 1);
  assert.ok(one.box[0] > 0.25 && one.box[0] < 0.5 && one.box[2] > 0.1, JSON.stringify(one.box));
  assert.ok(cosine(one.embedding, two.embedding) > 0.7);
  const blank = path.join(tmp, "blank.jpg");
  await sharp({ create: { width: 300, height: 200, channels: 3, background: "#8899aa" } }).jpeg().toFile(blank);
  assert.equal((await onnxEngine.analyze(blank)).length, 0);
});
