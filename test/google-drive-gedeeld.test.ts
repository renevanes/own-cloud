/** Google Drive bijhouden door mappen te delen met het leesadres van je cloud: niet inloggen, en alleen wat het goede account deelt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepDrive, sleutelbestand } from "./helpers/google-drive.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gdeel-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { GOOGLE } = await import("../src/gdrive/google.js");
const { gdriveRonde } = await import("../src/gdrive/index.js");

let app: Awaited<ReturnType<typeof buildApp>>, g: Awaited<ReturnType<typeof nepDrive>>, token = "", id = "";
const sleutel = JSON.stringify(JSON.parse(sleutelbestand()));
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = async () => (await doe("GET", "/api/gdrive")).bronnen.find((b: { id: string }) => b.id === id);
const ronde = async () => { db.prepare("UPDATE gdrive_bron SET gekeken = CASE WHEN fase = 'bij' THEN 1 ELSE gekeken END, wacht = 0").run(); for (let i = 0; i < 3; i++) await gdriveRonde(); };
const hier = () => (db.prepare("WITH RECURSIVE b(id, pad, map) AS (SELECT id, name, is_folder FROM files WHERE parent_id IS NULL AND deleted_at IS NULL UNION ALL SELECT f.id, b.pad || '/' || f.name, f.is_folder FROM files f JOIN b ON f.parent_id = b.id WHERE f.deleted_at IS NULL) SELECT pad FROM b WHERE map = 0 ORDER BY pad").pluck().all() as string[]);

before(async () => {
  g = await nepDrive(2); Object.assign(GOOGLE, { token: `${g.basis}/token`, basis: g.basis }); lokaalVoorTests(true); app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  g.map("huis", "Huis"); g.map("tuin", "Tuin", "huis"); g.map("diep", "Diep", "tuin"); g.map("prive", "Privé"); g.map("vreemd", "Vreemd");
  for (const [n, in_] of [["hypotheek", "huis"], ["verzekering", "huis"], ["planten", "tuin"], ["zaden", "tuin"], ["wortels", "diep"], ["dagboek", "prive"], ["reclame", "vreemd"], ["los", "wortel"]]) g.zet(n, { name: `${n}.txt`, data: n, in: in_ });
});
after(async () => { lokaalVoorTests(false); await app.close(); g.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("koppelen met het sleutelbestand: alleen leesrechten, en de sleutel komt nooit terug", async () => {
  assert.match((await doe("POST", "/api/koppelingen", { dienst: "google-drive-gedeeld", velden: { wie: "ik@voorbeeld.test", sleutel: "{}" } }, 400)).error, /geen sleutelbestand/);
  await doe("POST", "/api/koppelingen", { dienst: "google-drive-gedeeld", velden: { wie: "ik", sleutel } }, 400); await doe("POST", "/api/koppelingen", { dienst: "google-drive-gedeeld", gedeeld: true, velden: { wie: "ik@voorbeeld.test", sleutel } }, 400);
  const k = await doe("POST", "/api/koppelingen", { dienst: "google-drive-gedeeld", velden: { wie: "ik@voorbeeld.test", sleutel } }); id = k.id;
  assert.equal(k.naam, "Google Drive, ik@voorbeeld.test"); assert.equal(g.staat.scope, "https://www.googleapis.com/auth/drive.readonly");
  assert.doesNotMatch(JSON.stringify([k, await doe("GET", "/api/koppelingen"), await doe("GET", "/api/gdrive")]), /PRIVATE KEY/);
  await ronde(); const b = await stand(); assert.deepEqual([b.deelAdres, b.gelezen, b.mapnaam, b.fout], ["lezer@proef.iam.gserviceaccount.com", 0, "Google Drive", null]);
});

test("wat gedeeld is komt mee, met alles wat eronder zit; wat een ander deelt niet", async () => {
  g.deel("huis"); g.deel("tuin"); g.deel("los"); g.deel("vreemd", "iemand@elders.test"); await doe("POST", `/api/gdrive/${id}/nu`); await ronde();
  const { mappen } = await doe("GET", `/api/gdrive/${id}/mappen`); assert.deepEqual(mappen.map((m: { naam: string }) => m.naam), ["Huis"]); assert.deepEqual((await doe("GET", `/api/gdrive/${id}/mappen?in=huis`)).mappen.map((m: { naam: string }) => m.naam), ["Tuin"]);
  assert.equal((await stand()).aantal, 6); await doe("PUT", `/api/gdrive/${id}`, { aan: true }); await ronde();
  assert.deepEqual(hier(), ["Google Drive/Huis/Tuin/Diep/wortels.txt", "Google Drive/Huis/Tuin/planten.txt", "Google Drive/Huis/Tuin/zaden.txt", "Google Drive/Huis/hypotheek.txt", "Google Drive/Huis/verzekering.txt", "Google Drive/los.txt"]);
  assert.equal(g.staat.anders, 0, "bij Google verandert niets");
});

test("daarna komt vanzelf mee wat verandert, wat je erbij deelt, en blijft staan wat je niet meer deelt", async () => {
  g.zet("nieuw", { name: "nieuw.txt", data: "nieuw", in: "diep" }); g.deel("prive"); g.map("vreemd2", "Vreemd 2"); g.deel("vreemd2", "iemand@elders.test"); g.zet("spam", { name: "spam.txt", data: "spam", in: "vreemd2" }); await ronde();
  assert.ok(hier().includes("Google Drive/Huis/Tuin/Diep/nieuw.txt")); assert.ok(hier().includes("Google Drive/Privé/dagboek.txt")); assert.ok(!hier().some((p) => /spam|reclame/.test(p)));
  const n = hier().length; g.deel("prive", null); await ronde(); assert.equal(hier().length, n); assert.equal((await stand()).fout, null);
});

test("ingetrokken sleutel: een melding, en met een nieuwe gaat het verder", async () => {
  g.staat.toegang.clear(); g.staat.sleutelGeldt = false; g.zet("los", { data: "anders" }); await ronde(); assert.equal((await stand()).opnieuwAanmelden, true);
  g.staat.sleutelGeldt = true; await doe("PATCH", `/api/koppelingen/${id}`, { velden: { wie: "ik@voorbeeld.test", sleutel: JSON.stringify({ ...JSON.parse(sleutel), nieuw: 1 }) } }); await ronde(); assert.equal((await stand()).opnieuwAanmelden, false);
  await doe("DELETE", `/api/koppelingen/${id}`); assert.equal((await doe("GET", "/api/gdrive")).bronnen.length, 0); assert.ok(hier().length > 6);
});
