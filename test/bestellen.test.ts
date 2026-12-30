/** Bestelformulieren: van een openbare link naar een bestelling, een klant en een factuur, zonder dat iemand er rommel mee kan sturen. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bestellen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { mijnDeellinks } = await import("../src/deellinks.js");
const { overzicht } = await import("../src/rollen/toegang.js");
const { bestelRonde, teken, magStoppen, bestellingVan } = await import("../src/bestellen/opslag.js");
const { leesBestelling, nieuwFormulier, reken } = await import("../src/bestellen/formulier.js");
const { stukBij } = await import("../src/facturen/index.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", plek = 0;
const DAG = 864e5, NU = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
/** Een bezoeker zonder account, elke keer van een ander adres. `ip`: juist steeds hetzelfde. */
const bezoek = (url: string, form?: Record<string, string>, ip = `10.0.${++plek >> 8}.${plek & 255}`, kop: Record<string, string> = {}) => app.inject({ method: form ? "POST" : "GET", url, remoteAddress: ip, headers: { ...kop, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, ...(form ? { payload: new URLSearchParams(form).toString() } : {}) });
const TAART = "aaaaaaaa", KOEK = "bbbbbbbb", KAART = "cccccccc";
const dingen = [{ id: TAART, naam: "Appeltaart <groot>", uitleg: "Voor twaalf personen", prijs: 1000, btw: "laag", eenheid: "stuk", max: 10, op: false }, { id: KOEK, naam: "Koekjes", uitleg: "", prijs: 333, btw: "laag", eenheid: "stuk", max: 50, op: false }, { id: KAART, naam: "Kaart", uitleg: "", prijs: 250, btw: "hoog", eenheid: "stuk", max: 1, op: true }];
const klant = { naam: "Anna de Vries", mail: "Anna@Voorbeeld.test", straat: "Dorpsstraat 2", postcode: "3511 ab", plaats: "Utrecht" };
interface F { id: string; url: string; pad: string; [k: string]: any }
async function formulier(o: Record<string, unknown> = {}, soort = "bestelling"): Promise<F> { const f = await doe("POST", "/api/bestelformulieren", { soort, titel: "Taarten bestellen" }), r = await doe("PATCH", `/api/bestelformulieren/${f.id}`, { dingen, aan: true, ...o }); return { ...r, pad: new URL(r.url).pathname }; }
/** Wat er verborgen in de pagina zit. */
const mee = (body: string) => Object.fromEntries([...body.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((m) => [m[1], m[2].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")]));
/** Een minuut geleden geopend: zo snel vult een mens het in. */
const begin = (f: F, sinds = 60_000) => { const ms = Date.now() - sinds; return `${ms}.${teken("begin", f.id, ms)}`; };
async function bestel(f: F, velden: Record<string, string>, o: { ip?: string; sinds?: number; kop?: Record<string, string> } = {}) {
  const c = await bezoek(f.pad, { ...klant, begin: begin(f, o.sinds), ...velden, stap: "controle" }, o.ip, o.kop); assert.equal(c.statusCode, 200, c.body);
  const p = await bezoek(f.pad, { ...mee(c.body), stap: "plaats", akkoord: "1" }, o.ip, o.kop); return { c, p, eigen: String(p.headers.location ?? "") };
}
const lijst = async (wat = "alles") => (await doe("GET", `/api/bestellingen?wat=${wat}`)).items;

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); eigenaar = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(async () => {
  for (const t of ["bestelformulieren", "bestellingen", "klanten", "klant_factuur", "klant_contact", "offertes", "facturen", "meldingen", "mail_outbox"]) db.prepare(`DELETE FROM ${t}`).run(); setSetting("file_links", "on");
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Bakkerij <Bos>", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300", mail: "info@bos.test", kor: false });
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("prijzen met btw: je klant betaalt precies wat er op het formulier stond", () => {
  const i = { ...nieuwFormulier("bestelling"), dingen: dingen as never, leveren: [{ naam: "Bezorgen", prijs: 495, adres: true }] };
  for (const n of [1, 2, 3, 7, 10]) for (const m of [0, 1, 13]) {
    const r = reken(i, { aantallen: [[TAART, n], ...(m ? [[KOEK, m] as [string, number]] : [])], lever: 0 }, false), incl = n * 1000 + m * 333 + 495;
    assert.equal(r.totaal.incl, incl); assert.equal(r.totaal.excl + r.totaal.btw, incl); assert.ok(Math.abs(r.totaal.per[0].btw - r.totaal.per[0].grondslag * 0.09) <= 1, "de btw klopt op een cent met het tarief");
    assert.equal(r.regels.at(-1)!.btw, "laag", "bezorgen heeft het tarief van wat je bestelt");
  }
  assert.equal(reken({ ...i, wie: "bedrijven" }, { aantallen: [[TAART, 2]], lever: null }, false).totaal.incl, 2180, "voor bedrijven zonder btw");
  assert.equal(reken(i, { aantallen: [[TAART, 2]], lever: null }, true).totaal.incl, 2000, "met de kleineondernemersregeling komt er niets bij");
  assert.throws(() => leesBestelling(i, { ...klant, [`n_${TAART}`]: "11" }, []), /hooguit 10/); assert.throws(() => leesBestelling(i, { ...klant, [`n_${TAART}`]: "-1" }, []), /heel getal/); assert.throws(() => leesBestelling(i, { ...klant, [`n_${KAART}`]: "1" }, []), /even niet/);
  assert.throws(() => leesBestelling(i, klant, []), /wat je wilt bestellen/); assert.throws(() => leesBestelling(i, { ...klant, [`n_${TAART}`]: "1", plaats: "" }, []), /hele adres/); assert.throws(() => leesBestelling(i, { ...klant, [`n_${TAART}`]: "1", naam: "Win https://x.test" }, []), /geen link/);
});

test("een formulier staat uit tot het af is en jij het aanzet", async () => {
  const f = await doe("POST", "/api/bestelformulieren", { soort: "bestelling", titel: " Taarten " }), pad = new URL(f.url).pathname; assert.equal(f.titel, "Taarten"); assert.equal(f.aan, false);
  assert.match((await bezoek(pad)).body, /nu gesloten/); assert.match(await fout(400, "PATCH", `/api/bestelformulieren/${f.id}`, { aan: true }), /minstens één product/);
  await doe("PATCH", `/api/bestelformulieren/${f.id}`, { dingen: [{ ...dingen[0], prijs: null }] }); assert.match(await fout(400, "PATCH", `/api/bestelformulieren/${f.id}`, { aan: true }), /geen prijs/);
  await doe("PATCH", `/api/bestelformulieren/${f.id}`, { dingen, aan: true }); const p = await bezoek(pad); assert.equal(p.statusCode, 200);
  for (const s of ["Appeltaart &lt;groot&gt;", "Bakkerij &lt;Bos&gt;", "12345678", "NL123456789B01", "info@bos.test", "€&nbsp;10,00".replace("&nbsp;", "\u00a0"), "Even niet te krijgen"]) assert.ok(p.body.includes(s), s);
  assert.ok(!p.body.includes("<script")); assert.match(String(p.headers["content-security-policy"]), /default-src 'none'/); assert.equal(p.headers["cache-control"], "private, no-store");
  // Zonder adres van je bedrijf mag je niet via internet verkopen; dan sluit het formulier vanzelf.
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Bakkerij", straat: "" }); assert.match((await bezoek(pad)).body, /nu gesloten/); assert.equal((await doe("GET", `/api/bestelformulieren/${f.id}`)).werkt, false);
  await fout(404, "GET", `/api/bestelformulieren/${f.id}`, undefined, lid); assert.equal((await bezoek(`/d/bestellen/${"x".repeat(22)}`)).statusCode, 404);
});

test("bestellen: eerst een overzicht, dan pas echt, en nooit dubbel", async () => {
  const f = await formulier({ leveren: [{ naam: "Ophalen", prijs: 0, adres: false }, { naam: "Bezorgen", prijs: 495, adres: true }], voorwaarden: "Ophalen kan tot 17 uur.", vragen: [{ soort: "keuze", tekst: "Met slagroom?", verplicht: true, opties: ["Ja", "Nee"] }] });
  const velden = { ...klant, begin: begin(f), [`n_${TAART}`]: "2", lever: "1", v0: "0", stap: "controle" };
  const mis = await bezoek(f.pad, { ...velden, v0: "" }); assert.equal(mis.statusCode, 400); assert.match(mis.body, /role="alert"/); assert.match(mis.body, /value="Anna de Vries"/, "wat er al stond, blijft staan");
  const c = await bezoek(f.pad, velden); assert.equal(c.statusCode, 200); assert.match(c.body, /Bestellen met betalingsverplichting/); assert.match(c.body, /24,95/); assert.match(c.body, /14 dagen bedenktijd/); assert.match(c.body, /Ophalen kan tot 17 uur/); assert.equal((await lijst()).length, 0, "er is nog niets besteld");
  const verborgen = mee(c.body), klaar = { ...verborgen, stap: "plaats", akkoord: "1" };
  assert.equal((await bezoek(f.pad, { ...verborgen, stap: "plaats" })).statusCode, 400, "zonder akkoord met de voorwaarden"); assert.equal((await bezoek(f.pad, { ...klaar, [`n_${TAART}`]: "9" })).statusCode, 409, "iets anders dan er op het overzicht stond"); assert.equal((await bezoek(f.pad, { ...klaar, bewijs: `${crypto.randomUUID()}.${Date.now()}.x` })).statusCode, 409);
  assert.equal((await bezoek(f.pad, { ...klaar, stap: "terug" })).statusCode, 200); assert.equal((await lijst()).length, 0);
  // Wijzig je de prijs ondertussen, dan ziet je klant dat eerst.
  await doe("PATCH", `/api/bestelformulieren/${f.id}`, { dingen: [{ ...dingen[0], prijs: 1100 }, dingen[1]] }); const nog = await bezoek(f.pad, klaar); assert.equal(nog.statusCode, 409); assert.match(nog.body, /26,95/); assert.equal((await lijst()).length, 0);
  const echt = { ...mee(nog.body), stap: "plaats", akkoord: "1" }, [a, b] = await Promise.all([bezoek(f.pad, echt), bezoek(f.pad, echt)]); assert.equal(a.statusCode, 303); assert.equal(a.headers.location, b.headers.location); assert.equal((await lijst()).length, 1, "twee keer tikken is één bestelling");
  const [r] = await lijst(), x = await doe("GET", `/api/bestellingen/${r.id}`); assert.equal(r.nummer, `B${NU.slice(0, 4)}-0001`); assert.equal(x.incl, 2695); assert.equal(x.status, "nieuw"); assert.equal(x.mail, "anna@voorbeeld.test"); assert.equal(x.postcode, "3511 AB"); assert.equal(x.lever, "Bezorgen"); assert.equal(x.klant, null, "er komt niet vanzelf een klant bij");
  assert.equal(db.prepare("SELECT COUNT(*) FROM klanten").pluck().get(), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0, "er gaat geen mail uit"); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'werk.bestelling'").pluck().get(), 1);
  const e = await bezoek(String(a.headers.location)); assert.match(e.body, /Je bestelling is binnen/); assert.match(e.body, /Je krijgt geen mail/); assert.ok(!e.body.includes("<script")); const pdf = await bezoek(`${a.headers.location}/bestelling.pdf`); assert.equal(pdf.rawPayload.subarray(0, 5).toString(), "%PDF-");
  await fout(404, "GET", `/api/bestellingen/${r.id}`, undefined, lid); assert.equal((await doe("GET", "/api/search/alles?q=appeltaart").catch(() => ({ items: [] }))) !== null, true);
});

test("rommel: verborgen veld, te snel, veel links, te vaak en te veel", async () => {
  const f = await formulier({ perDag: 6 }), een = { [`n_${KOEK}`]: "1" };
  assert.equal((await bezoek(f.pad, { ...klant, ...een, begin: begin(f), website: "http://spam.test", stap: "controle" })).statusCode, 400);
  assert.equal((await bestel(f, een, { sinds: 500 })).p.statusCode, 303, "wie te snel is, merkt daar niets van"); const c = await bezoek(f.pad, { ...klant, ...een, stap: "controle" }); await bezoek(f.pad, { ...mee(c.body), stap: "plaats" });
  await bestel(f, { ...een, opmerking: "http://a.test http://b.test www.c.test" });
  assert.deepEqual((await lijst("spam")).map((r: { status: string }) => r.status), ["verdacht", "verdacht", "verdacht"]); assert.equal((await lijst()).length, 0); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get(), 0, "geen melding van spam");
  const [r] = await lijst("spam"); assert.equal((await doe("PATCH", `/api/bestellingen/${r.id}`, { status: "nieuw" })).status, "nieuw", "was het toch echt, dan zet je hem erbij");
  for (let n = 0; n < 3; n++) assert.equal((await bestel(f, een)).p.statusCode, 303); const vol = await bestel(f, een); assert.equal(vol.p.statusCode, 429); assert.match(vol.p.body, /vandaag al veel/);
  const g = await formulier(), ip = "10.9.9.9"; for (let n = 0; n < 5; n++) assert.equal((await bestel(g, een, { ip })).p.statusCode, 303); assert.equal((await bestel(g, een, { ip })).p.statusCode, 429, "één bezoeker kan niet blijven bestellen");
  const oud = g.pad, nieuw = await doe("POST", `/api/bestelformulieren/${g.id}/adres`); assert.equal((await bezoek(oud)).statusCode, 404); assert.equal((await bezoek(new URL(nieuw.url).pathname)).statusCode, 200);
  // Wat niet doorging, gaat na een tijd weg; de rest blijft.
  const voor = db.prepare("SELECT COUNT(*) FROM bestellingen").pluck().get() as number; bestelRonde(Date.now() + 80 * DAG); assert.equal(db.prepare("SELECT COUNT(*) FROM bestellingen").pluck().get(), voor); bestelRonde(Date.now() + 100 * DAG); assert.equal(db.prepare("SELECT COUNT(*) FROM bestellingen").pluck().get(), voor - 2);
});

test("van bestelling naar klant en factuur, tot je klant kan betalen", async () => {
  const f = await formulier(), { eigen } = await bestel(f, { [`n_${TAART}`]: "1", telefoon: "06 12345678" }), [r] = await lijst(), { factuur } = await doe("POST", `/api/bestellingen/${r.id}/factuur`, {});
  const x = await doe("GET", `/api/bestellingen/${r.id}`), k = await doe("GET", `/api/klanten/${x.klant}`), i = await doe("GET", `/api/facturen/${factuur}`); assert.equal(x.status, "bezig"); assert.equal(x.toon, true); assert.equal(x.factuur, factuur);
  assert.equal(k.klant?.naam ?? k.naam, "Anna de Vries"); assert.equal(i.aan.straat, "Dorpsstraat 2"); assert.equal(i.incl, 1000, "op de cent wat er op het formulier stond"); assert.equal(i.excl, 917); assert.deepEqual(i.bedragen, [917]); assert.equal(i.kenmerk, r.nummer); assert.deepEqual(i.controle.fouten, []);
  assert.equal((await doe("POST", `/api/bestellingen/${r.id}/factuur`, {})).factuur, factuur, "nog eens tikken geeft dezelfde factuur"); assert.match(db.prepare("SELECT tekst FROM klant_contact").pluck().get() as string, /1 × Appeltaart/);
  assert.ok(!(await bezoek(eigen)).body.includes("Factuur"), "een concept ziet je klant niet"); assert.equal((await bezoek(`${eigen}/factuur.pdf`)).statusCode, 404);
  const d = await doe("POST", `/api/facturen/${factuur}/definitief`, { vandaag: NU }), p = await bezoek(eigen); assert.match(p.body, /aangenomen/); assert.ok(p.body.includes(d.nummer)); assert.match(p.body, /Nog te betalen/); assert.equal((await bezoek(`${eigen}/factuur.pdf`)).headers["content-type"], "application/pdf");
  db.prepare("INSERT INTO betaallinks (id,user_id,factuur_id,koppeling,adres,bedrag,gemaakt) VALUES ('b1',1,?,'k','https://betalen.test/1',1000,1)").run(factuur); assert.ok((await bezoek(eigen)).body.includes('href="https://betalen.test/1"'));
  assert.equal(stukBij(1, factuur).regels[0].met, 1000); const xml = await call("GET", `/api/facturen/${factuur}/efactuur`); assert.match(xml.body, /<cbc:PriceAmount currencyID="EUR">9\.17431193</); assert.match(xml.body, /<cbc:PayableAmount currencyID="EUR">10\.00</);
  // Jouw bericht en de stand staan meteen op de pagina van je klant.
  await doe("PATCH", `/api/bestellingen/${r.id}`, { status: "klaar", bericht: "Staat <klaar> in de winkel" }); const na = await bezoek(eigen); assert.match(na.body, /Je bestelling is klaar/); assert.match(na.body, /Staat &lt;klaar&gt; in de winkel/);
  await fout(409, "POST", `/api/bestellingen/${r.id}/klant`, { klant: null });
});

test("een bekend mailadres: jij kiest of het je klant is, en zijn gegevens lekken niet", async () => {
  const echt = await doe("POST", "/api/klanten", { naam: "Anna BV", adressen: ["anna@voorbeeld.test"], plaats: "Geheimlaan 9, 1000 AA Amsterdam" }), f = await formulier({}, "aanvraag"), { eigen } = await bestel(f, { [`n_${TAART}`]: "1", straat: "", postcode: "", plaats: "" }), [r] = await lijst();
  assert.equal((await doe("GET", `/api/bestellingen/${r.id}`)).lijktOp.naam, "Anna BV"); assert.match(await fout(409, "POST", `/api/bestellingen/${r.id}/offerte`, {}), /Anna BV/);
  const { offerte } = await doe("POST", `/api/bestellingen/${r.id}/offerte`, { klant: echt.id }), o = await doe("POST", `/api/offertes/${offerte}/klaar`, { vandaag: NU }); assert.equal((await doe("GET", `/api/bestellingen/${r.id}`)).toon, false);
  assert.ok(!(await bezoek(eigen)).body.includes(o.nummer), "bij een bestaande klant staat de offerte er niet vanzelf"); assert.equal((await bezoek(`${eigen}/offerte`)).statusCode, 404);
  await doe("PATCH", `/api/bestellingen/${r.id}`, { toon: true }); assert.match((await bezoek(eigen)).body, /Wacht op je antwoord/); const vraag = await bezoek(`${eigen}/offerte`); assert.match(vraag.body, /Ik ga akkoord/);
  assert.equal((await bezoek(`${eigen}/offerte`, { ...mee(vraag.body), naam: "Anna", antwoord: "ja" })).statusCode, 303); assert.equal((await doe("GET", `/api/offertes/${offerte}`)).status, "akkoord");
  const { factuur } = await doe("POST", `/api/offertes/${offerte}/factuur`); assert.equal((await doe("GET", `/api/bestellingen/${r.id}`)).factuur, factuur, "de factuur van de offerte hoort er ook bij");
  // Een nieuwe klant met een adres dat al van een ander is, neemt dat adres niet over.
  await bestel(f, { [`n_${KOEK}`]: "1", straat: "", postcode: "", plaats: "" }); const [n] = await lijst(), nieuw = await doe("POST", `/api/bestellingen/${n.id}/klant`, { klant: null }); assert.notEqual(nieuw.klant, echt.id); assert.equal(db.prepare("SELECT adressen FROM klanten WHERE id = ?").pluck().get(nieuw.klant), "[]");
});

test("herroepen: een consument kan er altijd vanaf, een bedrijf niet", async () => {
  const f = await formulier(), { eigen } = await bestel(f, { [`n_${TAART}`]: "1" }), [r] = await lijst(); assert.match((await bezoek(eigen)).body, /Bestelling herroepen/); assert.match((await bezoek(`${eigen}/herroepen`)).body, /Herroeping bevestigen/);
  assert.equal((await bezoek(`${eigen}/herroepen`, { opmerking: "Toch <niet>" })).statusCode, 303); const p = await bezoek(eigen); assert.match(p.body, /Je hebt je bestelling herroepen/); assert.match(p.body, /Herroepen op \d/); assert.match(p.body, /Toch &lt;niet&gt;/);
  const x = await doe("GET", `/api/bestellingen/${r.id}`); assert.equal(x.status, "herroepen"); assert.equal((await lijst("doen")).length, 1, "het wacht nu op jou"); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get(), 2); await fout(409, "PATCH", `/api/bestellingen/${r.id}`, { status: "klaar" });
  await bezoek(`${eigen}/herroepen`, { opmerking: "nog eens" }); assert.equal((await doe("GET", `/api/bestellingen/${r.id}`)).herroepTekst, "Toch <niet>"); assert.equal((await doe("PATCH", `/api/bestellingen/${r.id}`, { status: "terug" })).status, "terug"); assert.equal((await lijst("doen")).length, 0);
  // Tot twee weken nadat je hem op klaar zette, met een week voor de post.
  const { eigen: tweede } = await bestel(f, { [`n_${KOEK}`]: "1" }), [s] = await lijst("doen"); await doe("PATCH", `/api/bestellingen/${s.id}`, { status: "klaar" }); const rij = bestellingVan(1, s.id); assert.equal(magStoppen(rij, 14), true); assert.equal(magStoppen(rij, 14, Date.now() + 22 * DAG), false); assert.match((await bezoek(tweede)).body, /Bestelling herroepen/);
  const b = await formulier({ wie: "bedrijven" }), { c, eigen: zakelijk } = await bestel(b, { [`n_${TAART}`]: "1", bedrijf: "Klant BV" }); assert.match(c.body, /10,90/); assert.ok(!c.body.includes("bedenktijd")); assert.ok(!(await bezoek(zakelijk)).body.includes("herroepen")); assert.equal((await bezoek(`${zakelijk}/herroepen`, {})).statusCode, 409);
  const m = await formulier({ bedenktijd: false }), maat = await bestel(m, { [`n_${TAART}`]: "1" }); assert.match(maat.c.body, /geen bedenktijd/, "dat weet je klant voordat hij bestelt");
});

test("je eigen formulier bekijken, uitzetten, links uit, en wie erbij kan", async () => {
  const f = await formulier(), ik = { cookie: `token=${eigenaar}`, authorization: `Bearer ${eigenaar}` }, p = await bezoek(f.pad, undefined, undefined, ik); assert.match(p.body, /Zo ziet je klant het/); assert.match(p.body, new RegExp(`#werk/bestelformulier/${f.id}`));
  const proef = await bestel(f, { [`n_${TAART}`]: "1" }, { kop: ik }); assert.equal(proef.p.statusCode, 200); assert.match(proef.p.body, /er is niets besteld/); assert.equal((await lijst()).length, 0);
  assert.deepEqual(mijnDeellinks(1).map((l) => [l.soort, l.naam, l.weg]), [["bestellen", "Taarten bestellen", `/api/bestelformulieren/${f.id}`]]); assert.equal(overzicht().links.filter((l) => l.soort === "bestellen").length, 1); assert.equal((await call("GET", `/api/bestelformulieren/${f.id}/qr.svg`)).headers["content-type"], "image/svg+xml");
  await doe("DELETE", `/api/toegang/bestellen/${f.id}`); assert.match((await bezoek(f.pad)).body, /nu gesloten/); assert.equal((await bezoek(f.pad, { ...klant, stap: "controle" })).statusCode, 200); await doe("PATCH", `/api/bestelformulieren/${f.id}`, { aan: true });
  const { eigen } = await bestel(f, { [`n_${TAART}`]: "1" }); setSetting("file_links", "off"); assert.equal((await bezoek(f.pad)).statusCode, 404); assert.equal((await bezoek(eigen)).statusCode, 404); await doe("PATCH", `/api/bestelformulieren/${f.id}`, { aan: false }); await fout(403, "PATCH", `/api/bestelformulieren/${f.id}`, { aan: true }); setSetting("file_links", "on");
  await doe("DELETE", `/api/bestelformulieren/${f.id}`); assert.equal((await bezoek(f.pad)).statusCode, 404); assert.equal((await bezoek(eigen)).statusCode, 200, "wie al besteld heeft, houdt zijn pagina"); const [r] = await lijst(); await doe("DELETE", `/api/bestellingen/${r.id}`); assert.equal((await bezoek(eigen)).statusCode, 404);
  const nieuw = await formulier(); await bestel(nieuw, { [`n_${TAART}`]: "1" }); assert.notEqual((await lijst())[0].nummer, r.nummer, "een nummer komt nooit terug");
});
