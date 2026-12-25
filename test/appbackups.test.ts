/** Back-ups van andere apps: in delen binnen, precies zo terug, 30 dagen terug te halen, en niemand anders kan erbij. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "appbackups-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { DEEL, purgeAppbackups } = await import("../src/appbackups/routes.js");
const { deleteUserData, storageUsage } = await import("../src/users.js");
const { zoek } = { zoek: (q: string) => call("GET", `/api/zoeken?q=${encodeURIComponent(q)}`) };

const DAG = 864e5;
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner, extra: Record<string, string> = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream", "x-sha256": crypto.createHash("sha256").update(payload).digest("hex") } : {}), ...extra } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const kop = (id: string, pad: string, grootte: number, token = owner) => call("PUT", `/api/appbackups/items/${id}`, { pad, grootte, gewijzigd: 1_700_000_000_000 }, token);
async function stuur(pad: string, data: Buffer, token = owner) {
  const id = crypto.randomUUID(); ok(await kop(id, pad, data.length, token));
  for (let n = 0; n * DEEL < data.length; n++) ok(await call("PUT", `/api/appbackups/items/${id}/delen/${n}`, data.subarray(n * DEEL, (n + 1) * DEEL), token));
  return id;
}
const map = async (pad: string, weg = false) => ok(await call("GET", `/api/appbackups/map?in=${encodeURIComponent(pad)}${weg ? "&weg=1" : ""}`));
const inhoud = (id: string, token = owner) => call("GET", `/api/appbackups/items/${id}/inhoud`, undefined, token);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een groot archief komt in delen binnen en precies zo terug, ook na een onderbreking", async () => {
  const data = Buffer.concat([Buffer.from("RTB1"), crypto.randomBytes(DEEL * 2 + 12345)]), id = crypto.randomUUID(), pad = "Pixel 8/Versleuteld/backup-2026-12-25_0330.rtb";
  ok(await kop(id, pad, data.length)); ok(await kop(id, pad, data.length)); // opnieuw sturen mag
  const deel = (n: number, d = data.subarray(n * DEEL, (n + 1) * DEEL), extra = {}) => call("PUT", `/api/appbackups/items/${id}/delen/${n}`, d, owner, extra);
  ok(await deel(1));
  assert.deepEqual(ok(await call("GET", "/api/appbackups/items")).items, [], "half binnen telt nog niet");
  ok(await inhoud(id), 409);
  ok(await deel(0, undefined, { "x-sha256": "0".repeat(64) }), 400); // onderweg beschadigd
  ok(await deel(2, data.subarray(0, 10)), 400); ok(await deel(3), 400);
  ok(await deel(1)); ok(await deel(0));
  const klaar = ok(await deel(2));
  assert.equal(klaar.klaar, true); assert.equal(klaar.dicht, true, "René Tools versleutelde dit zelf");
  const terug = await inhoud(id);
  assert.equal(terug.statusCode, 200); assert.ok(terug.rawPayload.equals(data)); assert.match(String(terug.headers["content-disposition"]), /^attachment/);
  ok(await deel(0, Buffer.concat([Buffer.from("X"), data.subarray(1, DEEL)])), 409); // wat klaar is verandert niet meer
  ok(await kop(id, pad, data.length + 1), 409);
  assert.equal(ok(await kop(id, "Pixel 8/Versleuteld/anders.rtb", data.length)).pad, "Pixel 8/Versleuteld/anders.rtb");
});

test("per telefoon en per map te bekijken, met een waarschuwing voor wat leesbaar is", async () => {
  await stuur("Oppo/SMS backup/sms.xml", Buffer.from("<smses>GEHEIMWOORD</smses>")); await stuur("Oppo/leeg.txt", Buffer.alloc(0)); await stuur("Oppo/WhatsApp backup/msgstore.db.crypt15", Buffer.from("x"));
  const t = ok(await call("GET", "/api/appbackups")).telefoons.find((x: any) => x.naam === "Oppo");
  assert.equal(t.aantal, 3); assert.equal(t.leesbaar, 2);
  const m = await map("Oppo");
  assert.deepEqual(m.mappen.map((x: any) => x.naam), ["SMS backup", "WhatsApp backup"]); assert.deepEqual(m.bestanden.map((x: any) => x.pad), ["Oppo/leeg.txt"]);
  assert.equal((await inhoud(m.bestanden[0].id)).rawPayload.length, 0);
  assert.ok(!(await zoek("GEHEIMWOORD")).body.includes("sms.xml"), "zoeken kijkt er niet in");
});

test("namen die buiten de eigen map zouden wijzen, worden geweigerd", async () => {
  for (const pad of ["los.txt", "Oppo/../x", "Oppo//x", "/Oppo/x", "Oppo/x\u0000", "Oppo/a\\b", "Oppo/ "]) ok(await kop(crypto.randomUUID(), pad, 1), 400);
});

test("een ander kan er niet bij", async () => {
  const id = await stuur("Pixel 8/Notities/notities.json", Buffer.from("{}"));
  ok(await inhoud(id, lid), 404); ok(await call("DELETE", `/api/appbackups/items/${id}`, undefined, lid), 404); ok(await kop(id, "Pixel 8/x", 2, lid), 409);
  assert.deepEqual(ok(await call("GET", "/api/appbackups", undefined, lid)).telefoons, []);
  assert.equal(ok(await call("POST", "/api/appbackups/wissen", { telefoon: "Pixel 8", alles: true }, lid)).aantal, 0);
  assert.equal((await inhoud(id)).statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: "/api/appbackups" })).statusCode, 401);
});

test("opgeruimd door de app: 30 dagen terug te halen, daarna echt weg", async () => {
  const data = crypto.randomBytes(500), id = await stuur("Moto/a.bin", data), sha = crypto.createHash("sha256").update(data).digest("hex"), schijf = path.join(tmp, "files", sha.slice(0, 2), sha);
  ok(await call("DELETE", `/api/appbackups/items/${id}`)); assert.equal((await map("Moto")).totaal, 0); assert.equal((await map("Moto", true)).totaal, 1);
  purgeAppbackups(Date.now() + 29 * DAG);
  ok(await call("POST", `/api/appbackups/items/${id}/terugzetten`)); assert.equal((await map("Moto")).totaal, 1);
  ok(await call("DELETE", `/api/appbackups/items/${id}`)); purgeAppbackups(Date.now() + 31 * DAG);
  assert.equal((await map("Moto", true)).totaal, 0); assert.ok(!fs.existsSync(schijf));
});

test("telt mee voor de ruimte, gaat mee in de export en verdwijnt met de persoon", async () => {
  const data = crypto.randomBytes(DEEL + 7), voor = storageUsage().get(lidId)?.total ?? 0;
  await stuur("Lid-telefoon/Versleuteld/groot.rtb", data, lid);
  assert.equal(storageUsage().get(lidId)!.total - voor, data.length);
  const zip = await call("GET", "/api/export/download", undefined, lid), f = path.join(tmp, "export.zip"); assert.equal(zip.statusCode, 200); fs.writeFileSync(f, zip.rawPayload);
  assert.ok(execFileSync("unzip", ["-p", f, "back-ups-van-apps/Lid-telefoon/Versleuteld/groot.rtb"], { maxBuffer: 1 << 28 }).equals(data));
  deleteUserData(lidId);
  assert.equal(db.prepare("SELECT COUNT(*) FROM appbackup_delen WHERE user_id = ?").pluck().get(lidId), 0);
  const sha = crypto.createHash("sha256").update(data.subarray(0, DEEL)).digest("hex"); assert.ok(!fs.existsSync(path.join(tmp, "files", sha.slice(0, 2), sha)));
});
