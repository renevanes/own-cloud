/** Gezin: de week van iedereen, boodschappen, eten, klusjes, zakgeld en het prikbord, en wie wat mag. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "thuis-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { lees, aantalTekst } = await import("../src/gezin/boodschappen.js");
const { gangVan } = await import("../src/gezin/gangen.js");
const { nodigVoor, uitPagina } = await import("../src/gezin/eten.js");
const { beurtVan, zakgeldRonde } = await import("../src/gezin/klusjes.js");
const { dagVan, maandag, plus, weekdag } = await import("../src/gezin/basis.js");
const { begin, voorWie } = await import("../src/gezin/week.js");
const { standVan } = await import("../src/stand.js");

const TABELLEN = ["boodschappen", "boodschap_eerder", "recepten", "weekmenu", "klusjes", "klus_gedaan", "zakgeld", "zakgeld_vast", "prikbord", "gezin_gegevens"];
let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", noor = "", noorId = 0, buur = "", groep = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar, code = 200) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const persoon = async (naam: string): Promise<[number, string]> => { const l = naam.toLowerCase(); const id = (await doe("POST", "/api/users", { name: naam, localpart: l, password: `${l}-wachtwoord-1`, invite: false })).user.id; return [id, (await doe("POST", "/api/login", { user: l, password: `${l}-wachtwoord-1` })).token]; };
const vandaag = dagVan();
const meldingen = (wie: number) => db.prepare("SELECT soort FROM meldingen WHERE user_id=?").pluck().all(wie) as string[];

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await doe("PUT", "/api/gebruik", { soort: "gezin" });
  [noorId, noor] = await persoon("Noor"); buur = (await persoon("Buur"))[1];
  groep = (await doe("POST", "/api/groepen", { naam: "Thuis", soort: "gezin", leden: [{ id: 1, beheer: true }, { id: noorId }], delen: ["calendar"] })).id;
});
beforeEach(() => { for (const t of [...TABELLEN, "events", "meldingen"]) db.prepare(`DELETE FROM ${t}`).run(); db.prepare("DELETE FROM settings WHERE key LIKE 'gezin:%'").run(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wie niet in een gezin zit, ziet en doet niets", async () => {
  assert.deepEqual(await doe("GET", "/api/gezin", undefined, buur), { gezin: null });
  await doe("GET", "/api/gezin/boodschappen", undefined, buur, 404);
  await doe("POST", "/api/gezin/boodschappen", { tekst: "melk" }, buur, 404);
  await doe("GET", `/api/gezin/zakgeld?gezin=${groep}`, undefined, buur, 404);
  assert.equal((await call("GET", "/api/gezin", undefined, "")).statusCode, 401);
  await doe("PUT", "/api/gebruik", { onderdelen: { thuis: false } }); await doe("GET", "/api/gezin", undefined, noor, 404);
  await doe("PUT", "/api/gebruik", { onderdelen: { thuis: true } });
});

test("boodschappen lezen zoals mensen ze opschrijven", () => {
  const l = (t: string) => { const r = lees(t); return [aantalTekst(r), r.naam]; };
  assert.deepEqual(l("2 melk"), ["2", "melk"]); assert.deepEqual(l("2x melk"), ["2", "melk"]); assert.deepEqual(l("200 g bloem"), ["200 g", "bloem"]); assert.deepEqual(l("200g bloem"), ["200 g", "bloem"]);
  assert.deepEqual(l("1,5 liter melk"), ["1,5 l", "melk"]); assert.deepEqual(l("½ ui"), ["0,5", "ui"]); assert.deepEqual(l("1 1/2 kg appels"), ["1,5 kg", "appels"]); assert.deepEqual(l("1½ el olie"), ["1,5 el", "olie"]);
  assert.deepEqual(l("7up"), ["", "7up"]); assert.deepEqual(l("- brood"), ["", "brood"]); assert.deepEqual(l("2 grote uien"), ["2", "grote uien"]); assert.deepEqual(l("3 lampen"), ["3", "lampen"]);
  assert.deepEqual(["halfvolle melk", "Bananen", "rode wijn", "volkorenspaghetti", "wc-papier", "diepvries spinazie", "iets geks"].map(gangVan), ["zuivel", "groente", "drinken", "voorraad", "huishouden", "diepvries", "overig"]);
});

test("één boodschappenlijst: samen vullen, afvinken en onthouden", async () => {
  let l = await doe("POST", "/api/gezin/boodschappen", { tekst: "2 melk, appels, 1,5 kg aardappels" });
  assert.deepEqual(l.items.map((b: any) => [b.naam, b.aantal, b.gang]), [["appels", "", "groente"], ["aardappels", "1,5 kg", "groente"], ["melk", "2", "zuivel"]]);
  l = await doe("POST", "/api/gezin/boodschappen", { tekst: "Melk\n1 melk\n500 g aardappels" }, noor);
  assert.deepEqual(l.items.map((b: any) => [b.naam, b.aantal]), [["appels", ""], ["aardappels", "1,5 kg + 500 g"], ["melk", "3"]]);
  const melk = l.items.find((b: any) => b.naam === "melk").id;
  l = await doe("PATCH", `/api/gezin/boodschappen/${melk}`, { af: true, gang: "drinken" }, noor); assert.equal(l.items.at(-1).naam, "melk");
  await doe("PATCH", `/api/gezin/boodschappen/${melk}`, { af: true }, buur, 404);
  l = await doe("POST", "/api/gezin/boodschappen/klaar"); assert.equal(l.items.length, 2); assert.deepEqual(l.vaak, ["melk"]);
  l = await doe("POST", "/api/gezin/boodschappen", { tekst: "melk" }); assert.equal(l.items.find((b: any) => b.naam === "melk").gang, "drinken"); assert.deepEqual(l.vaak, []);
  l = await doe("PUT", "/api/gezin/gangen", { gangen: ["drinken", "groente"] }); assert.equal(l.items[0].naam, "melk"); assert.equal(l.gangen.length, 14);
  await doe("POST", "/api/gezin/boodschappen", { tekst: " , " }, eigenaar, 400);
});

test("recepten en weekmenu: ingrediënten op de lijst voor het goede aantal mensen", async () => {
  const r = await doe("POST", "/api/gezin/recepten", { naam: "Pannenkoeken", personen: 4, nodig: "Voor het beslag:\n200 g bloem\n4 eieren\nsnufje zout" });
  assert.deepEqual(nodigVoor(r, 2).map((x) => [aantalTekst(x), x.naam]), [["100 g", "bloem"], ["2", "eieren"], ["", "snufje zout"]]);
  await doe("PUT", `/api/gezin/weekmenu/${vandaag}`, { recept: r.id }, noor); await doe("PUT", `/api/gezin/weekmenu/${plus(vandaag, 1)}`, { tekst: "Friet" });
  let w = await doe("GET", "/api/gezin/weekmenu"); assert.equal(w.personen, 2); assert.deepEqual(w.dagen.slice(0, 3).map((d: any) => d.naam), ["Pannenkoeken", "Friet", ""]);
  assert.deepEqual(await doe("POST", "/api/gezin/weekmenu/boodschappen", {}), { aantal: 3 });
  assert.deepEqual((await doe("GET", "/api/gezin/boodschappen")).items.map((b: any) => `${b.aantal} ${b.naam}`.trim()).sort(), ["100 g bloem", "2 eieren", "snufje zout"]);
  assert.equal((await doe("GET", "/api/gezin/recepten"))[0].laatst, vandaag);
  await doe("DELETE", `/api/gezin/recepten/${r.id}`); w = await doe("GET", "/api/gezin/weekmenu"); assert.deepEqual([w.dagen[0].naam, w.dagen[0].recept], ["Pannenkoeken", null]);
  await doe("PUT", `/api/gezin/weekmenu/${vandaag}`, { recept: r.id }, eigenaar, 404);
  await doe("PUT", `/api/gezin/weekmenu/${vandaag}`, {}); assert.equal((await doe("GET", "/api/gezin/weekmenu")).dagen[0].naam, "");
  await doe("POST", "/api/gezin/recepten", { naam: "X", bron: "javascript:alert(1)" }, eigenaar, 400);
});

test("een recept van een website lezen", async () => {
  const pagina = (x: unknown) => `<html><script type="application/ld+json">{kapot</script><script type="application/ld+json">${JSON.stringify(x)}</script></html>`;
  assert.deepEqual(uitPagina(pagina({ "@graph": [{ "@type": "WebPage" }, { "@type": ["Recipe"], name: "Soep &amp; brood", recipeYield: ["6 personen"], recipeIngredient: ["1 ui", "&frac12; prei"], recipeInstructions: [{ "@type": "HowToSection", name: "Deel", itemListElement: [{ "@type": "HowToStep", text: "Snijd <b>alles</b>" }, { text: "Kook" }] }] }] })),
    { naam: "Soep & brood", nodig: "1 ui\n½ prei", maken: "Snijd alles\nKook", personen: 6 });
  assert.equal(uitPagina(pagina({ "@type": "Article", name: "Nieuws" })), null);
  // Een adres binnen het eigen netwerk mag nooit.
  const s = http.createServer((_q, a) => a.end("geheim")).listen(0, "127.0.0.1"); await new Promise((k) => s.once("listening", k));
  const r = await call("POST", "/api/gezin/recepten/ophalen", { adres: `http://127.0.0.1:${(s.address() as AddressInfo).port}/` }); s.close();
  assert.ok(r.statusCode >= 400 && !r.body.includes("geheim"), r.body);
});

test("klusjes gaan om de beurt, en een beloning komt na goedkeuring", async () => {
  assert.deepEqual([0, 7, 14, 21].map((n) => beurtVan([5, 6, 7], "2026-12-23", plus("2026-12-23", n))), [5, 6, 7, 5]); assert.equal(beurtVan([5, 6], "2026-12-23", "2026-12-28"), 6); assert.equal(beurtVan([], "2026-12-23", "2026-12-23"), null);
  await doe("POST", "/api/gezin/klusjes", { naam: "Afwas" }, noor, 403);
  await doe("POST", "/api/gezin/klusjes", { naam: "Afwas", ritme: "dag" }, eigenaar, 400);
  await doe("POST", "/api/gezin/klusjes", { naam: "Afwas", wie: [99999] }, eigenaar, 400);
  const { id } = await doe("POST", "/api/gezin/klusjes", { naam: "Afwas", ritme: "dag", dagen: [weekdag(vandaag)], wie: [noorId], centen: 50, sterren: 1 });
  let k = await doe("POST", `/api/gezin/klusjes/${id}/klaar`, { dag: vandaag, klaar: true }, noor);
  assert.deepEqual([k.klusjes[0].klaar, k.klusjes[0].wacht, k.wacht], [true, true, []]); assert.deepEqual(meldingen(1), ["gezin.klus"]);
  await doe("POST", `/api/gezin/klusjes/${id}/keur`, { dag: vandaag, goed: true }, noor, 403);
  assert.equal((await doe("GET", "/api/gezin/klusjes")).wacht.length, 1);
  await doe("POST", `/api/gezin/klusjes/${id}/keur`, { dag: vandaag, goed: true }); await doe("POST", `/api/gezin/klusjes/${id}/keur`, { dag: vandaag, goed: true }, eigenaar, 409);
  let z = await doe("GET", "/api/gezin/zakgeld", undefined, noor); assert.deepEqual(z.mensen.map((m: any) => [m.id, m.centen, m.sterren]), [[noorId, 50, 1]]);
  await doe("POST", `/api/gezin/klusjes/${id}/klaar`, { dag: vandaag, klaar: false }, noor, 409); // de beloning is al gegeven
  await doe("POST", `/api/gezin/klusjes/${id}/klaar`, { dag: plus(vandaag, 1), klaar: true }, noor, 400); // is er dan niet
  // Zonder beloning is het meteen goed, en een ouder vinkt af voor wie aan de beurt is.
  const w = await doe("POST", "/api/gezin/klusjes", { naam: "Ramen", ritme: "week", wie: [noorId] });
  k = await doe("POST", `/api/gezin/klusjes/${w.id}/klaar`, { dag: vandaag, klaar: true }); const r = k.klusjes.find((x: any) => x.id === w.id); assert.deepEqual([r.klaar, r.wacht, r.door, r.dag], [true, false, noorId, maandag(vandaag)]);
  z = await doe("POST", `/api/gezin/zakgeld/${noorId}`, { centen: -20, wat: "IJsje" }); assert.equal(z.mensen[0].centen, 30);
  await doe("POST", `/api/gezin/zakgeld/${noorId}`, { centen: 1000, wat: "Rijk" }, noor, 403); await doe("GET", "/api/gezin/zakgeld/1", undefined, noor, 403);
});

test("vast zakgeld komt elke week erbij, ook als de cloud een tijd uit stond", async () => {
  await doe("PUT", `/api/gezin/zakgeld/${noorId}/vast`, { centen: 200, weekdag: 5 });
  const eerste = db.prepare("SELECT volgende FROM zakgeld_vast").pluck().get() as string; assert.equal(weekdag(eerste), 5); assert.ok(eerste > vandaag);
  zakgeldRonde(vandaag); zakgeldRonde(plus(eerste, 14)); zakgeldRonde(plus(eerste, 14));
  assert.deepEqual((await doe("GET", `/api/gezin/zakgeld/${noorId}`, undefined, noor)).centen, 600); assert.deepEqual(meldingen(noorId), ["gezin.zakgeld"]);
  await doe("PUT", `/api/gezin/zakgeld/${noorId}/vast`, { centen: 0, weekdag: 5 }); zakgeldRonde(plus(eerste, 40)); assert.equal((await doe("GET", "/api/gezin/zakgeld", undefined, noor)).mensen[0].centen, 600);
});

test("prikbord en gegevens: van iedereen, behalve wat alleen voor ouders is", async () => {
  const { id } = await doe("POST", "/api/gezin/prikbord", { tekst: "Sleutel ligt bij de buren" }); assert.deepEqual(meldingen(noorId), ["gezin.prikbord"]);
  await doe("DELETE", `/api/gezin/prikbord/${id}`, undefined, noor, 403);
  const n = await doe("POST", "/api/gezin/prikbord", { tekst: "Ik eet bij Sam", tot: vandaag }, noor); await doe("DELETE", `/api/gezin/prikbord/${n.id}`);
  await doe("POST", "/api/gezin/prikbord", { tekst: "Oud", tot: plus(vandaag, -1) }); assert.deepEqual((await doe("GET", "/api/gezin/prikbord")).briefjes.map((b: any) => b.tekst), ["Sleutel ligt bij de buren"]);
  const g = await doe("POST", "/api/gezin/gegevens", { soort: "verzekering", naam: "Polis", waarde: "123", ouders: true }); await doe("POST", "/api/gezin/gegevens", { soort: "zorg", naam: "Huisarts", waarde: "0101234567" }, noor);
  assert.deepEqual((await doe("GET", "/api/gezin/gegevens", undefined, noor)).items.map((x: any) => x.naam), ["Huisarts"]); assert.equal((await doe("GET", "/api/gezin/gegevens")).items.length, 2);
  await doe("PATCH", `/api/gezin/gegevens/${g.id}`, { ouders: false }, noor, 404); await doe("POST", "/api/gezin/gegevens", { naam: "Geheim", ouders: true }, noor, 403);
});

test("de week: per persoon, en nooit meer dan je zelf mag zien", async () => {
  const leden = [{ id: 1, naam: "René van Es", ouder: true }, { id: 2, naam: "Noor", ouder: false }];
  assert.deepEqual(voorWie("Zwemles Noor", 1, 9, leden), [2]); assert.deepEqual(voorWie("Tandarts rene en noor", 9, 9, leden), [1, 2]); assert.deepEqual(voorWie("Noordzee", 9, 9, leden), []); assert.deepEqual(voorWie("Overleg", 1, 9, leden), [1]); assert.equal(voorWie("Overleg", 7, 9, leden), null);
  assert.equal(new Date(begin("2026-12-25")).toISOString(), "2026-12-24T23:00:00.000Z"); assert.equal(new Date(begin("2027-07-01")).toISOString(), "2027-06-30T22:00:00.000Z");
  const uur = (h: number) => begin(vandaag) + h * 36e5, utc = Date.parse(`${vandaag}T00:00:00Z`);
  await doe("POST", "/api/events", { title: "Geheim cadeau kopen", start: uur(10), end: uur(11) }); await doe("POST", "/api/events", { title: "Vakantie", start: utc, end: utc + 2 * 864e5, all_day: true }); await doe("POST", "/api/events", { title: "Zwemles", start: uur(15), end: uur(16) }, noor);
  const mijn = await doe("GET", "/api/gezin"), haar = await doe("GET", "/api/gezin", undefined, noor);
  assert.deepEqual(mijn.dagen.slice(0, 3).map((d: any) => d.items.map((i: any) => i.titel)), [["Vakantie", "Geheim cadeau kopen"], ["Vakantie"], []]); assert.deepEqual(haar.dagen[0].items.map((i: any) => [i.titel, i.wie]), [["Zwemles", [noorId]]]);
  assert.deepEqual([mijn.ouder, haar.ouder, mijn.saldo, haar.saldo], [true, false, null, { centen: 0, sterren: 0 }]);
});

test("schermen verversen bij een wijziging van een ander, en wie weggaat laat het gezin heel", async () => {
  const voor = standVan(noorId).thuis; await doe("POST", "/api/gezin/boodschappen", { tekst: "kaas" }); assert.notEqual(standVan(noorId).thuis, voor);
  const [samId] = await persoon("Sam"); db.prepare("INSERT INTO groep_leden (groep_id,user_id,beheer,sinds) VALUES (?,?,0,0)").run(groep, samId);
  await doe("POST", `/api/gezin/zakgeld/${samId}`, { centen: 100, wat: "Start" }); const k = await doe("POST", "/api/gezin/klusjes", { naam: "Vuilnis", ritme: "week", wie: [samId] });
  deleteUserData(samId); db.prepare("DELETE FROM groep_leden WHERE user_id=?").run(samId);
  assert.equal(db.prepare("SELECT COUNT(*) FROM zakgeld").pluck().get(), 0); assert.equal((await doe("GET", "/api/gezin/klusjes")).klusjes.find((x: any) => x.id === k.id).wie, null);
  deleteUserData(groep); for (const t of TABELLEN) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(), 0, t);
});
