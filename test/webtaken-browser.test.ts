/** Webtaken met een echte browser in het hok, tegen een nagebootste website: inloggen in het venster, voordoen, en daarna vanzelf herhalen. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepWebsite, type NepWebsite } from "./helpers/nep-website.js";
import { maakHok } from "./helpers/webbrowser.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webbrowser-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { bron, kanNiet } = await import("../src/webtaken/browser.js");
const { nagebootst, maakPoort } = await import("../src/webtaken/poortwachter.js");
const { rij } = await import("../src/webtaken/opslag.js");
const { tempo } = await import("../src/webtaken/spelen.js");
const { open } = await import("../src/webtaken/stappen.js");
const { sluit, tijden, webtaakRonde, zitting } = await import("../src/webtaken/zitting.js");

const er = maakHok(tmp); if (er) Object.assign(bron, er); bron.geheugen = () => ({ vrij: 3000, totaal: 4000 });
const skip = !er ? "geen browser op deze computer" : kanNiet() === "slot" ? "deze computer kan het hok niet maken" : false;
// Deze proeven bewaken de afscherming. Bij GitHub horen ze altijd te draaien: stilletjes overslaan telt daar als mislukt.
if (skip && process.env.CI) throw new Error(`de proeven met webtaken draaien niet: ${skip}`);
let app: Awaited<ReturnType<typeof buildApp>>, token = "", site: NepWebsite;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as "GET", url: `/api/webtaken${url}`, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown) => { const r = await call(method, url, body); assert.equal(r.statusCode, 200, r.body); return r.json(); };
/** Kijkt mee tot het klopt. */
async function tot(v: string, klopt: (s: any) => unknown, wat: string) { const eind = Date.now() + 25_000; for (let na = 0, beeld: string | undefined; ;) { const s = await doe("GET", `/venster/${v}?na=${na}`); beeld = s.beeld ??= beeld; if (klopt(s)) return s; if (Date.now() > eind) throw new Error(`wachtte op ${wat}, maar het is ${JSON.stringify({ ...s, beeld: undefined })}`); na = s.n; } }
/** Waar iets staat op het scherm van de browser. In het echt wijst iemand dat zelf aan in het beeld. */
async function plek(v: string, sel: string): Promise<{ x: number; y: number }> {
  const b = zitting(v, 1).b as any, r = await b.lijn.stuur("Runtime.evaluate", { returnByValue: true, expression: `(() => { const r = [...document.querySelectorAll(${JSON.stringify(sel)})][0].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()` }, b.blad.sessie); return r.result.value;
}
const tik = async (v: string, sel: string) => doe("POST", `/venster/${v}`, { doe: "tik", ...await plek(v, sel) });
const maak = async (o: object = {}) => (await doe("POST", "", { naam: "Leverancier", adres: "http://leverancier.test/overzicht", waar: "server", ...o })).id as string;
async function logIn(v: string) {
  await tot(v, (s) => s.titel === "Inloggen" && s.aanmelden && s.beeld, "de inlogpagina");
  await tik(v, "[type=email]"); await tot(v, (s) => s.veld?.naam === "E-mail", "het veld voor je mailadres"); await doe("POST", `/venster/${v}`, { doe: "typ", tekst: "jan@huis.test" });
  await tik(v, "[type=password]"); await tot(v, (s) => s.veld?.geheim, "het geheime veld"); await doe("POST", `/venster/${v}`, { doe: "typ", tekst: "geheim-123", enter: true }); return tot(v, (s) => s.titel === "Overzicht", "het overzicht");
}

before(async () => { open.test = true; tempo.tussen = () => 20; tempo.zoek = 4_000; tempo.haal = 6_000; site = await nepWebsite(); nagebootst.poort = site.poort; app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await app.inject({ method: "PUT", url: "/api/uitbreidingen/webtaken", payload: { aan: true }, headers: { authorization: `Bearer ${token}` } }); });
beforeEach(() => { for (const t of ["webtaken", "webtaak_keren", "webtaak_bestanden", "webtaak_sessies", "webtaak_herstel", "files", "meldingen"]) db.prepare(`DELETE FROM ${t}`).run(); Object.assign(site.stand, { maand: 11, mens: false, ander: false, menu: "" }); site.log.length = 0; site.besteld = 0; });
after(async () => { await app.close(); await site.sluit(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("het hok: niet bij bestanden, andere poorten, andere programma's of UDP", { skip }, async () => {
  const geheim = path.join(tmp, "geheim"), werk = fs.mkdtempSync(path.join(tmp, "werk-")); fs.writeFileSync(geheim, "x");
  const p = await maakPoort(), binnen = (code: string) => spawnSync(bron.hok, [werk, String(p.poort), "/usr/bin/python3", "-c", `import socket,os\ntry:\n ${code}\n print('mag')\nexcept OSError as e:\n print('nee')`], { encoding: "utf8" }).stdout.trim();
  assert.equal(binnen(`open('${werk}/a','w').write('x')`), "mag"); assert.equal(binnen(`open('${geheim}').read()`), "nee"); assert.equal(binnen(`open('${tmp}/nieuw','w')`), "nee"); assert.equal(binnen("open('/etc/passwd').read()"), "nee"); assert.equal(binnen(`open('/proc/${process.pid}/environ','rb').read(1)`), "nee");
  assert.equal(binnen(`socket.create_connection(('127.0.0.1',${p.poort}))`), "mag"); assert.equal(binnen(`socket.create_connection(('127.0.0.1',${site.poort}))`), "nee"); assert.equal(binnen("socket.socket(socket.AF_INET, socket.SOCK_DGRAM)"), "nee"); assert.equal(binnen(`os.kill(${process.pid},0)`) === "mag" && os.release() >= "6.12", false); await p.sluit();
});

test("de poortwachter: niet naar je eigen netwerk, je cloud, een bank of zonder slot", async () => {
  const p = await maakPoort(["cloud.huis.nl"]), net = await import("node:net");
  const vraag = (regel: string) => new Promise<string>((ok) => { const s = net.connect(p.poort, "127.0.0.1", () => s.write(`${regel} HTTP/1.1\r\nHost: x\r\n\r\n`)); s.once("data", (d) => { ok(d.toString().split("\r\n")[0]); s.destroy(); }); });
  for (const naar of ["127.0.0.1:443", "localhost:443", "[::1]:443", "10.0.0.1:443", "169.254.169.254:443", "93.184.216.34:22", "cloud.huis.nl:443", "mijn.ing.nl:443"]) assert.match(await vraag(`CONNECT ${naar}`), / 403 /, naar);
  assert.match(await vraag("GET http://voorbeeld.nl/x"), / 307 /); assert.match(await vraag("POST http://voorbeeld.nl/x"), / 403 /); await p.sluit();
});

test("inloggen en voordoen in het venster, daarna haalt je server de nieuwe factuur zelf op", { skip }, async () => {
  const id = await maak(), { venster: v } = await doe("POST", `/${id}/venster`, { soort: "voordoen" }); assert.equal((await call("POST", `/${id}/venster`, { soort: "inloggen" })).statusCode, 409);
  await logIn(v); await doe("POST", `/venster/${v}`, { doe: "opnemen" }); await tot(v, (s) => s.fase === "opnemen" && s.stappen.length === 1, "het voordoen");
  await doe("POST", `/venster/${v}`, { doe: "lezen", aan: true }); await tik(v, "td"); await tot(v, (s) => s.veld?.doe === "lees" && s.veld.waarde === "111 kWh" && s.veld.naam === "Verbruik", "de waarde"); await doe("POST", `/venster/${v}`, { doe: "lees", naam: "Verbruik" });
  await tik(v, "nav a"); await tot(v, (s) => s.titel === "Facturen", "de lijst"); await tik(v, "li a"); const s = await tot(v, (x) => x.stappen.at(-1).doe === "download", "het bestand");
  assert.deepEqual(s.stappen.map((x: { doe: string }) => x.doe), ["open", "lees", "klik", "download"]); assert.equal(s.stappen[3].welke, "eerste"); await doe("POST", `/venster/${v}`, { doe: "klaar" });
  const alles = JSON.stringify([db.prepare("SELECT * FROM webtaken").all(), db.prepare("SELECT * FROM webtaak_sessies").all()]); assert.ok(!alles.includes("geheim-123")); assert.ok(!alles.includes("ingelogd=")); assert.ok(!alles.includes("jan@huis.test"));
  // Een maand later, vanzelf en zonder dat er iemand kijkt.
  site.stand.maand = 0; site.log.length = 0; await doe("PATCH", `/${id}`, { schema: { elke: "dag", om: "00:00" } }); db.prepare("UPDATE webtaken SET gewijzigd = 1").run(); await webtaakRonde();
  const t = await doe("GET", `/${id}`); assert.equal(t.reden, "", JSON.stringify(t)); assert.deepEqual(t.keren[0].gelezen, { Verbruik: "100 kWh" }); assert.equal(t.keren[0].nieuw, 1); assert.equal(t.keren[0].door, "vanzelf"); assert.deepEqual(site.log, ["GET /overzicht", "GET /facturen", "GET /2026-1.pdf"]);
  assert.equal(db.prepare("SELECT name FROM files WHERE is_folder = 0").pluck().get(), "factuur-2026-1.pdf"); assert.equal(t.beurt, false); assert.deepEqual(fs.readdirSync(bron.map()), []);
});

const OPEN = { doe: "open", adres: "http://leverancier.test/overzicht" }, FACTUREN = { doe: "klik", wat: { rol: "link", plek: "a<nav", nr: 0, tekst: "Mijn facturen" } }, BESTEL = { doe: "klik", wat: { rol: "knop", plek: "button<form", nr: 1, tekst: "Bestelling plaatsen" } };
/** Een taak die al ingelogd is. */
async function klaarTaak(stappen: object[]) { const id = await maak({ stappen }), { bewaarSessie } = await import("../src/webtaken/opslag.js"); bewaarSessie(1, "http://leverancier.test/", { opslag: {}, koekjes: [{ name: "ingelogd", value: "ja", domain: "leverancier.test", path: "/", expires: -1, httpOnly: true, secure: false }] }); return id; }
const loop = async (id: string) => { db.prepare("UPDATE webtaken SET schema = ?, gewijzigd = 1, geprobeerd = NULL, gelukt = NULL").run(JSON.stringify({ elke: "dag", om: "00:00" })); await webtaakRonde(); const r = rij(id)!; return `${r.reden} ${r.stap}`; };

test("past er iets niet meer, dan stopt hij met een reden en gokt hij niet", { skip }, async () => {
  const id = await klaarTaak([OPEN, FACTUREN, { doe: "download", wat: { rol: "link", plek: "a<li<ul", nr: 0, tekst: "Factuur december 2026" }, welke: "deze" }]); site.stand.ander = true; assert.equal(await loop(id), "knop 3");
  site.stand.mens = true; assert.equal(await loop(id), "mens 1"); site.stand.mens = false; db.prepare("DELETE FROM webtaak_sessies").run(); assert.equal(await loop(id), "inloggen 1");
  db.prepare("UPDATE webtaken SET domeinen = '[\"anders.nl\"]'").run(); assert.equal(await loop(id), "domein 1");
});

test("heet een knop anders, dan wijs jij aan wat het nu is en werkt de taak weer; zonder jou verandert er niets", { skip }, async () => {
  const id = await klaarTaak([OPEN, FACTUREN, { doe: "download", wat: { rol: "link", plek: "a<li<ul", nr: 0, tekst: "Factuur december 2026" }, welke: "eerste" }]), van = () => doe("GET", `/${id}`), wijs = async (naam: string) => { const { herstel: h } = await van(); return call("POST", `/${id}/herstel`, { op: h.op, kies: h.lijst.findIndex((k: { tekst: string }) => k.tekst === naam) }); };
  site.stand.menu = "Nota's en betalingen"; assert.equal(await loop(id), "knop 2"); let t = await van(); const namen = t.herstel.lijst.map((k: { tekst: string }) => k.tekst); assert.equal(namen[0], "Nota's en betalingen"); assert.equal(t.herstel.terug, false);
  assert.deepEqual([...namen].sort(), ["Bestelling plaatsen", "Klantenservice", "Klein venster", "Mijn gegevens", "Nota's en betalingen", "Verbruik", "Zoeken"]); assert.deepEqual(t.herstel.lijst.filter((k: { vraag: boolean }) => k.vraag).map((k: { tekst: string }) => k.tekst), ["Bestelling plaatsen"]);
  // De verkeerde: dat merk je aan de volgende stap, en dan draai je het terug.
  assert.equal((await wijs("Klantenservice")).statusCode, 200); assert.equal(await loop(id), "knop 3"); t = await van(); assert.equal(t.herstel.terug, true); await doe("DELETE", `/${id}/herstel`); t = await van(); assert.equal(`${t.reden} ${t.stap}`, "knop 2"); assert.equal(t.stappen[1].wat.tekst, "Mijn facturen"); assert.equal(t.herstel.lijst.length, 7);
  // De goede: hij is meteen weer aan de beurt.
  assert.equal((await wijs("Nota's en betalingen")).statusCode, 200); await webtaakRonde(); t = await van(); assert.equal(t.reden, "", JSON.stringify(t.keren[0])); assert.equal(t.keren[0].nieuw, 1); assert.equal(t.herstel, null); assert.equal(db.prepare("SELECT COUNT(*) FROM webtaak_herstel").pluck().get(), 0);
});

test("wijs je een knop aan die iets verstuurt, dan loopt de taak voortaan alleen met jouw ja; een veld en een getal kunnen ook anders heten", { skip }, async () => {
  let id = await klaarTaak([OPEN, { doe: "klik", wat: { rol: "knop", plek: "button<main", nr: 9, tekst: "Kopen" } }]); assert.equal(await loop(id), "knop 2"); let t = await doe("GET", `/${id}`); const i = t.herstel.lijst.findIndex((k: { tekst: string }) => k.tekst === "Bestelling plaatsen");
  await doe("POST", `/${id}/herstel`, { op: t.herstel.op, kies: i }); t = await doe("GET", `/${id}`); assert.equal(t.vraagtJa, true); await webtaakRonde(); assert.equal(site.besteld, 0); await doe("DELETE", `/${id}`);
  id = await klaarTaak([OPEN, { doe: "vul", wat: { rol: "veld", plek: "input<div", nr: 7, naam: "zoekterm", label: "Trefwoord" }, tekst: "gas" }]); assert.equal(await loop(id), "veld 2"); t = await doe("GET", `/${id}`); assert.deepEqual(t.herstel.lijst.map((k: { tekst: string }) => k.tekst).sort(), ["Vanaf", "Zoekwoord"]); await doe("DELETE", `/${id}`);
  id = await klaarTaak([OPEN, { doe: "lees", wat: { rol: "tekst", plek: "b<div", nr: 7, label: "Gebruik deze maand" }, naam: "Stroom" }]); assert.equal(await loop(id), "tekst 2"); t = await doe("GET", `/${id}`); const k = t.herstel.lijst.findIndex((x: { tekst: string }) => x.tekst === "Verbruik"); assert.equal(k, 0); assert.equal(t.herstel.lijst[k].bij, "111 kWh");
  await doe("POST", `/${id}/herstel`, { op: t.herstel.op, kies: k }); await webtaakRonde(); t = await doe("GET", `/${id}`); assert.equal(t.reden, ""); assert.deepEqual(t.keren[0].gelezen, { Stroom: "111 kWh" });
});

test("iets bestellen gebeurt nooit vanzelf, ook niet als het voordoen dat niet zei; met een ja van jou wel", { skip }, async () => {
  const id = await klaarTaak([OPEN, BESTEL]); assert.equal(await loop(id), "akkoord 2"); assert.equal(site.besteld, 0);
  let v = (await doe("POST", `/${id}/start`)).venster; await tot(v, (s) => s.vraag?.tekst === "Bestelling plaatsen" && s.beeld, "de vraag"); await doe("POST", `/venster/${v}`, { doe: "antwoord", met: "nee" }); assert.equal((await tot(v, (s) => s.einde, "het einde")).einde.reden, "nee"); assert.equal(site.besteld, 0);
  v = (await doe("POST", `/${id}/start`)).venster; await tot(v, (s) => s.vraag, "de vraag"); await doe("POST", `/venster/${v}`, { doe: "antwoord", met: "ja" }); assert.equal((await tot(v, (s) => s.einde, "het einde")).einde.reden, ""); assert.equal(site.besteld, 1);
});

test("voordoen: velden, een keuze, een nieuw venster, en iets alleen onthouden zonder het te doen", { skip }, async () => {
  const id = await klaarTaak([]), { venster: v } = await doe("POST", `/${id}/venster`, { soort: "voordoen" }); await tot(v, (s) => s.titel === "Overzicht", "het overzicht"); await doe("POST", `/venster/${v}`, { doe: "opnemen" });
  await tik(v, "[name=q]"); await tot(v, (s) => s.veld?.naam === "Zoekwoord", "het veld"); await doe("POST", `/venster/${v}`, { doe: "typ", tekst: "gas" }); await tik(v, "select"); await tot(v, (s) => s.veld?.opties.includes("Stroom") && s.veld.naam === "Soort", "de keuzes"); await doe("POST", `/venster/${v}`, { doe: "kies", tekst: "Stroom" });
  await tik(v, "nav button"); await tot(v, (s) => s.titel === "Venster", "het nieuwe venster"); await tik(v, "button"); await tot(v, (s) => s.titel === "Overzicht", "de eerste pagina");
  await tik(v, "form[method=post] button"); const q = await tot(v, (s) => s.vraag, "de vraag"); assert.equal(q.vraag.onthoud, true); await doe("POST", `/venster/${v}`, { doe: "antwoord", met: "onthoud" });
  const s = await tot(v, (x) => x.stappen.length === 6, "zes stappen"); assert.deepEqual(s.stappen.map((x: any) => [x.doe, x.tekst ?? x.wat?.tekst ?? "", !!x.vraag]), [["open", "", false], ["vul", "gas", false], ["kies", "Stroom", false], ["klik", "Klein venster", false], ["klik", "Sluiten", false], ["klik", "Bestelling plaatsen", true]]); assert.equal(site.besteld, 0);
  await doe("POST", `/venster/${v}`, { doe: "ongedaan" }); await doe("POST", `/venster/${v}`, { doe: "klaar" }); const t = await doe("GET", `/${id}`); assert.equal(t.aantal, 5); assert.equal(t.vraagtJa, false);
  await doe("PATCH", `/${id}`, { stappen: [t.stappen[0], { doe: "vul", wat: { ...t.stappen[1].wat, naam: "van", label: "Vanaf" }, dag: "jaar-begin" }, { ...t.stappen[1], enter: true }, { doe: "wacht", tekst: "resultaat voor GAS" }] }); assert.equal(await loop(id), " 0"); assert.match(site.log.at(-1)!, /^GET \/zoek\?q=gas&van=01-01-20\d\d&soort=alles$/);
});

test("weglopen sluit het venster, en er blijft niets draaien", { skip }, async () => {
  const id = await klaarTaak([]), { venster: v } = await doe("POST", `/${id}/venster`, { soort: "inloggen" }), was = tijden.weg; await tot(v, (s) => s.titel === "Overzicht", "het overzicht"); tijden.weg = 100;
  try { await new Promise((k) => setTimeout(k, 2_500)); } finally { tijden.weg = was; } assert.equal((await doe("GET", `/venster/${v}?na=0`)).einde.reden, "tijd"); assert.deepEqual(fs.readdirSync(bron.map()), []); await sluit(null);
});

test("sluit je het venster terwijl de website nog opent, dan klopt de reden en blijft er ook niets draaien", { skip }, async () => {
  const id = await klaarTaak([]), open = async () => (await doe("POST", `/${id}/venster`, { soort: "inloggen" })).venster as string;
  for (const na of [0, 100, 300, 600, 1000]) { const v = await open(); await new Promise((k) => setTimeout(k, na)); await doe("DELETE", `/venster/${v}`); await zitting(v, 1).rij; assert.deepEqual(fs.readdirSync(bron.map()), [], `gesloten na ${na} ms`); }
  const was = tijden.weg, v = await open(); tijden.weg = -1; try { await new Promise((k) => setTimeout(k, 1_100)); } finally { tijden.weg = was; }
  await zitting(v, 1).rij; await sluit(null); assert.equal((await doe("GET", `/venster/${v}?na=0`)).einde.reden, "tijd"); assert.deepEqual(fs.readdirSync(bron.map()), []);
});
