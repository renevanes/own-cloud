/** Een groep die een lid zelf maakt is om samen te delen. Beslissen over mensen (verlof, onkosten, regels, afspraken met een kind) hoort bij een groep van de eigenaar. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "groep-beslist-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "samen.test", MAIL_FROM: "rene@samen.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting } = await import("../src/db.js");
const { geldt } = await import("../src/beleid/index.js");
const { groepBeslist } = await import("../src/groepen/index.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { eerderRonde } = await import("../src/groepen/eerder.js");
const { regelsVan, oudersVan } = await import("../src/gezin/stil.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", tim = "", timId = 0, eva = "", evaId = 0, noor = "", noorId = 0, sam = "", samId = 0, eigen = 0, gezin = 0;
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = async (method: string, url: string, payload?: unknown, token = baas, code = 200) => { const r = await call(method, url, payload, token); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.headers["content-type"]?.toString().includes("json") ? r.json() : r.body; };
const add = async (naam: string): Promise<[number, string]> => { const l = naam.toLowerCase(), password = `${l}-wachtwoord-1`; const id = (await ok("POST", "/api/users", { name: naam, localpart: l, password, invite: false })).user.id; return [id, (await ok("POST", "/api/login", { user: l, password })).token]; };
const verlof = (token: string, soort = "verlof", dag = "2031-03-10") => ok("POST", "/api/team/verlof", { soort, van: dag, tot: dag }, token);
const mijnGroep = async (id: number, token: string) => (await ok("GET", "/api/groepen", undefined, token)).groepen.find((g: any) => g.id === id);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken();
  [timId, tim] = await add("Tim"); [evaId, eva] = await add("Eva"); [noorId, noor] = await add("Noor"); [samId, sam] = await add("Sam");
  await ok("PUT", "/api/gebruik", { soort: "bedrijf", onderdelen: { thuis: true, rooster: true, team: true, onkosten: true } });
  eigen = (await ok("POST", "/api/groepen", { naam: "Vrienden", soort: "team", leden: [{ id: 1 }, { id: evaId }], delen: ["calendar", "tasklist"] }, tim)).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("samen delen werkt meteen in een groep die je zelf maakt", async () => {
  const g = await mijnGroep(eigen, tim); assert.deepEqual([g.beheer, g.beslist, g.leden.length], [true, false, 3]);
  await ok("POST", "/api/taken", { titel: "Taart", lijst: g.delen.tasklist }, eva);
  await ok("PATCH", `/api/groepen/${eigen}`, { naam: "Vriendenclub" }, tim);
});

test("wie een groep zelf maakt, beslist niet over het verlof en de onkosten van wie erin zit", async () => {
  const a = await verlof(eva), z = await verlof(eva, "ziek", "2031-04-10"), { id } = await ok("POST", "/api/onkosten", { soort: "zonder" }, eva);
  await ok("POST", `/api/onkosten/${id}/indienen`, { winkel: "Bakker", datum: "2026-03-10", bedrag: 1250, omschrijving: "Broodjes", categorie: "eten" }, eva);
  const t = await ok("GET", "/api/team", undefined, tim); assert.equal(t.leidt, false);
  assert.deepEqual((await ok("GET", "/api/team/afwezig?van=2031-03-01&tot=2031-04-30", undefined, tim)).items.map((x: any) => x.soort), [undefined], "alleen wie er goedgekeurd niet is, zonder waarom");
  assert.deepEqual((await ok("GET", "/api/team/verlof?jaar=2031", undefined, tim)).beslissen, []);
  await ok("POST", `/api/team/verlof/${a.id}/besluit`, { goed: true }, tim, 404); await ok("GET", "/api/team/verlof/tegoed?jaar=2031", undefined, tim, 403);
  await ok("PUT", "/api/team/verlof/tegoed", { wie: 1, jaar: 2031, dagen: 1 }, tim, 403); await ok("POST", "/api/team/lijstjes", { soort: "uit", naam: "Eva", dag: "2031-03-10" }, tim, 403);
  await ok("GET", `/api/onkosten/${id}`, undefined, tim, 404); await ok("POST", `/api/onkosten/${id}/besluit`, { goed: true }, tim, 404); assert.deepEqual((await ok("GET", "/api/onkosten/beslissen", undefined, tim)).items, []);
  const vraag = (wie: number) => db.prepare("SELECT COUNT(*) FROM meldingen WHERE user_id=? AND soort IN ('team.verlofvraag','team.onkostenvraag')").pluck().get(wie); assert.equal(vraag(timId), 0); assert.ok(Number(vraag(1)) > 0, "de eigenaar krijgt de vraag");
  // Ook het rooster van zo'n groep niet: daar staat verlof en ziekte in.
  await ok("GET", `/api/rooster/plan?rooster=${eigen}&week=2031-04-07`, undefined, tim, 403); assert.ok(!(await call("GET", `/api/rooster/uren?rooster=${eigen}&maand=2031-04`, undefined, tim)).body.includes("Eva")); assert.ok(z.id);
});

test("en zet geen regels voor wie erin zit", async () => {
  await ok("PUT", `/api/groepen/${eigen}/beleid`, { id: "delen-buiten", stand: "verplicht", waarde: false }, tim, 403); await ok("GET", `/api/groepen/${eigen}/beleid`, undefined, tim, 403);
  assert.ok(!(await ok("GET", "/api/inrichten", undefined, tim)).stappen.some((s: any) => s.waar === "groep"));
  // Ook de eigenaar zet dat eerst aan: anders staan er regels die nergens gelden.
  await ok("PUT", `/api/groepen/${eigen}/beleid`, { id: "delen-buiten", stand: "verplicht", waarde: false }, baas, 403);
});

test("de eigenaar kan de beheerder laten beslissen, en het weer stoppen", async () => {
  await ok("PATCH", `/api/groepen/${eigen}`, { beslist: true }, tim, 403);
  await ok("PATCH", `/api/groepen/${eigen}`, { beslist: true }); assert.equal((await mijnGroep(eigen, tim)).beslist, true);
  await ok("PUT", `/api/groepen/${eigen}/beleid`, { id: "delen-buiten", stand: "verplicht", waarde: false }, tim); assert.equal(geldt("delen-buiten", evaId).waarde, false);
  assert.equal((await ok("GET", "/api/team", undefined, tim)).leidt, true); assert.equal((await ok("GET", "/api/team/verlof?jaar=2031", undefined, tim)).beslissen.length, 1); await ok("GET", `/api/groepen/${eigen}/beleid`, undefined, tim);
  await ok("PATCH", `/api/groepen/${eigen}`, { beslist: false }); assert.equal(geldt("delen-buiten", evaId).waarde, true); assert.equal((await ok("GET", "/api/team", undefined, tim)).leidt, false);
  // Een groep van de eigenaar werkt zoals altijd.
  const { id } = await ok("POST", "/api/groepen", { naam: "Verkoop", leden: [{ id: timId, beheer: true }, { id: evaId }] }); assert.equal((await mijnGroep(id, tim)).beslist, true); assert.equal((await ok("GET", "/api/team", undefined, tim)).leidt, true);
  await ok("DELETE", `/api/groepen/${id}`, { confirm: "Verkoop" }); await ok("DELETE", `/api/groepen/${eigen}`, { confirm: "Vriendenclub" }); assert.ok(!getSetting(`groep-beslist:${eigen}`));
});

test("groepen die leden al eerder maakten, vallen er ook onder", async () => {
  const { id } = await ok("POST", "/api/groepen", { naam: "Eerder", leden: [{ id: evaId }] }, tim), { id: van } = await ok("POST", "/api/groepen", { naam: "Van de eigenaar", leden: [{ id: timId, beheer: true }] });
  db.prepare("DELETE FROM settings WHERE key LIKE 'groep-beslist:%'").run(); assert.equal(groepBeslist(id), true);
  runtime.isLeader = () => false; eerderRonde(); assert.equal(groepBeslist(id), true, "een reserve schrijft niets"); runtime.isLeader = () => true;
  eerderRonde(); assert.deepEqual([groepBeslist(id), groepBeslist(van)], [false, true]);
  await ok("PATCH", `/api/groepen/${id}`, { beslist: true }); eerderRonde(); assert.equal(groepBeslist(id), true, "wat de eigenaar koos blijft");
  await ok("DELETE", `/api/groepen/${id}`, { confirm: "Eerder" }); await ok("DELETE", `/api/groepen/${van}`, { confirm: "Van de eigenaar" });
});

test("een gezin dat iemand zelf maakt verandert niets aan de afspraken van een kind", async () => {
  gezin = (await ok("POST", "/api/groepen", { naam: "Thuis", soort: "gezin", leden: [{ id: 1, beheer: true }, { id: evaId, beheer: true }, { id: noorId }, { id: samId }] })).id;
  for (const k of [noorId, samId]) await ok("PUT", `/api/gezin/leden/${k}/afspraken`, { niveau: "jong", mail: "goed" });
  const maak = async (token: string, leden: object[]) => (await ok("POST", "/api/groepen", { naam: "Mijn gezin", soort: "gezin", leden }, token)).id as number;
  for (const [wie, token] of [[timId, tim], [samId, sam]] as const) {
    const g = await maak(token, [{ id: noorId }]), q = `?gezin=${g}`;
    await ok("GET", `/api/toestellen/${noorId}`, undefined, token, 404); await ok("POST", "/api/toestellen/dicht", { persoon: noorId, kwijt: true }, token, 404);
    assert.ok(!oudersVan(noorId).includes(wie)); const l = (await ok("GET", `/api/gezin/leden${q}`, undefined, token)).leden.find((x: any) => x.id === noorId); assert.deepEqual([l.afspraken, l.vragen], [undefined, undefined]);
    await ok("GET", `/api/gezin/leden/${noorId}/adressen${q}`, undefined, token, 403); await ok("POST", `/api/gezin/leden/${noorId}/adressen${q}`, { adres: "x@buiten.test" }, token, 403);
    await ok("PUT", `/api/gezin/leden/${noorId}/afspraken${q}`, { niveau: "opgroeiend", mail: "iedereen", buiten: "mag" }, token, 403); await ok("DELETE", `/api/gezin/leden/${noorId}/afspraken${q}`, undefined, token, 403);
    assert.equal(regelsVan(noorId)?.niveau, "jong"); assert.equal((await ok("GET", "/api/me", undefined, token)).user?.kinderen, undefined);
    await ok("DELETE", `/api/groepen/${g}`, { confirm: "Mijn gezin" });
  }
  // Mailen met iemand van buiten het gezin blijft een vraag aan de ouders, ook als je samen in zo'n groep zit.
  const g = await maak(noor, [{ id: timId }]); await ok("POST", "/api/mail/send", { to: ["tim@samen.test"], subject: "Hoi", text: "Hoi" }, noor, 403); assert.equal(regelsVan(noorId)?.mail, "goed"); await ok("DELETE", `/api/groepen/${g}`, { confirm: "Mijn gezin" });
});

test("een kind met afspraken komt alleen door een eigen ouder of de eigenaar in nog een gezin", async () => {
  const ander = (await ok("POST", "/api/groepen", { naam: "Buren", soort: "gezin", leden: [{ id: timId, beheer: true }] })).id, zet = (leden: object[], token = tim, code = 200, extra = {}) => ok("PATCH", `/api/groepen/${ander}`, { leden, ...extra }, token, code);
  await zet([{ id: timId, beheer: true }, { id: noorId }], tim, 403); await ok("POST", `/api/groepen/${ander}/leden`, { id: noorId }, tim, 403); assert.ok(!oudersVan(noorId).includes(timId));
  // Ook niet met een omweg: eerst een gewone groep en daarna een gezin.
  await ok("PATCH", `/api/groepen/${ander}`, { soort: "groep" }, tim); await zet([{ id: timId, beheer: true }, { id: noorId }]); await ok("PATCH", `/api/groepen/${ander}`, { soort: "gezin" }, tim, 403); await zet([{ id: timId, beheer: true }]); await ok("PATCH", `/api/groepen/${ander}`, { soort: "gezin" }, tim);
  await zet([{ id: timId, beheer: true }, { id: evaId, beheer: true }]); await zet([{ id: timId, beheer: true }, { id: evaId, beheer: true }, { id: noorId }], eva); assert.ok(oudersVan(noorId).includes(timId), "een ouder mag het wel");
  await zet([{ id: timId, beheer: true }, { id: noorId }], tim); assert.ok(gezin);
});
