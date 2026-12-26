/** Een foto in Bestanden bekijken en bewerken, en een bewerkte foto als nieuwe foto bewaren. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-plaatjes-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "foto.test"; process.env.MAIL_FROM = "owner@foto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
// @ts-expect-error gewoon JavaScript, dezelfde code als in de browser
const { vindVlak } = await import("../web/features/scanbeeld.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, member: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const plaat = (soort: "png" | "jpeg" | "tiff") => sharp({ create: { width: 400, height: 200, channels: 3, background: "#d02020" } }).composite([{ input: { create: { width: 200, height: 200, channels: 3, background: "#2040d0" } }, left: 200, top: 0 }]).toFormat(soort).toBuffer();
async function zet(naam: string, buf: Buffer) {
  const g = "xgrensx", body = Buffer.concat([Buffer.from(`--${g}\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/octet-stream\r\n\r\n`), buf, Buffer.from(`\r\n--${g}--\r\n`)]);
  const r = await app.inject({ method: "POST", url: "/api/bestanden/upload", payload: body, headers: { authorization: `Bearer ${owner}`, "content-type": `multipart/form-data; boundary=${g}` } }); assert.equal(r.statusCode, 200, r.body); return r.json()[0].id as number;
}
const inhoud = async (id: number, naam: string) => (await call("GET", `/api/bestanden/${id}/inhoud/${encodeURIComponent(naam)}`)).rawPayload;

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  await call("POST", "/api/users", { name: "Member", localpart: "member", password: "member-password", invite: false }); member = (await call("POST", "/api/login", { user: "member", password: "member-password" })).json().token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een plaatje bewerken wordt een nieuwe versie; met zwart, of als het soort dat niet kan, een nieuw bestand", async () => {
  const id = await zet("Plan.png", await plaat("png")), beeld = await call("GET", `/api/bestanden/${id}/beeld`), basis = beeld.headers["x-versie"] as string; assert.equal((await sharp(beeld.rawPayload).metadata()).format, "webp"); assert.match(basis, /^[0-9a-f]{64}$/);
  assert.equal((await call("GET", `/api/bestanden/${id}/beeld`, undefined, member)).statusCode, 404); assert.equal((await call("POST", `/api/bestanden/${id}/foto`, { recept: { draai: 90 }, basis }, member)).statusCode, 404);
  assert.equal((await call("POST", `/api/bestanden/${id}/foto`, { recept: {}, basis })).statusCode, 400); assert.equal((await call("POST", `/api/bestanden/${id}/foto`, { recept: { draai: 90 }, basis: "0".repeat(64) })).statusCode, 409);
  const r = (await call("POST", `/api/bestanden/${id}/foto`, { recept: { draai: 90 }, basis })).json(); assert.deepEqual(r, { id, naam: "Plan.png", nieuw: false });
  const m = await sharp(await inhoud(id, "Plan.png")).metadata(); assert.deepEqual([m.width, m.height, m.format], [200, 400, "png"]);
  const nu = (await call("GET", `/api/bestanden/${id}/beeld`)).headers["x-versie"], z = (await call("POST", `/api/bestanden/${id}/foto`, { recept: { zwart: [[0, 0, 0.5, 0, 0.5, 0.5, 0, 0.5]] }, basis: nu })).json(); assert.equal(z.nieuw, true, JSON.stringify(z)); assert.equal(z.naam, "Plan (zwart gemaakt).png");
  const tif = await zet("Oud.tiff", await plaat("tiff")), t = (await call("POST", `/api/bestanden/${tif}/foto`, { recept: { draai: 180 }, basis: (await call("GET", `/api/bestanden/${tif}/beeld`)).headers["x-versie"] })).json(); assert.equal(t.naam, "Oud (bewerkt).jpg"); assert.equal(t.nieuw, true);
  assert.equal((await call("GET", `/api/bestanden/${await zet("Nep.png", Buffer.from("geen plaatje"))}/beeld`)).statusCode, 415); assert.equal((await call("GET", `/api/bestanden/${await zet("Brief.txt", Buffer.from("hallo"))}/beeld`)).statusCode, 400);
});

test("een bewerkte foto als nieuwe foto: de oude blijft, en datum en omschrijving gaan mee", async () => {
  const f = path.join(tmp, "foto.jpg"); fs.writeFileSync(f, await plaat("jpeg")); const { id } = await addPhotoFromFile(f, {}, { userId: 1 }); db.prepare("UPDATE photos SET taken_at=?, description='Aan zee' WHERE id=?").run(Date.UTC(2020, 5, 1), id);
  assert.equal((await call("POST", `/api/photos/${id}/kopie`, { draai: 90 }, member)).statusCode, 404);
  const r = await call("POST", `/api/photos/${id}/kopie`, { draai: 90 }); assert.equal(r.statusCode, 200, r.body); assert.notEqual(r.json().id, id);
  const rij = (n: number) => db.prepare("SELECT taken_at, description, width, height FROM photos WHERE id=?").get(n); assert.deepEqual({ ...(rij(r.json().id) as object) }, { taken_at: Date.UTC(2020, 5, 1), description: "Aan zee", width: 200, height: 400 }); assert.deepEqual([(rij(id) as any).width, (rij(id) as any).height], [400, 200]);
});

test("vindt een gekleurde kaart of kaft, ook als die geen wit papier is", () => {
  const w = 300, h = 400, data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(x > 60 && x < 240 && y > 80 && y < 330 ? [30, 90, 160, 255] : [190, 185, 175, 255], (y * w + x) * 4);
  const r = vindVlak({ data, width: w, height: h }); assert.equal(r.gevonden, true); for (const [i, [x, y]] of [[60, 80], [240, 80], [240, 330], [60, 330]].entries()) assert.ok(Math.hypot(r.hoeken[i][0] * w - x, r.hoeken[i][1] * h - y) < 9, `hoek ${i}: ${r.hoeken[i]}`);
});
