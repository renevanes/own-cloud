/** De persoonlijke onderdelen uit René Tools: staan uit tot je ze aanzet, houden ieders gegevens apart, en doen in de cloud wat ze beloven. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "persoonlijk-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const code = await import("../src/persoonlijk/pakketten/code.js"), stand = await import("../src/persoonlijk/pakketten/stand.js"), pakket = await import("../src/persoonlijk/pakketten/index.js");
const pagina = await import("../src/persoonlijk/signalen/pagina.js"), signalen = await import("../src/persoonlijk/signalen/index.js");
const toiletten = await import("../src/persoonlijk/toiletten.js"), muziek = await import("../src/persoonlijk/muziek.js"), { stuurtDoor } = await import("../src/persoonlijk/veiligopenen.js"), eenvoudig = await import("../src/persoonlijk/eenvoudig.js");

const DAG = 864e5, UUR = 36e5;
let app: Awaited<ReturnType<typeof buildApp>>, ik = "", lid = "", lidId = 0, basis = "";
const paginas = new Map<string, { status?: number; type?: string; body?: string | Buffer; naar?: string }>(), verzoeken: string[] = [];
const site = http.createServer((req, res) => {
  verzoeken.push(req.url!); req.resume(); const p = paginas.get(req.url!.split("?")[0]) ?? { status: 404, body: "" };
  req.on("end", () => { res.writeHead(p.naar ? 302 : p.status ?? 200, { "content-type": p.type ?? "text/html", ...(p.naar ? { location: p.naar } : {}) }); res.end(p.body ?? ""); });
});
const call = (method: string, url: string, payload?: unknown, token = ik) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, s = 200) => { assert.equal(r.statusCode, s, r.body); return r.json(); };
const meldingen = (soort: string) => db.prepare("SELECT titel, tekst, link FROM meldingen WHERE soort = ? ORDER BY id").all(soort) as { titel: string; tekst: string; link: string }[];
const DELEN = ["pakketten", "signalen", "mijn-auto", "mijn-routes", "klembord", "toiletten", "muziek", "veilig-openen"];

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); ik = createToken(); lokaalVoorTests(true);
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
after(async () => { site.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alles staat uit tot de eigenaar het aanzet", async () => {
  for (const url of ["/api/pakketten", "/api/signalen", "/api/mijn-auto/plekken", "/api/mijn-routes/routes", "/api/klembord", "/api/muziek"]) assert.equal((await call("GET", url)).statusCode, 404, url);
  ok(await call("PUT", "/api/gebruik", { onderdelen: Object.fromEntries(DELEN.map((d) => [d, true])) }));
  for (const url of ["/api/pakketten", "/api/signalen", "/api/mijn-auto/plekken", "/api/mijn-routes/routes", "/api/klembord", "/api/muziek"]) ok(await call("GET", url));
  assert.equal((await app.inject({ url: "/api/pakketten" })).statusCode, 401);
  // Privé: een ander heeft er niets van tot de eigenaar dat zegt.
  assert.equal((await call("GET", "/api/pakketten", undefined, lid)).statusCode, 404);
  for (const d of DELEN) ok(await call("PUT", `/api/uitbreidingen/${d}`, { anderen: true }));
  ok(await call("GET", "/api/pakketten", undefined, lid));
});

// ───────── Pakketten ─────────

const een = (t: string) => code.codesUit(t)[0];
test("volgcodes herkennen in links en teksten", () => {
  const D = "JVGL01234567890123456789";
  assert.deepEqual(een(`Volg: https://my.dhlecommerce.nl/go-track-trace?role=x&tc=${D}&utm_source=x`), { vervoerder: "dhl", code: D, postcode: "", land: "NL" });
  const verpakt = Buffer.from(`https://my.dhlecommerce.nl/go-track-trace?tc=${D}&utm=1`).toString("base64url");
  assert.equal(een(`https://secure.dhlecommerce.nl/lnk/AVoAAKoRmtIAAAAA/1/abcdefXYZ/${verpakt} voor de status`).code, D);
  assert.equal(een("https://www.dhlparcel.nl/nl/volg-uw-zending-0?tt=3SDHL1234567890&pc=1234ab").postcode, "1234AB"); assert.equal(een(`https://www.dhlparcel.nl/x?key=${D}+1234AB`).postcode, "1234AB");
  assert.deepEqual(een("https://jouw.postnl.nl/track-and-trace/3SABCD1234567-NL-3011AA"), { vervoerder: "postnl", code: "3SABCD1234567", postcode: "3011AA", land: "NL" });
  assert.equal(een("https://postnl.nl/tracktrace/?B=3SXYZW7654321&P=1011AB&D=NL&T=C").postcode, "1011AB");
  assert.equal(een("https://www.dpdgroup.com/nl/mydpd/my-parcels/search?lang=nl&parcelNumber=05221234567890").vervoerder, "dpd");
  assert.deepEqual(een("https://www.gls-info.nl/tracking/12345678901/1234AB"), { vervoerder: "gls", code: "12345678901", postcode: "1234AB", land: "NL" });
  assert.equal(een("Bestelnummer 05221234567890, bel 0612345678"), undefined); assert.equal(een("Je pakket gaat met DPD, zendingnummer 05221234567890.").vervoerder, "dpd");
  assert.equal(een("Verzonden met PostNL, barcode 3SABCD1234567").vervoerder, "postnl"); assert.equal(een(`https://example.com/track?tc=${D}`).vervoerder, "dhl");
  assert.equal(code.codesUit("Verzenden met GLS. KvK 12345678, ordernummer 123456789012").length, 0); assert.equal(code.codesUit("met DPD, zendingnummer 05221234567890", false).length, 0);
  assert.equal(code.codesUit("https://jouw.postnl.nl/track-and-trace/3SABCD1234567-NL-3011AA ".repeat(2)).length, 1);
  assert.equal(code.code("3sab cd-1234567"), "3SABCD1234567"); assert.equal(code.code("<script>"), ""); assert.equal(code.postcode("abc'd"), "");
  assert.ok(code.vanVervoerder("noreply@dpd.nl") && code.vanVervoerder("x@mail.gls-info.nl") && !code.vanVervoerder("info@winkel.nl") && !code.vanVervoerder("dpd@winkel.nl"));
  for (const raar of ["../../x?y", "AB/CD1234", "ABC%2F1234"]) assert.equal(stand.vraagAdres("dpd", raar, "", "NL"), "", raar);
  assert.equal(stand.vraagAdres("postnl", "3SABCD1234567", "", "NL"), "");
  const t = Date.now(); code.codesUit("https://x".repeat(30_000)); code.codesUit("1".repeat(200_000)); assert.ok(Date.now() - t < 3000);
});

const CODE = "JVGL01234567890123456789";
const dhl = (...meer: object[]) => JSON.stringify([{ barcode: CODE, events: [{ category: "DATA RECEIVED", status: "PRENOTIFICATION_RECEIVED", timestamp: "2026-12-01T09:00:00Z" },
  { category: "UNDERWAY", status: "DELIVERY_PLANNED_IN_ROUTE", localTimestamp: "2026-12-02T07:00:00.000+01:00", plannedDeliveryTimeframe: "2026-12-03T08:00:00.000+01:00/2026-12-03T12:00:00.000+01:00" }, ...meer] }]);
const UIT = { category: "IN DELIVERY", status: "OUT_FOR_DELIVERY", timestamp: "2026-12-03T07:10:00Z" }, KLAAR = { category: "DELIVERED", status: "DELIVERED", timestamp: "2026-12-03T09:15:00Z" };

test("de antwoorden van de vervoerders lezen", () => {
  const a = stand.leesStand("dhl", dhl(), CODE), b = stand.leesStand("dhl", dhl(UIT), CODE), c = stand.leesStand("dhl", dhl(UIT, KLAAR), CODE);
  assert.deepEqual([a.fase, a.tot - a.van, a.gebeurtenissen.length], ["onderweg", 4 * UUR, 2]); assert.ok(a.gebeurtenissen[0].t > a.gebeurtenissen[1].t);
  assert.equal(b.fase, "bezorger"); assert.deepEqual([c.fase, c.van, c.bezorgd], ["bezorgd", 0, Date.parse("2026-12-03T09:15:00Z")]);
  assert.equal(stand.dhlFase("DELIVERED", "DELIVERED_AT_PARCELSHOP"), "afhaalpunt"); assert.throws(() => stand.leesStand("dhl", "[]", "X"), /kent deze code/); assert.throws(() => stand.leesStand("gls", "<html>", "1"), /leesbaar/);
  const p = (z: object) => stand.leesStand("postnl", JSON.stringify({ colli: { "3SABCD1234567": z } }), "3SABCD1234567"), obs = [{ observationDate: "2026-12-03T08:00:00", description: "Zending is bij de bezorger" }];
  const x = p({ statusPhase: { index: 3, message: "Pakket is onderweg naar je toe" }, eta: { start: "2026-12-03T13:00:00", end: "2026-12-03T15:30:00" }, observations: obs });
  assert.deepEqual([x.fase, x.tekst, x.van], ["bezorger", "Pakket is onderweg naar je toe", Date.parse("2026-12-03T13:00:00+01:00")]);
  assert.equal(p({ isDelivered: true, deliveryDate: "2026-12-03T14:02:00", observations: obs }).fase, "bezorgd");
  assert.equal(p({ statusPhase: { index: 4, message: "" }, isDelivered: false, observations: [{ observationDate: "2026-12-03T10:00:00", description: "Je pakket ligt klaar bij het PostNL-punt" }] }).fase, "afhaalpunt");
  const d = stand.leesStand("dpd", JSON.stringify({ parcellifecycleResponse: { parcelLifeCycleData: { statusInfo: [{ status: "ACCEPTED", label: "Aangemeld", statusHasBeenReached: true, location: "Oirschot", date: "01-12-2026, 18:00" }, { status: "OUT_FOR_DELIVERY", label: "Onderweg naar jou", statusHasBeenReached: true, location: "Rotterdam", date: "03.12.2026, 07:45" }, { status: "DELIVERED", label: "Bezorgd", statusHasBeenReached: false }] } } }), "05221234567890");
  assert.deepEqual([d.fase, d.gebeurtenissen.length, d.gebeurtenissen[0].plek, d.gebeurtenissen[0].t], ["bezorger", 2, "Rotterdam", Date.parse("2026-12-03T07:45:00+01:00")]);
  const g = stand.leesStand("gls", JSON.stringify({ state: 4, subState: 3, scans: [{ dateTime: "2026-12-02T08:00:00", eventReasonDescr: "Pakket in depot", depotName: "Utrecht" }, { dateTime: "2026-12-03T11:00:00", eventReasonDescr: "Afgeleverd in ParcelShop", depotName: "-" }] }), "12345678901");
  assert.deepEqual([g.fase, g.tekst, g.gebeurtenissen[0].plek], ["afhaalpunt", "Afgeleverd in ParcelShop", ""]);
  assert.match(stand.momenten(null, a).join(), /^eta:2026-12-03/); assert.deepEqual([stand.momenten(a, a), stand.momenten(a, b), stand.momenten(b, c)], [[], ["bezorger"], ["bezorgd"]]);
  assert.equal(stand.momenten(a, { ...a, van: a.van + DAG }).length, 1);
});

test("hoe vaak we kijken en wanneer een pakket klaar is", () => {
  const nu = Date.parse("2026-12-03T09:00:00+01:00"), s = stand.leesStand("dhl", dhl(), CODE), z = { vervoerder: "dhl" as const, postcode: "", gekeken: nu - UUR / 2, fouten: 0, klaar: 0, stand: s };
  const b = (o: object, gemaakt = nu - DAG, pc = "") => pakket.aanDeBeurt({ ...z, ...o }, gemaakt, pc, nu);
  assert.equal(b({}), z.gekeken + UUR / 3); assert.equal(b({ fouten: 2 }), z.gekeken + 2 * UUR); assert.equal(b({ stand: stand.leesStand("dhl", dhl(UIT, KLAAR), CODE) }), Infinity);
  assert.equal(b({ vervoerder: "postnl", stand: null }), Infinity); assert.ok(b({ vervoerder: "postnl", stand: null }, nu - DAG, "3011AA") < Infinity); assert.equal(b({}, nu - 50 * DAG), Infinity);
  assert.equal(pakket.postcodeVan({ vervoerder: "dhl", postcode: "" }, "3011AA"), ""); assert.equal(pakket.postcodeVan({ vervoerder: "gls", postcode: "" }, "3011AA"), "3011AA");
  const retour = { ...s, fase: "retour" as const, gebeurtenissen: [{ t: nu - 10 * DAG, tekst: "", plek: "" }] }; assert.equal(b({ stand: retour }), Infinity); assert.equal(pakket.klaarSinds({ ...z, stand: retour }, nu - 12 * DAG, nu), nu - 10 * DAG);
});

test("een pakket uit je mail volgen tot het bezorgd is", async () => {
  pakket.bron.adres = (v, c) => (v === "dhl" ? `${basis}/dhl/${c}` : v === "dpd" ? `${basis}/weg` : ""); paginas.set("/weg", { naar: "https://elders.example/" });
  const mail = (van: string, onderwerp: string, html: string, map = "inbox", datum = Date.now()) => db.prepare("INSERT INTO messages (user_id, folder, from_addr, from_name, to_addrs, subject, body_html, date) VALUES (1, ?, ?, 'Schoenenwinkel', '[]', ?, ?, ?)").run(map, van, onderwerp, html, datum);
  mail("info@winkel.test", "Je bestelling is verzonden", `<a href="https://my.dhlecommerce.nl/x?a=1&amp;tc=${CODE}">Volg je DHL-pakket</a>`);
  mail("info@winkel.test", "Oud", "<a href='https://my.dhlecommerce.nl/x?tc=JVGL01111111111111111111'>DHL</a>", "inbox", Date.now() - 20 * DAG); mail("x@spam.test", "Spam", "https://my.dhlecommerce.nl/x?tc=JVGL02222222222222222222", "spam");
  paginas.set(`/dhl/${CODE}`, { type: "application/json", body: dhl(UIT) });
  await pakket.pakketRonde();
  let l = ok(await call("GET", "/api/pakketten")); assert.equal(l.items.length, 1); assert.deepEqual([l.items[0].naam, l.items[0].bron, l.items[0].stand.fase, l.items[0].klaar], ["Schoenenwinkel: Je bestelling is verzonden", "mail", "bezorger", false]);
  assert.equal(ok(await call("GET", "/api/pakketten", undefined, lid)).items.length, 0);
  assert.ok(meldingen("pakketten.moment").some((m) => m.tekst === "De bezorger is onderweg naar je toe" && m.link === `deel/pakketten/${l.items[0].id}`));
  paginas.set(`/dhl/${CODE}`, { type: "application/json", body: dhl(UIT, { ...KLAAR, timestamp: new Date().toISOString() }) }); verzoeken.length = 0;
  await pakket.pakketRonde(); assert.equal(verzoeken.length, 0, "niet vaker dan nodig"); await pakket.pakketRonde(Date.now() + UUR);
  l = ok(await call("GET", "/api/pakketten")); assert.equal(l.items[0].klaar, true);
  // Na de bewaartijd is hij weg, en de mail haalt hem niet terug.
  await pakket.pakketRonde(Date.now() + 16 * DAG); assert.equal(ok(await call("GET", "/api/pakketten")).items.length, 0);
  pakket.keuzes.zet(1, { mailTot: 0 }); assert.equal(pakket.zoekInMail(1), 0);
  // Met de hand mag wel. Een vervoerder die naar een andere site doorstuurt vertrouwen we niet.
  const id = ok(await call("POST", "/api/pakketten", { tekst: `kijk: ${CODE}`, naam: "Schoenen" })).ids[0]; assert.equal(ok(await call("PATCH", `/api/pakketten/${id}`, { naam: "Laarzen", klaar: true })).ok, true);
  assert.equal((await call("PATCH", `/api/pakketten/${id}`, { naam: "x" }, lid)).statusCode, 404); assert.equal((await call("DELETE", `/api/pakketten/${id}`, undefined, lid)).statusCode, 404);
  const d = ok(await call("POST", "/api/pakketten", { tekst: "05221234567890", vervoerder: "dpd" })).ids[0]; assert.match(ok(await call("GET", "/api/pakketten")).items.find((x: any) => x.id === d).fout, /andere site/);
  assert.match(ok(await call("POST", "/api/pakketten", { tekst: "05221234567890" }), 400).error, /Kies de vervoerder/);
  assert.equal(ok(await call("PUT", "/api/pakketten/instellingen", { postcode: "3011 aa", mail: false })).instellingen.postcode, "3011AA"); ok(await call("DELETE", `/api/pakketten/${id}`));
});

// ───────── Signalen ─────────

test("een webpagina en een feed lezen", () => {
  const html = `<title>Nieuws</title><script>document.write('<a href="/nieuws/in-script">x</a>')</script><a href="/nieuws/vrijlating-14-november-2026/"><b>Vrijlating zeehond</b> op zaterdag</a><a href="/nieuws/vrijlating-14-november-2026/#foto">foto</a>
    <A HREF='/openingstijden'>Openingstijden</A><a href="https://anders.nl/x">weg</a><a href="mailto:a@b.nl">mail</a><a href="javascript:x()">js</a><a href="#top">boven</a><a href="https://www.voorbeeld.nl/nieuws">zelf</a>`;
  const p = pagina.leesHtml(html, "https://voorbeeld.nl/nieuws"); assert.equal(p.titel, "Nieuws");
  assert.deepEqual(p.links.filter((l) => !l.adres.endsWith("/nieuws")), [{ adres: "https://voorbeeld.nl/nieuws/vrijlating-14-november-2026/", titel: "Vrijlating zeehond op zaterdag" }, { adres: "https://voorbeeld.nl/openingstijden", titel: "Openingstijden" }]);
  assert.equal(pagina.slak("https://x.nl/nieuws/vrijlating-zeehond/"), "vrijlating zeehond"); assert.ok(pagina.past("In het CAFÉ", ["cafe"]) && !pagina.past("iets", ["cafe"]) && pagina.past("alles", []));
  assert.deepEqual(pagina.leesFeed(`<?xml version="1.0"?><rss><channel><title>Krant</title><item><title>Een &amp; ander</title><link>https://krant.nl/1</link></item></channel></rss>`), { titel: "Krant", links: [{ adres: "https://krant.nl/1", titel: "Een & ander" }] });
  assert.equal(pagina.leesFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>B</title><link rel="self" href="https://a.nl/s"/><link href="https://a.nl/b"/></entry></feed>`)!.links[0].adres, "https://a.nl/b"); assert.equal(pagina.leesFeed("<html>"), null);
  assert.match(pagina.stukje("Een lange inleiding over het centrum. Dan volgt de vrijlating van de zeehond op het strand bij Renesse en nog veel meer tekst erna.", ["vrijlating"], 60), /vrijlating/);
  const t = Date.now(); pagina.leesHtml("<a href=/x".repeat(100_000), "https://a.nl/"); assert.ok(Date.now() - t < 3000);
});

test("een datum vinden in een Nederlandse tekst", () => {
  const nu = "2026-11-16", d = (s: string, v = nu) => { const x = pagina.datumUit(s, v); return `${x.dag} ${x.tijd}`.trim(); };
  for (const [s, uit] of [["Vrijlating zeehond op zaterdag 14 november 2026", "2026-11-14"], ["Op 21 nov. laten we Bobby vrij om 14.00 uur bij Renesse", "2026-11-21 14:00"], ["Nieuwjaarsduik op 3 januari", "2027-01-03"], ["Afgelopen 12 november was het druk", "2026-11-12"],
    ["Geplaatst op 11-11-2026. De vrijlating is op 5 december 2026 om 10:30.", "2026-12-05 10:30"], ["Geplaatst op 11-11-2026, verder niets", "2026-11-11"], ["Kom op 31 februari of 0 maart", ""], ["Er zijn 14 zeehonden en 3 pups", ""], ["29 februari 2028", "2028-02-29"], ["29 februari 2027", ""],
    ["28 NOVEMBER vanaf 13 uur", "2026-11-28 13:00"], ["Op 20 november 2026 kost het € 14.50 per persoon", "2026-11-20"], ["1 mrt", "2027-03-01"], ["2 sept", "2026-09-02"]]) assert.equal(d(s), uit, s);
  assert.equal(d("28 december", "2026-01-03"), "2025-12-28"); assert.equal(d("5 januari", "2025-12-30"), "2026-01-05");
});

test("een website volgen: wat er al stond is oud nieuws, daarna één melding per bericht", async () => {
  const a = (s: string) => `<a href="/nieuws/${s}">${s.replaceAll("-", " ")}</a>`, zet = (...s: string[]) => paginas.set("/nieuws", { body: s.map(a).join("") }), nu = Date.now(); zet("oud-vrijlating", "kalender");
  assert.match(ok(await call("POST", "/api/signalen/bronnen", { adres: `${basis}/bestaat-niet` }), 400).error, /bestaat niet/); assert.equal(ok(await call("GET", "/api/signalen")).bronnen.length, 0);
  const { id } = ok(await call("POST", "/api/signalen/bronnen", { adres: `${basis}/nieuws`, naam: "Zeehonden", woorden: ["vrijlating", "Vrijlating ", "x"] })), kijk = async (t: number) => { await signalen.signaalRonde(t); return ok(await call("GET", "/api/signalen")); };
  assert.deepEqual((await kijk(nu)).berichten, []);
  zet("nieuwe-vrijlating", "agenda", "oud-vrijlating"); paginas.set("/nieuws/nieuwe-vrijlating", { body: "<p>De vrijlating is op 5 december 2026 om 10:30 op het strand.</p>" });
  assert.equal((await kijk(nu + UUR)).berichten.length, 0, "nog niet aan de beurt"); let s = await kijk(nu + 7 * UUR);
  assert.deepEqual(s.berichten.map((b: any) => [b.titel, b.dag, b.tijd, b.bronNaam, b.open]), [["nieuwe vrijlating", "2026-12-05", "10:30", "Zeehonden", true]]); assert.equal((await kijk(nu + 14 * UUR)).berichten.length, 1);
  assert.deepEqual(meldingen("signalen.nieuw").map((m) => m.titel), ["nieuwe vrijlating"]); ok(await call("PATCH", `/api/signalen/${s.berichten[0].id}`, { open: false }));
  paginas.set("/nieuws", { status: 500 }); for (const u of [21, 23, 26, 30]) await kijk(nu + u * UUR); s = await kijk(nu + 30 * UUR); assert.equal(s.bronnen[0].fouten, 4); assert.equal(meldingen("signalen.stuk").length, 1);
  assert.match(ok(await call("POST", "/api/signalen/bronnen", { adres: "https://192.168.1.1/" }), 400).error, /niet via internet/); assert.equal((await call("DELETE", `/api/signalen/bronnen/${id}`, undefined, lid)).statusCode, 404); ok(await call("DELETE", `/api/signalen/bronnen/${id}`));
});

// ───────── Onderweg en klein ─────────

test("parkeerplek met een waarschuwing vooraf", async () => {
  const nu = Date.now(), p = ok(await call("POST", "/api/mijn-auto/plekken", { lat: 52.1, lon: 4.3, straal: 8.4, notitie: "P2, rij 14", sinds: nu, tot: nu + UUR }));
  eenvoudig.parkeerRonde(nu); assert.equal(meldingen("auto.parkeren").length, 0); eenvoudig.parkeerRonde(nu + 50 * 60_000); eenvoudig.parkeerRonde(nu + 51 * 60_000); assert.deepEqual(meldingen("auto.parkeren").map((m) => m.tekst), ["P2, rij 14"]);
  const { id, gemaakt: _g, moment: _m, ...rest } = p; assert.ok(ok(await call("PUT", `/api/mijn-auto/plekken/${id}`, { ...rest, weg: nu + 1 })).weg); assert.equal((await call("PUT", `/api/mijn-auto/plekken/${id}`, rest, lid)).statusCode, 404);
  ok(await call("DELETE", `/api/mijn-auto/plekken/${id}`)); assert.equal(ok(await call("POST", "/api/mijn-auto/plekken", { id, ...rest })).id, id, "Ongedaan maken"); assert.equal((await call("POST", "/api/mijn-auto/plekken", { id, ...rest }, lid)).statusCode, 409);
});

test("routes: de lijst zonder punten, de punten apart", async () => {
  const punten = Array.from({ length: 50 }, (_, i) => [52 + i / 1e4, 4, null, 1e12 + i * 1000]), r = ok(await call("POST", "/api/mijn-routes/routes", { naam: "Duinen", soort: "fietsen", begin: 1e12, meter: 545, duur: 49000, punten }));
  assert.equal(ok(await call("GET", "/api/mijn-routes/routes")).items[0].punten, undefined); assert.equal(ok(await call("GET", `/api/mijn-routes/routes/${r.id}/punten`)).punten.length, 50); assert.equal((await call("GET", `/api/mijn-routes/routes/${r.id}/punten`, undefined, lid)).statusCode, 404);
  ok(await call("PATCH", `/api/mijn-routes/routes/${r.id}`, { naam: "Meijendel" })); assert.deepEqual(ok(await call("GET", "/api/mijn-routes/routes")).items.map((x: any) => [x.naam, x.meter]), [["Meijendel", 545]]);
});

test("klembord: alleen van jezelf, en het verloopt", async () => {
  ok(await call("POST", "/api/klembord", { tekst: "hallo", toestel: "Computer", uren: 1 })); assert.equal(ok(await call("GET", "/api/klembord", undefined, lid)).items.length, 0); assert.equal(ok(await call("GET", "/api/klembord")).items[0].tekst, "hallo");
  for (let i = 0; i < 25; i++) ok(await call("POST", "/api/klembord", { tekst: `t${i}` })); assert.equal(ok(await call("GET", "/api/klembord")).items.length, 20);
  eenvoudig.ruimKlembord(Date.now() + 25 * UUR); assert.equal(ok(await call("GET", "/api/klembord")).items.length, 0);
});

test("toiletten in de buurt, en het bestand moet kloppen", async () => {
  const { BIT } = toiletten, gz = zlib.gzipSync(JSON.stringify({ datum: "2026-12-14", plekken: [["a", 52.1, 4.3, "toilet", BIT.toilet | BIT.gratis, "Strand", "24/7"], ["b", 52.2, 4.3, "douche", BIT.douche, "", ""], ["c", 52.1001, 4.3, "horeca", BIT.toilet | BIT.klanten, "Café", ""]] }));
  toiletten.bron.adres = `${basis}/wc`; paginas.set("/wc/toiletten-nl.json.gz", { body: gz }); paginas.set("/wc/meta.json", { body: JSON.stringify({ sha256: "0".repeat(64) }) });
  assert.equal((await call("POST", "/api/toiletten", { lat: 52.1, lon: 4.3 })).statusCode, 503); paginas.set("/wc/meta.json", { body: JSON.stringify({ sha256: crypto.createHash("sha256").update(gz).digest("hex") }) });
  const r = ok(await call("POST", "/api/toiletten", { lat: 52.1, lon: 4.3 })); assert.deepEqual(r.items.map((x: any) => [x.naam, x.meter]), [["Strand", 0], ["Café", 11]]); assert.equal(ok(await call("POST", "/api/toiletten", { lat: 52.1, lon: 4.3, klanten: false })).items.length, 1);
  assert.equal(ok(await call("POST", "/api/toiletten", { lat: 52.1, lon: 4.3, filters: ["douche"] })).items[0].id, "b"); toiletten.vergeetVoorTests(); paginas.delete("/wc/meta.json"); assert.equal(ok(await call("POST", "/api/toiletten", { lat: 52.1, lon: 4.3 })).items.length, 2, "van de eigen schijf");
});

test("muziek herkennen met je eigen sleutel, die nergens terugkomt", async () => {
  muziek.bron.adres = `${basis}/audd`; const audio = Buffer.alloc(3000).toString("base64"), hoor = () => call("POST", "/api/muziek/herken", { audio });
  assert.match(ok(await hoor(), 400).error, /sleutel/); ok(await call("PUT", "/api/muziek/sleutel", { sleutel: "geheime-sleutel-123" }));
  const zet = (o: object) => paginas.set("/audd", { type: "application/json", body: JSON.stringify(o) }); zet({ status: "success", result: null }); assert.equal(ok(await hoor()).gevonden, false);
  zet({ status: "success", result: { artist: "Band", title: "Lied", album: "Plaat", release_date: "1999-01-01", song_link: "javascript:x" } }); assert.deepEqual((({ artiest, titel, jaar, link }) => [artiest, titel, jaar, link])(ok(await hoor())), ["Band", "Lied", "1999", ""]);
  zet({ status: "error", error: { error_code: 900 } }); assert.match(ok(await hoor(), 400).error, /klopt niet/);
  const l = await call("GET", "/api/muziek"); assert.equal(l.json().items.length, 1); assert.ok(!l.body.includes("geheime-sleutel"));
});

test("waar gaat deze link heen", async () => {
  paginas.set("/kort", { naar: "/tussen" }); paginas.set("/tussen", { body: `<meta http-equiv=refresh content="0;url=/eind">` }); paginas.set("/eind", { body: `<title>Het einde</title>${"x".repeat(200_000)}` });
  const r = ok(await call("POST", "/api/veilig-openen/volg", { adres: `${basis}/kort` })); assert.deepEqual([r.stappen.map((s: string) => s.replace(basis, "")), r.titel, r.gestopt], [["/kort", "/tussen", "/eind"], "Het einde", ""]);
  paginas.set("/rond", { naar: "/rond" }); assert.match(ok(await call("POST", "/api/veilig-openen/volg", { adres: `${basis}/rond` })).gestopt, /steeds door/); paginas.set("/binnen", { naar: "https://10.0.0.1/" }); assert.match(ok(await call("POST", "/api/veilig-openen/volg", { adres: `${basis}/binnen` })).gestopt, /niet via internet/);
});

test("een pagina die zelf doorstuurt", () => {
  assert.equal(stuurtDoor(`<meta http-equiv="refresh" content="0; url=https://a.example/?x=1&amp;y=2">`), "https://a.example/?x=1&y=2");
  assert.equal(stuurtDoor(`<script>window.location.href = "https:\\/\\/b.example/"</script>`), "https://b.example/"); assert.equal(stuurtDoor(`<script>location.replace('/verder')</script>`), "/verder");
  assert.equal(stuurtDoor(`<script>location='/x'</script>${"x".repeat(7000)}`), null); assert.equal(stuurtDoor("<p>gewoon</p>"), null);
});

test("uitzetten verbergt alles, en wie weggaat neemt zijn gegevens mee", async () => {
  ok(await call("POST", "/api/klembord", { tekst: "van lid" }, lid)); ok(await call("PUT", "/api/gebruik", { onderdelen: { klembord: false } })); assert.equal((await call("GET", "/api/klembord", undefined, lid)).statusCode, 404);
  assert.equal(db.prepare("SELECT COUNT(*) FROM persoonlijk WHERE user_id = ?").pluck().get(lidId), 1); deleteUserData(lidId); assert.equal(db.prepare("SELECT COUNT(*) FROM persoonlijk WHERE user_id = ?").pluck().get(lidId), 0);
});

test("check-in: de cloud kent alleen dagen en tijden, en herinnert één keer per moment", async () => {
  const { checkinRonde } = await import("../src/persoonlijk/gezondheid.js"), zet = (body: unknown) => call("PUT", "/api/kluis/checkin-wekker", body), moment = { dagen: [1, 2, 3, 4, 5], maanddag: 0, tijd: "21:00" };
  ok(await zet({ momenten: [moment], zone: "Europe/Amsterdam" }), 404); // staat nog uit
  ok(await call("PUT", "/api/uitbreidingen/checkin", { aan: true })); ok(await zet({ momenten: [{ ...moment, vraag: "Hoe voel je je?" }], zone: "Europe/Amsterdam" }), 400);
  ok(await zet({ momenten: [moment], zone: "Europe/Amsterdam" }));
  const op = (iso: string) => { checkinRonde(Date.parse(iso)); return meldingen("checkin.moment").length; };
  assert.equal(op("2026-12-25T19:59:00Z"), 0); assert.equal(op("2026-12-25T20:01:00Z"), 1); assert.equal(op("2026-12-25T20:02:00Z"), 1); // 21:00 in Nederland is 20:00 UTC
  assert.equal(op("2026-12-26T20:01:00Z"), 1); assert.equal(op("2026-12-28T20:45:00Z"), 1); // zaterdag, en te laat
  assert.equal(op("2026-07-01T19:01:00Z"), 2); assert.equal(meldingen("checkin.moment")[0].link, "deel/checkin");
});
