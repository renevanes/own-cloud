/** Webtaken: wat er bewaard wordt, wanneer een taak loopt, wat hij weigert, en de weg voor de telefoon. De browser zelf staat in webtaken-browser.test.ts. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webtaken-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { FEATURES } = await import("../src/cluster/updates.js");
const { bron } = await import("../src/webtaken/browser.js");
const { aanDeBeurt, bewaarSessie, rij, sessieVan } = await import("../src/webtaken/opslag.js");
const { datum, zonderSleutel } = await import("../src/webtaken/stappen.js");
const { nooit } = await import("../src/webtaken/nooit.js");
const { webtaakRonde } = await import("../src/webtaken/zitting.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", lidId = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const mis = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
const B = "/api/webtaken", KNOP = { rol: "knop", plek: "button<form", nr: 0, tekst: "Download" };
const STAPPEN = [{ doe: "open", adres: "https://mijn.voorbeeld.nl/facturen" }, { doe: "download", wat: KNOP, welke: "eerste" }];
const maak = (o: object = {}, token = eigenaar) => doe("POST", B, { naam: "Facturen van Voorbeeld", adres: "mijn.voorbeeld.nl", waar: "server", ...o }, token);
const UIT = { reden: "", stap: 0, nieuw: 0, begon: 1, duur: 10, door: "vanzelf", gelezen: {} };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await doe("PUT", "/api/uitbreidingen/webtaken", { aan: true, anderen: true }); lidId = (await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token; await doe("PUT", "/api/uitbreidingen/webtaken", { aan: true }, lid);
});
beforeEach(() => { for (const t of ["webtaken", "webtaak_keren", "webtaak_bestanden", "webtaak_sessies", "webtaak_herstel", "meldingen"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een taak maken, wijzigen en weghalen; een ander ziet hem niet", async () => {
  assert.ok(FEATURES.includes("webtaken-v1")); const t = await maak(); assert.equal(t.adres, "https://mijn.voorbeeld.nl/"); assert.equal(t.aantal, 0);
  await doe("PATCH", `${B}/${t.id}`, { stappen: STAPPEN, schema: { elke: "maand", om: "07:00", dag: 5 }, map: "Administratie/Telefoon", breed: true });
  const v = await doe("GET", `${B}/${t.id}`); assert.equal(v.aantal, 2); assert.equal(v.map, "Administratie/Telefoon"); assert.equal(v.breed, true); assert.deepEqual(v.schema, { elke: "maand", om: "07:00", dag: 5 }); assert.ok(v.volgende > Date.now());
  assert.equal((await doe("GET", B, undefined, lid)).items.length, 0); for (const m of ["GET", "DELETE"]) await mis(404, m, `${B}/${t.id}`, undefined, lid);
  await doe("DELETE", `${B}/${t.id}`); assert.equal((await doe("GET", B)).items.length, 0);
});

test("banken, betalen, DigiD en onveilige adressen worden geweigerd", async () => {
  for (const a of ["https://mijn.ing.nl", "www.paypal.com", "https://digid.nl/inloggen"]) assert.match(await mis(400, "POST", B, { naam: "x", adres: a, waar: "server" }), /nooit/);
  for (const a of ["https://127.0.0.1/", "https://jan:geheim@site.nl", "ftp://site.nl", "localhost"]) await mis(400, "POST", B, { naam: "x", adres: a, waar: "server" });
  assert.equal(nooit("bankieren.rabobank.nl"), true); assert.equal(nooit("training.nl"), false);
  const t = await maak(); await mis(400, "PATCH", `${B}/${t.id}`, { stappen: [{ doe: "open", adres: "https://www.ideal.nl" }] }); await mis(400, "PATCH", `${B}/${t.id}`, { stappen: STAPPEN.slice(1) }); await mis(400, "PATCH", `${B}/${t.id}`, { map: "a/../b" });
  assert.equal(zonderSleutel("https://a.nl/x?code=1&jaar=2026&session_state=2#access_token=9"), "https://a.nl/x?jaar=2026");
});

test("datums die vanzelf meelopen", () => {
  assert.deepEqual((["vandaag", "gisteren", "maand-begin", "maand-eind", "vorige-begin", "vorige-eind", "jaar-begin"] as const).map((d) => datum(d, "jjjj-mm-dd", "2027-01-01")), ["2027-01-01", "2026-12-31", "2027-01-01", "2027-01-31", "2026-12-01", "2026-12-31", "2027-01-01"]);
  assert.equal(datum("maand-eind", "dd-mm-jjjj", "2028-02-10"), "29-02-2028"); assert.equal(datum("vandaag", "ddmmjjjj", "2026-12-05"), "05122026");
});

test("aan de beurt: op het vaste moment, een storing later nog eens, en niet als jij iets moet doen", async () => {
  const t = await maak({ stappen: STAPPEN, schema: { elke: "dag", om: "07:00" } }), UUR = 3600_000, dag = Date.parse("2027-03-10T06:00:00Z"); // 07:00 in Nederland
  const zet = (o: object) => db.prepare(`UPDATE webtaken SET ${Object.keys(o).map((k) => `${k} = ?`).join(", ")}`).run(...Object.values(o)), beurt = (nu: number) => aanDeBeurt(rij(t.id)!, nu);
  zet({ gewijzigd: dag - 30 * UUR }); assert.equal(beurt(dag - 25 * UUR), false); assert.equal(beurt(dag + 1000), true);
  zet({ geprobeerd: dag + 60_000, reden: "website", mis: 1 }); assert.equal(beurt(dag + 2 * 60_000), false); assert.equal(beurt(dag + 2 * UUR), true); zet({ mis: 3 }); assert.equal(beurt(dag + 2 * UUR), false);
  zet({ reden: "inloggen", mis: 1 }); assert.equal(beurt(dag + 5 * UUR), false); assert.equal(beurt(dag + 24 * UUR + 1), true);
  zet({ gelukt: dag + 60_000, reden: "" }); assert.equal(beurt(dag + 5 * UUR), false);
});

test("ingelogd blijven staat op slot en verdwijnt met de laatste taak bij die website", async () => {
  const a = await maak(), b = await maak({ naam: "Tweede", adres: "https://www.voorbeeld.nl/x" }), s = { koekjes: [{ name: "sid", value: "supergeheim", domain: "voorbeeld.nl", path: "/", expires: -1, httpOnly: true, secure: true }], opslag: {} };
  bewaarSessie(1, a.adres, s); assert.deepEqual(sessieVan(1, b.adres), s); assert.equal(sessieVan(lidId, a.adres), null);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM webtaak_sessies").all()).includes("supergeheim")); assert.ok(!(await call("GET", `${B}/${a.id}`)).body.includes("supergeheim")); assert.ok((await doe("GET", `${B}/${a.id}`)).ingelogd > 0);
  await doe("DELETE", `${B}/${a.id}`); assert.ok(sessieVan(1, b.adres)); await doe("DELETE", `${B}/${b.id}`); assert.equal(sessieVan(1, b.adres), null);
});

test("de telefoon: werk ophalen, een bestand één keer, en melden dat het klaar is", async () => {
  const t = await maak({ waar: "telefoon", stappen: STAPPEN, naam: "Energie/gas" }), w = await doe("GET", `${B}/${t.id}/werk`); assert.deepEqual(w.domeinen, ["voorbeeld.nl"]); assert.ok(w.nooit.includes("digid.nl")); assert.equal(w.stappen.length, 2);
  const stuur = (inhoud: string, naam: string) => app.inject({ method: "POST", url: `${B}/${t.id}/bestand`, headers: { authorization: `Bearer ${eigenaar}`, "content-type": "multipart/form-data; boundary=x" }, payload: `--x\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/pdf\r\n\r\n${inhoud}\r\n--x--\r\n` });
  assert.deepEqual((await stuur("%PDF een", "f1.pdf")).json(), { nieuw: true }); assert.deepEqual((await stuur("%PDF een", "f2.pdf")).json(), { nieuw: false }); assert.deepEqual((await stuur("%PDF twee", "../../f1.pdf")).json(), { nieuw: true });
  const pad = db.prepare("SELECT f.name, p.name AS map, g.name AS top FROM files f JOIN files p ON p.id = f.parent_id JOIN files g ON g.id = p.parent_id WHERE f.is_folder = 0 AND f.name LIKE 'f1%' ORDER BY f.id").all(); assert.deepEqual(pad, [{ name: "f1.pdf", map: "Energie-gas", top: "Webtaken" }, { name: "f1 (2).pdf", map: "Energie-gas", top: "Webtaken" }]);
  await doe("POST", `${B}/${t.id}/klaar`, { ...UIT, nieuw: 2, gelezen: { Stand: "=1+1", Tegoed: "€ 12,50" } }); const v = await doe("GET", `${B}/${t.id}`); assert.equal(v.reden, ""); assert.equal(v.keren[0].nieuw, 2); assert.equal(v.bestanden, 2);
  assert.match((await call("GET", `${B}/${t.id}/gelezen.csv`)).body, /datum;Stand;Tegoed\r\n.*;'=1\+1;€ 12,50/); await mis(400, "POST", `${B}/${t.id}/start`); await mis(400, "POST", `${B}/${t.id}/klaar`, { ...UIT, reden: "tekst van een website" });
  const s = await maak(); await mis(409, "GET", `${B}/${s.id}/werk`);
});

test("heeft een taak je nodig, dan komt daar één keer bericht van, zonder telefoonmelding", async () => {
  const t = await maak({ waar: "telefoon", stappen: STAPPEN }), meld = () => db.prepare("SELECT soort, link, telefoon FROM meldingen").all();
  await doe("POST", `${B}/${t.id}/klaar`, { ...UIT, reden: "website" }); assert.equal(meld().length, 0);
  for (let i = 0; i < 2; i++) await doe("POST", `${B}/${t.id}/klaar`, { ...UIT, reden: "inloggen", stap: 1 }); assert.deepEqual(meld(), [{ soort: "webtaken.hulp", link: `deel/webtaken/${t.id}`, telefoon: 0 }]);
});

test("een server die de browser niet veilig kan draaien, zegt dat en begint er niet aan", async () => {
  const t = await maak({ stappen: STAPPEN, schema: { elke: "dag", om: "00:00" } }), was = { ...bron }; db.prepare("UPDATE webtaken SET gewijzigd = 1").run();
  try {
    bron.hok = "/bestaat/niet"; assert.deepEqual((await doe("GET", B)).server, { kan: false, waarom: "ontbreekt", druk: false }); assert.match(await mis(409, "POST", `${B}/${t.id}/start`), /nog niet/);
    await webtaakRonde(); assert.equal(rij(t.id)!.reden, "server");
  } finally { Object.assign(bron, was); }
});

test("in het logboek staat wie een taak maakte en dat hij liep, zonder wat erin staat", async () => {
  db.prepare("DELETE FROM cloud_log").run(); const t = await maak({ waar: "telefoon", stappen: STAPPEN }); await doe("POST", `${B}/${t.id}/klaar`, UIT); await doe("DELETE", `${B}/${t.id}`);
  assert.deepEqual(db.prepare("SELECT soort, detail FROM cloud_log ORDER BY rowid").all(), [{ soort: "webtaak-bij", detail: "mijn.voorbeeld.nl" }, { soort: "webtaak-liep", detail: "voorbeeld.nl" }, { soort: "webtaak-weg", detail: "mijn.voorbeeld.nl" }]);
});

test("de website is veranderd: je telefoon vertelt wat er nu staat, je eigen AI leest alleen namen, en jij kiest", async () => {
  const wat = (tekst: string, nr: number, o = {}) => ({ wat: { rol: "link", plek: "a<li<ul", nr, tekst }, tekst, ...o }), t = await maak({ waar: "telefoon", stappen: [STAPPEN[0], { doe: "klik", wat: { rol: "link", plek: "a<nav", nr: 0, tekst: "Mijn facturen" } }, STAPPEN[1]] }), U = `${B}/${t.id}`, haal = () => doe("GET", U);
  assert.equal((await doe("GET", `${U}/werk`)).herstel, true); assert.equal((await haal()).herstel, null);
  // Iets wat niet klopt valt weg; de uitslag van de taak zelf komt altijd binnen.
  const lijst = [wat("Home", 0), wat("Abonnement stoppen", 1, { vraag: true }), wat("Nota's", 2), { wat: { rol: "vreemd", plek: "x", nr: 0 }, tekst: "x" }, null, "x", wat("y".repeat(500), 3)];
  await doe("POST", `${U}/klaar`, { ...UIT, reden: "knop", stap: 2, lijst }); let h = (await haal()).herstel; assert.deepEqual(h.lijst, [{ tekst: "Nota's", bij: "", n: 1, vraag: false }, { tekst: "Home", bij: "", n: 1, vraag: false }, { tekst: "Abonnement stoppen", bij: "", n: 1, vraag: true }]);
  // De AI krijgt de oude naam en de lijst, en niets van jou.
  const v = await doe("POST", "/api/assistent/vraag", { vraag: "antwoord", webtaak: { id: t.id, op: h.op } }), tekst = JSON.stringify(v.berichten); for (const n of ["Mijn facturen", "Nota's", "Home"]) assert.ok(tekst.includes(n), n); for (const n of ["Facturen van Voorbeeld", "voorbeeld.nl", "huis.test"]) assert.ok(!tekst.includes(n), n);
  await mis(404, "POST", "/api/assistent/vraag", { vraag: "antwoord", webtaak: { id: t.id, op: h.op } }, lid); await mis(404, "POST", `${U}/herstel`, { op: h.op, kies: 0 }, lid); await mis(404, "DELETE", `${U}/herstel`, undefined, lid);
  // Een lijst van daarvoor telt niet meer.
  await mis(409, "POST", `${U}/herstel`, { op: h.op - 1, kies: 0 }); await mis(400, "POST", `${U}/herstel`, { op: h.op, kies: 9 }); await mis(409, "DELETE", `${U}/herstel`);
  await doe("POST", `${U}/herstel`, { op: h.op, kies: 0 }); let n = await haal(); assert.equal(n.reden, ""); assert.equal(n.stappen[1].wat.tekst, "Nota's"); assert.deepEqual(n.herstel, { op: h.op, lijst: [], terug: true }); await mis(409, "POST", `${U}/herstel`, { op: h.op, kies: 0 });
  await doe("DELETE", `${U}/herstel`); n = await haal(); assert.equal(n.reden, "knop"); assert.equal(n.stappen[1].wat.tekst, "Mijn facturen"); assert.equal(n.herstel.lijst.length, 3); assert.equal(n.herstel.terug, false);
  // Opnieuw voorgedaan of gelukt: dan weet je cloud niets meer van wat er stond. Moet je eerst inloggen, dan valt er niets te kiezen.
  await doe("POST", `${U}/klaar`, { ...UIT, reden: "inloggen", stap: 1 }); assert.equal((await haal()).herstel, null); await doe("POST", `${U}/klaar`, { ...UIT, reden: "knop", stap: 2, lijst }); h = (await haal()).herstel; assert.equal(h.lijst.length, 3); await doe("PATCH", U, { stappen: STAPPEN }); assert.equal(db.prepare("SELECT COUNT(*) FROM webtaak_herstel").pluck().get(), 0);
  await doe("POST", `${U}/klaar`, { ...UIT, reden: "knop", stap: 2, lijst }); assert.equal((await haal()).herstel.lijst.length, 3); await doe("POST", `${U}/klaar`, UIT); assert.equal(db.prepare("SELECT COUNT(*) FROM webtaak_herstel").pluck().get(), 0);
});

test("wat er het meest op lijkt staat bovenaan", async () => {
  const { sorteer } = await import("../src/webtaken/lijkt.js"), { lijkt } = await import("../src/webtaken/woorden.js"), wat = (tekst: string, nr = 0) => ({ wat: { rol: "link" as const, plek: "a<li", nr, tekst }, tekst }), eerste = (oud: string, namen: string[], doe: "klik" | "download" = "klik") => sorteer({ doe, taak: "", wat: wat(oud, 9).wat }, namen.map(wat))[0].tekst;
  assert.equal(lijkt("Facturen", "Mijn facturen"), 1); assert.equal(lijkt("Factuur december 2026", "Factuur januari 2027"), 1); assert.ok(lijkt("Facturen", "Nota's") > 0.5); assert.equal(lijkt("Facturen", "Klantenservice"), 0); assert.equal(lijkt("", "Home"), 0);
  assert.equal(eerste("Mijn facturen", ["Home", "Betaal nu", "Rekeningen", "Uitloggen"]), "Rekeningen"); assert.equal(eerste("Download pdf", ["Terug", "Betaal nu", "Factuur opslaan"], "download"), "Factuur opslaan"); assert.equal(eerste("Loonstroken", ["Verlof", "Salarisspecificaties", "Nieuws"]), "Salarisspecificaties");
});

test("wat je eigen AI antwoordt telt alleen als het in de lijst staat", async () => {
  const { aiKeuze } = await import("../web/uitbreidingen/webtaken/zinnen.js"), l = [{ tekst: "Home", bij: "" }, { tekst: "Bekijk", bij: "Contract" }, { tekst: "Bekijk", bij: "Nota's" }, { tekst: "Nota's en betalingen", bij: "" }], k = (s: string) => aiKeuze(s, l);
  assert.equal(k("Nota's en betalingen"), 3); assert.equal(k("- \"nota's en betalingen\".\nWant dat lijkt erop"), 3); assert.equal(k("Bekijk (Nota's)"), 2); assert.equal(k("Bekijk"), 1); assert.equal(k("Nota's en"), 3);
  for (const s of ["", "2", "geen", "Mijn facturen", "Ik denk Home"]) assert.equal(k(s), -1, s); assert.equal(aiKeuze("Laatste", [...Array(12).fill({ tekst: "x" }), { tekst: "Laatste" }]), -1);
});
