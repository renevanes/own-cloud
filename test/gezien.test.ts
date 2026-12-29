/** Wie een gedeeld bestand opende (src/bestanden/gezien.ts): alleen de eigenaar ziet het, en wie opent weet ervan. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gezien-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { addFile, createFolder, uploadDir } = await import("../src/bestanden/store.js");
const { gezien, ruimGezien, GEZIEN_FEATURE } = await import("../src/bestanden/gezien.js");
const { deleteUserData } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", kim = "", kimId = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.headers["content-type"]?.toString().includes("json") ? r.json() : r.body; };
const bestand = (naam: string, map: number | null = null, owner = 1) => { const p = path.join(uploadDir(), crypto.randomUUID()); fs.writeFileSync(p, naam); return addFile(p, { owner, parent: map, name: naam, size: naam.length, sha256: crypto.createHash("sha256").update(naam).digest("hex") }).file.id; };
const wie = async (id: number, token = eigenaar) => (await doe("GET", `/api/bestanden/${id}/gezien`, undefined, token)).items.map((x: any) => `${x.hoe}:${x.naam}:${x.ding ?? ""}:${x.keer}:${x.opgehaald}`);
const inhoud = (id: number, token: string, q = "") => call("GET", `/api/bestanden/${id}/inhoud/x${q}`, undefined, token);
const later = (ms: number) => db.prepare("UPDATE bestand_gezien SET laatst = laatst - ?").run(ms);

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); eigenaar = createToken();
  kimId = (await doe("POST", "/api/users", { name: "Kim", localpart: "kim", password: "kim-wachtwoord-1", invite: false })).user.id; kim = (await doe("POST", "/api/login", { user: "kim", password: "kim-wachtwoord-1" })).token;
  await doe("POST", "/api/security/file-links", { open: true, password: "wachtwoord-lang-genoeg" });
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("iemand in je cloud: bekeken en gedownload, per persoon, en alleen de eigenaar ziet het", async () => {
  const map = createFolder(1, null, "Samen").id, cv = bestand("cv.txt", map), plan = bestand("plan.txt", map);
  const s = await doe("POST", "/api/sharing", { kind: "file", resourceId: map, member: "kim", role: "read" }); await doe("POST", `/api/sharing/${s.id}/respond`, { accept: true }, kim);
  assert.equal((await doe("GET", `/api/bestanden?map=${map}`, undefined, kim)).van.ziet, true, "Kim krijgt het te horen");
  assert.equal((await inhoud(cv, eigenaar)).statusCode, 200); assert.deepEqual(await wie(cv), [], "je eigen bezoek telt niet");
  for (let i = 0; i < 5; i++) assert.equal((await inhoud(cv, kim)).statusCode, 200);
  assert.deepEqual(await wie(cv), ["mens:Kim::1:0"], "kort na elkaar is één keer");
  await inhoud(cv, kim, "?download=1"); assert.deepEqual(await wie(cv), ["mens:Kim::1:1"]);
  later(11 * 60_000); await inhoud(cv, kim); assert.deepEqual(await wie(cv), ["mens:Kim::2:1"]);
  await inhoud(plan, kim); assert.deepEqual((await wie(map)).sort(), ["mens:Kim:cv.txt:2:1", "mens:Kim:plan.txt:1:0"]);
  assert.equal((await call("GET", `/api/bestanden/${map}/zip`, undefined, kim)).statusCode, 200); assert.ok((await wie(plan)).includes("mens:Kim:Samen:0:1"), "de hele map gedownload is ook dit bestand");
  assert.equal((await call("GET", `/api/bestanden/${cv}/gezien`, undefined, kim)).statusCode, 404); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort LIKE '%gezien%'").pluck().get(), 0);
});

test("wat de virusscanner op slot zette, ging niet open en staat er dus niet bij", async () => {
  const { blobSlot } = await import("../src/blobs.js"), vast = bestand("besmet.txt"), was = blobSlot.waarom, pad = db.prepare("SELECT path FROM files WHERE id=?").pluck().get(vast);
  const s = await doe("POST", "/api/sharing", { kind: "file", resourceId: vast, member: "kim", role: "read" }); await doe("POST", `/api/sharing/${s.id}/respond`, { accept: true }, kim);
  blobSlot.waarom = (p) => (p === pad ? "Het staat op slot" : null);
  try { assert.equal((await inhoud(vast, kim)).statusCode, 423); assert.deepEqual(await wie(vast), []); } finally { blobSlot.waarom = was; }
  assert.equal((await inhoud(vast, kim)).statusCode, 200); assert.deepEqual(await wie(vast), ["mens:Kim::1:0"]);
});

test("met een link: welke link het was, niet wie; het staat op de pagina, en het blijft na intrekken", async () => {
  const map = createFolder(1, null, "Jaarstukken").id, f = bestand("balans.txt", map), bezoek = (url: string, token = "") => call("GET", url, undefined, token);
  const een = await doe("POST", `/api/bestanden/${map}/links`, { voor: " De boekhouder " }), twee = await doe("POST", `/api/bestanden/${map}/links`, {}), pad = (l: any) => new URL(l.url).pathname;
  const p = await bezoek(pad(een)); assert.match(p.body, /Wie dit met je deelt, ziet dat en wanneer je het opent/); assert.ok(!p.body.includes("boekhouder"), "voor wie de link is staat er niet");
  await bezoek(`${pad(een)}/${f}/inhoud/x?download=1`); await bezoek(`${pad(twee)}/${f}/inhoud/x`); await bezoek(`${pad(twee)}/${f}/inhoud/x`, eigenaar);
  assert.deepEqual((await wie(f)).sort(), ["link:::1:0", "link:De boekhouder::0:1"]);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM bestand_gezien").all()).includes("127.0.0.1"), "geen internetadres");
  const { links } = await doe("GET", `/api/bestanden/${map}/delen`); assert.deepEqual(links.map((l: any) => l.voor), ["De boekhouder", ""]);
  await doe("DELETE", `/api/bestanden/${map}/links/${een.id}`); ruimGezien(); assert.ok((await wie(f)).includes("link:De boekhouder::0:1")); assert.equal(db.prepare("SELECT COUNT(*) FROM link_voor").pluck().get(), 0);
});

test("uitzetten, opruimen, en weg als iemand weggaat", async () => {
  const f = bestand("los.txt"), nog = bestand("nog.txt"), aantal = () => db.prepare("SELECT COUNT(*) FROM bestand_gezien WHERE file_id IN (?,?)").pluck().get(f, nog);
  gezien({ id: f, user_id: 1 }, { mens: kimId }, false, Date.now() - 100 * 864e5); assert.equal((await wie(f)).length, 1); ruimGezien(); assert.deepEqual(await wie(f), [], "na negentig dagen is het weg");
  await doe("PUT", "/api/beleid", { id: "gezien-bijhouden", stand: "verplicht", waarde: false }); gezien({ id: f, user_id: 1 }, { mens: kimId }); assert.equal(aantal(), 0); assert.equal((await doe("GET", `/api/bestanden/${f}/gezien`)).aan, false);
  await doe("PUT", "/api/beleid", { id: "gezien-bijhouden", stand: "verplicht", waarde: true });
  // Draait een andere server nog de vorige versie, dan houdt je cloud nog niets bij, en het bestand komt gewoon.
  const was = runtime.featureMissing; runtime.featureMissing = (n: string) => n === GEZIEN_FEATURE; try { gezien({ id: f, user_id: 1 }, { mens: kimId }); assert.equal(aantal(), 0); assert.deepEqual(await wie(f), []); } finally { runtime.featureMissing = was; }
  gezien({ id: f, user_id: 1 }, { mens: kimId }); gezien({ id: nog, user_id: 1 }, { klant: "p1", naam: "Bakkerij" }, true); assert.deepEqual(await wie(nog), ["klant:Bakkerij::0:1"]);
  deleteUserData(kimId); assert.equal(aantal(), 1, "wat Kim opende gaat met Kim mee");
});
