/** Regels per laag met een echte instelling (delen naar buiten), en iemand toevoegen met rol, groepen en ruimte in één keer. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-regels-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "regels.test"; process.env.MAIL_FROM = "owner@regels.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setLinks } = await import("../src/bestanden/linkslot.js");
const { createFolder } = await import("../src/bestanden/store.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string, extra = {}) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password`, ...extra })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); setLinks(true); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("iemand toevoegen kan met rol, groep en ruimte in één keer, en klopt er iets niet dan komt er niemand bij", async () => {
  const g = ok(await call("POST", "/api/groepen", { naam: "Team", leden: [{ id: 1, beheer: true }], delen: ["calendar"] })).id;
  const [id, token] = await add("Sanne", { rol: "betaler", groepen: [g, g], ruimte: 5e9 });
  const u = ok(await call("GET", "/api/users")).users.find((x: any) => x.id === id); assert.equal(u.rol, "betaler"); assert.equal(u.limit, 5e9);
  const mij = ok(await call("GET", "/api/me", undefined, token)).user; assert.deepEqual(mij.groepen.map((x: any) => x.naam), ["Team"]); assert.equal(mij.costs, true); assert.equal(mij.regels, true, "een ander kiest zelf of hij laat zien wanneer hij bezet is");
  assert.ok(ok(await call("GET", "/api/calendars", undefined, token)).some((c: any) => c.name === "Team"));
  const n = ok(await call("GET", "/api/users")).count;
  for (const fout of [{ rol: "baas" }, { groepen: [999] }, { groepen: [id] }, { ruimte: 0 }]) ok(await call("POST", "/api/users", { name: "Tim", localpart: "tim", password: "Tim-password", ...fout }), 400);
  assert.equal(ok(await call("GET", "/api/users")).count, n);
});

test("een regel over delen naar buiten geldt meteen, ook voor links die er al zijn", async () => {
  const [timId, tim] = await add("Tim"), g = ok(await call("GET", "/api/groepen")).groepen[0].id;
  const map = createFolder(timId, null, "Foto's").id, url = new URL(ok(await call("POST", `/api/bestanden/${map}/links`, {}, tim)).url).pathname;
  const pagina = ok(await call("POST", "/api/boeken", { titel: "Bellen" }, tim)), opent = async (pad: string) => (await call("GET", pad, undefined, "")).statusCode;
  assert.equal(await opent(url), 200); assert.equal(await opent(new URL(pagina.url).pathname), 200);
  const zet = (stand: string, waarde?: boolean, waar = "/api/beleid", token = owner) => call("PUT", waar, { id: "delen-buiten", stand, ...(waarde === undefined ? {} : { waarde }) }, token);
  ok(await zet("verplicht", false, "/api/beleid", tim), 403); ok(await zet("verplicht"), 400); ok(await zet("verplicht", false));
  assert.equal(await opent(url), 404); assert.equal(await opent(new URL(pagina.url).pathname), 404);
  ok(await call("POST", `/api/bestanden/${map}/links`, {}, tim), 403); ok(await call("POST", "/api/boeken", { titel: "Nog een" }, tim), 403);
  let s = ok(await call("GET", `/api/bestanden/${map}/delen`, undefined, tim)); assert.equal(s.linksAan, false); assert.equal(s.linksRegel, true); assert.equal(s.links.length, 1);
  const mij = ok(await call("GET", "/api/beleid/mij", undefined, tim)).instellingen; assert.equal(mij.find((i: any) => i.id === "delen-buiten").laag, "cloud"); assert.equal(ok(await call("GET", "/api/me", undefined, tim)).user.regels, true);

  // De cloud laat afwijken toe: dan mag een groep het wel. Een gewoon lid gaat daar niet over.
  const groep = `/api/groepen/${g}/beleid`; ok(await zet("verplicht", true, groep), 403); ok(await zet("voor", false)); assert.equal(await opent(url), 404);
  ok(await call("GET", groep, undefined, tim), 403); ok(await zet("verplicht", true, "/api/groepen/999/beleid"), 404);
  ok(await call("PATCH", `/api/groepen/${g}`, { leden: [{ id: 1, beheer: true }, { id: timId }] })); ok(await zet("verplicht", true, groep, tim), 403);
  assert.equal(ok(await zet("verplicht", true, groep)).instellingen.find((i: any) => i.id === "delen-buiten").groep.waarde, true); assert.equal(await opent(url), 200);
  ok(await zet("vrij", undefined, groep)); assert.equal(await opent(url), 404); ok(await zet("vrij")); assert.equal(await opent(url), 200);
  s = ok(await call("GET", `/api/bestanden/${map}/delen`, undefined, tim)); assert.equal(s.linksRegel, false);
  const log = ok(await call("GET", "/api/logboek?aantal=50")).regels; assert.ok(log.some((r: any) => r.soort === "regel"));
});
