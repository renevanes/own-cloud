/** Facturen: van open uren naar een vaste factuur met een doorlopend nummer, een pdf en een e-factuur. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { XMLParser, XMLValidator } from "fast-xml-parser";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "facturen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { draagOver } = await import("../src/vertrek/index.js");
const { telOp, regelBedrag, ibanGoed, btwGoed, leesNummer, HEEL } = await import("../src/facturen/rekenen.js");
const { leesAdres } = await import("../src/facturen/index.js");

const TABELLEN = ["facturen", "factuur_bron", "factuur_betalingen", "factuur_bedrijf", "factuur_logos", "klant_factuur", "klanten", "klant_projecten", "uren", "ritten"], NU = "2027-01-20";
let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", lidId = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar, headers = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => ok(await call(method, url, body, token));
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => ok(await call(method, url, body, token), code).error as string;
const BEDRIJF = { naam: "Studio Łukasz & Zn.", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91 ABNA 0417 1643 00", volgende: "2027-0001", jaar: "2027" };
const klant = (b: object = {}, token = eigenaar) => doe("POST", "/api/klanten", { naam: "Bakkerij <Jansen>", adressen: ["jan@jansen.test"], plaats: "Dorpsstraat 1, 1234 AB Zeist", tarief: 9000, kvk: "87654321", ...b }, token);
const uren = (k: any, dag: string, minuten: number, tekst = "Ontwerp") => doe("POST", "/api/uren", { klant: k.id, dag, minuten, tekst });
const regel = (o: object = {}) => ({ tekst: "Advies", aantal: HEEL, eenheid: "stuk", prijs: 10000, btw: "hoog", ...o });
const maak = async (k: any, regels: object[] = [regel()], extra = {}) => { const f = await doe("POST", "/api/facturen", { klant: k.id }); return doe("PATCH", `/api/facturen/${f.id}`, { regels, ...extra }); };
const vast = (f: any, dag = NU) => doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: dag });
const pdfTekst = (pdf: Buffer) => { const f = path.join(tmp, "x.pdf"); fs.writeFileSync(f, pdf); return execFileSync("pdftotext", ["-layout", f, "-"]).toString(); };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  lidId = (await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(async () => { for (const t of TABELLEN) db.prepare(`DELETE FROM ${t}`).run(); await doe("PUT", "/api/facturen/bedrijf", BEDRIJF); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("rekenen: per regel op de cent, btw over het totaal per tarief", () => {
  assert.equal(regelBedrag({ aantal: 13333, prijs: 9000 }), 12000); assert.equal(regelBedrag({ aantal: -13333, prijs: 9000 }), -12000);
  const r = [{ prijs: 333, btw: "hoog" }, { prijs: 333, btw: "hoog" }, { prijs: 1000, btw: "laag" }].map((x) => regel(x)) as never[];
  assert.deepEqual(telOp(r), { excl: 1666, btw: 230, incl: 1896, per: [{ soort: "hoog", pct: 21, grondslag: 666, btw: 140 }, { soort: "laag", pct: 9, grondslag: 1000, btw: 90 }] });
  assert.deepEqual(telOp(r, true), { excl: 1666, btw: 0, incl: 1666, per: [{ soort: "vrij", pct: 0, grondslag: 1666, btw: 0 }] });
  assert.ok(ibanGoed("NL91 ABNA 0417 1643 00")); assert.ok(!ibanGoed("NL91 ABNA 0417 1643 01")); assert.ok(ibanGoed("BE68539007547034"));
  assert.ok(btwGoed("NL123456789B01")); assert.ok(!btwGoed("NL123456789")); assert.ok(btwGoed("BE0123456789"));
  assert.deepEqual(leesNummer("2027-0043", "2027"), { reeks: "{jaar}-", cijfers: 4, begin: 43, beginReeks: "2027-" });
  assert.deepEqual(leesNummer("20270043", "2027"), { reeks: "{jaar}", cijfers: 4, begin: 43, beginReeks: "2027" }); assert.equal(leesNummer("F-125", "2027")!.reeks, "F-"); assert.equal(leesNummer("abc", "2027"), null);
  assert.deepEqual(leesAdres("Dorpsstraat 1a, 1234ab  Zeist"), { straat: "Dorpsstraat 1a", postcode: "1234 AB", plaats: "Zeist" }); assert.equal(leesAdres("Utrecht").plaats, "Utrecht");
});

test("van open uren en ritten naar een factuur, en weer los", async () => {
  const k = await klant(), p = await doe("POST", `/api/klanten/${k.id}/projecten`, { naam: "Site", tarief: 10000 });
  await uren(k, "2027-01-04", 80); await uren(k, "2027-01-05", 40); await uren(k, "2027-01-06", 60, "Overleg"); await uren(k, "2027-02-01", 60, "Later");
  await doe("POST", "/api/uren", { klant: k.id, project: p.id, dag: "2027-01-07", minuten: 30, tekst: "Bouw" });
  const rit = await doe("POST", "/api/ritten", { klant: k.id, dag: "2027-01-05", van: "Thuis", naar: "Zeist", meters: 12000, retour: true });
  const open = await doe("GET", `/api/facturen/open?klant=${k.id}`); assert.equal(open.items.length, 6); assert.equal(open.ritten, false);
  const f = await doe("POST", "/api/facturen", { klant: k.id, tot: "2027-01-31", ritten: true });
  assert.deepEqual(f.regels.map((r: any) => [r.tekst, r.aantal, r.eenheid, r.prijs]), [["Ontwerp", 20000, "uur", 9000], ["Overleg", 10000, "uur", 9000], ["Site: Bouw", 5000, "uur", 10000], ["Reiskosten", 240000, "km", 25]]);
  assert.deepEqual([f.van, f.tot, f.excl, f.btw, f.incl], ["2027-01-04", "2027-01-07", 32600, 6846, 39446]); assert.equal((await doe("GET", `/api/facturen/open?klant=${k.id}`)).ritten, true);
  assert.equal(await fout(409, "POST", "/api/facturen", { klant: k.id, tot: "2027-01-31", ritten: true }), "Er staan geen open uren meer voor deze klant"); assert.equal((await doe("GET", "/api/facturen")).totaal, 1);
  await fout(409, "DELETE", `/api/ritten/${rit.id}`); const u = (await doe("GET", `/api/uren?klant=${k.id}`)).items.find((x: any) => x.tekst === "Overleg"); await fout(409, "DELETE", `/api/uren/${u.id}`); await fout(409, "POST", "/api/uren/heropenen", { moment: u.gefactureerd });
  // Een regel eraf: die uren staan weer open, de rest niet.
  await doe("PATCH", `/api/facturen/${f.id}`, { regels: f.regels.filter((r: any) => r.tekst !== "Overleg") });
  assert.deepEqual((await doe("GET", `/api/facturen/open?klant=${k.id}`)).items.map((x: any) => x.dag), ["2027-01-06", "2027-02-01"]);
  const g = await doe("POST", `/api/facturen/${f.id}/uren`, { tot: "2027-12-31" }); assert.equal(g.regels.length, 5); assert.equal(g.tot, "2027-02-01");
  // Verzonnen of dubbele uren tellen niet.
  const h = await doe("PATCH", `/api/facturen/${f.id}`, { regels: [{ ...g.regels[0], bron: [g.regels[0].bron[0], g.regels[0].bron[0], "uur:00000000-0000-0000-0000-000000000000"] }] }); assert.equal(h.regels[0].bron.length, 1);
  await doe("DELETE", `/api/facturen/${f.id}`); assert.equal((await doe("GET", `/api/facturen/open?klant=${k.id}`)).items.length, 6); assert.equal(db.prepare("SELECT COUNT(*) FROM factuur_bron").pluck().get(), 0);
});

test("definitief: doorlopend nummer, en daarna verandert er niets meer", async () => {
  const k = await klant(), a = await maak(k), b = await maak(k); assert.equal(a.wordt, "2027-0001".replace("2027", new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }).slice(0, 4)));
  assert.equal((await vast(b)).nummer, "2027-0001"); const x = await vast(a); assert.deepEqual([x.nummer, x.datum, x.vervalt, x.open], ["2027-0002", NU, "2027-02-19", 12100]);
  assert.equal((await vast(await maak(k), "2028-01-03")).nummer, "2028-0001");
  await fout(409, "PATCH", `/api/facturen/${a.id}`, { tekst: "Anders" }); await fout(409, "DELETE", `/api/facturen/${a.id}`); await fout(409, "POST", `/api/facturen/${a.id}/definitief`, { vandaag: NU });
  const eerst = (await call("GET", `/api/facturen/${a.id}/pdf`)).rawPayload;
  await doe("PATCH", `/api/klanten/${k.id}`, { naam: "Andere naam" }); await doe("PUT", "/api/facturen/bedrijf", { naam: "Nieuw BV", straat: "Elders 9", kor: true });
  assert.ok(eerst.equals((await call("GET", `/api/facturen/${a.id}/pdf`)).rawPayload)); assert.equal((await doe("GET", `/api/facturen/${a.id}`)).aan.naam, "Bakkerij <Jansen>");
  await fout(409, "DELETE", `/api/klanten/${k.id}`);
});

test("een eigen reeks: verder waar je was, en nooit twee keer hetzelfde nummer", async () => {
  const k = await klant(); assert.equal((await doe("PUT", "/api/facturen/bedrijf", { volgende: "F2027/118", jaar: "2027" })).volgende, "F2027/118");
  assert.equal((await vast(await maak(k))).nummer, "F2027/118"); assert.equal((await vast(await maak(k))).nummer, "F2027/119"); assert.equal((await vast(await maak(k), "2028-02-01")).nummer, "F2028/001");
  assert.equal(await fout(409, "PUT", "/api/facturen/bedrijf", { volgende: "F2027/118", jaar: "2027" }), "Dat nummer is al geweest. Het eerste vrije nummer is F2027/120.");
  await fout(400, "PUT", "/api/facturen/bedrijf", { volgende: "zonder", jaar: "2027" });
});

test("zonder verplichte gegevens wordt een factuur niet definitief", async () => {
  await fout(400, "PUT", "/api/facturen/bedrijf", { iban: "NL00BANK0123456789" }); await fout(400, "PUT", "/api/facturen/bedrijf", { btw: "123" }); await fout(400, "PUT", "/api/facturen/bedrijf", { kvk: "123" });
  const k = await klant({ plaats: "Zeist" }), f = await maak(k, [regel({ btw: "verlegd" })]);
  assert.deepEqual(f.controle.fouten.map((x: any) => x.waar), ["klant", "klant"]); await fout(400, "POST", `/api/facturen/${f.id}/definitief`, { vandaag: NU });
  await doe("PUT", `/api/klanten/${k.id}/factuur`, { straat: "Rue 1", postcode: "1000", plaats: "Brussel", land: "BE", btw: "BE 0123.456.789", kvk: "" }); assert.equal((await vast(f)).btw, 0);
  await doe("PUT", "/api/facturen/bedrijf", { btw: "" }); assert.equal((await maak(k)).controle.fouten[0].waar, "bedrijf");
  await doe("PUT", "/api/facturen/bedrijf", { kor: true }); const kor = await maak(k); assert.deepEqual([kor.controle.fouten.length, kor.incl], [0, 10000]);
  assert.match(pdfTekst((await call("GET", `/api/facturen/${kor.id}/pdf`)).rawPayload), /artikel 25 Wet OB/);
  assert.match((await fout(400, "POST", `/api/facturen/${(await maak(k, [regel(), regel({ aantal: -2 * HEEL })])).id}/definitief`, { vandaag: NU })), /creditfactuur/);
  const laat = await maak(k, [regel()], { tot: "2026-11-30", datum: NU }); assert.equal(laat.controle.let.length, 1);
});

test("betalen en crediteren: wat er open staat klopt altijd", async () => {
  const k = await klant(); await uren(k, "2027-01-04", 60); const f = await vast(await doe("POST", "/api/facturen", { klant: k.id, tot: "2027-01-31" })); assert.equal(f.incl, 10890);
  let l = await doe("GET", "/api/facturen?wat=open&vandaag=2027-03-01"); assert.deepEqual([l.stand.open, l.stand.telaat, l.stand.aantalTelaat, l.totaal], [10890, 10890, 1, 1]);
  const deel = await doe("POST", `/api/facturen/${f.id}/betaald`, { dag: NU, bedrag: 5000 }); assert.equal(deel.open, 5890);
  assert.equal((await doe("POST", `/api/facturen/${f.id}/betaald`, { dag: NU })).open, 0); await fout(409, "POST", `/api/facturen/${f.id}/betaald`, { dag: NU });
  for (const b of (await doe("GET", `/api/facturen/${f.id}`)).betalingen) await doe("DELETE", `/api/factuur-betalingen/${b.id}`);
  const c = await doe("POST", `/api/facturen/${f.id}/credit`); assert.equal((await doe("POST", `/api/facturen/${f.id}/credit`)).id, c.id); assert.equal(c.heropen, true); assert.equal((await doe("GET", `/api/facturen/${f.id}`)).open, 10890);
  await doe("PATCH", `/api/facturen/${c.id}`, { regels: [regel({ prijs: 20000 })] }); assert.match(await fout(400, "POST", `/api/facturen/${c.id}/definitief`, { vandaag: NU }), /niet meer crediteren/);
  await doe("PATCH", `/api/facturen/${c.id}`, { regels: c.regels }); const cv = await vast(c); assert.equal(cv.nummer, "2027-0002"); assert.deepEqual(cv.creditVan, { id: f.id, nummer: "2027-0001", datum: NU });
  l = await doe("GET", "/api/facturen?wat=open"); assert.equal(l.stand.open, 0); await fout(409, "POST", `/api/facturen/${f.id}/credit`); await fout(400, "POST", `/api/facturen/${c.id}/credit`);
  assert.equal((await doe("GET", `/api/facturen/open?klant=${k.id}`)).items.length, 1); // de uren staan weer open
  assert.match(pdfTekst((await call("GET", `/api/facturen/${c.id}/pdf`)).rawPayload), /Creditfactuur[\s\S]*2027-0001[\s\S]*-108,90/);
});

test("de pdf: leesbaar, met vreemde namen, een logo en meer bladzijden", async () => {
  const png = await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.5 } } }).png().toBuffer();
  assert.ok(ok(await call("PUT", "/api/facturen/logo", png, eigenaar, { "content-type": "application/octet-stream" })).logo); ok(await call("PUT", "/api/facturen/logo", Buffer.from("geen beeld"), eigenaar, { "content-type": "application/octet-stream" }), 400);
  const k = await klant({ naam: "Čapek ’t Hoekje €" }), f = await vast(await maak(k, Array.from({ length: 60 }, (_, i) => regel({ tekst: `Regel ${i + 1} ${"lang ".repeat(i % 20)}` }))));
  const r = await call("GET", `/api/facturen/${f.id}/pdf`), t = pdfTekst(r.rawPayload); assert.match(String(r.headers["content-disposition"]), /^inline; filename="2027-0001\.pdf"/);
  for (const s of ["Studio Łukasz & Zn.", "Čapek ’t Hoekje €", "Dorpsstraat 1", "20 januari 2027", "19 februari 2027", "Regel 60", "€ 7.260,00", "NL91 ABNA 0417 1643 00", "NL123456789B01"]) assert.ok(t.includes(s), s);
  assert.match(t, /Bladzijde 1 van [3-6]/); assert.equal((await call("GET", "/api/facturen/voorbeeld.pdf")).statusCode, 200);
  await doe("PUT", `/api/klanten/${k.id}/factuur`, { taal: "en" }); assert.match(pdfTekst((await call("GET", `/api/facturen/${(await maak(k)).id}/pdf`)).rawPayload), /Invoice \(draft\)[\s\S]*Due date/);
});

test("de e-factuur: geldige XML met dezelfde bedragen, en de pdf erin", async () => {
  const k = await klant(), c = await maak(k); await fout(409, "GET", `/api/facturen/${c.id}/efactuur`);
  const f = await vast(await maak(k, [regel({ tekst: "Snij & <b>vouw</b>" }), regel({ aantal: 25000, eenheid: "uur", prijs: 8550, btw: "laag" })])), r = await call("GET", `/api/facturen/${f.id}/efactuur`);
  assert.equal(XMLValidator.validate(r.body), true); const x = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false }).parse(r.body).Invoice;
  assert.equal(x.ID, "2027-0001"); assert.equal(x.InvoiceLine[0].Item.Name, "Snij & <b>vouw</b>"); assert.equal(x.InvoiceLine[1].InvoicedQuantity["#text"], "2.5"); assert.equal(x.LegalMonetaryTotal.PayableAmount["#text"], (f.incl / 100).toFixed(2));
  assert.deepEqual(x.TaxTotal.TaxSubtotal.map((s: any) => [s.TaxCategory.Percent, s.TaxAmount["#text"]]), [["21", "21.00"], ["9", "19.24"]]);
  assert.ok(Buffer.from(x.AdditionalDocumentReference.Attachment.EmbeddedDocumentBinaryObject["#text"], "base64").equals((await call("GET", `/api/facturen/${f.id}/pdf`)).rawPayload));
  if (process.env.EFACTUREN) { // voorbeelden voor de officiële controle
    const be = await klant({ naam: "Boulangerie", adressen: [], kvk: "" }); await doe("PUT", `/api/klanten/${be.id}/factuur`, { straat: "Rue 1", postcode: "1000", plaats: "Brussel", land: "BE", btw: "BE0123456789", taal: "en" });
    const stuk = async (naam: string, y: any) => { const d = await vast(y); fs.writeFileSync(path.join(process.env.EFACTUREN!, `${naam}.xml`), (await call("GET", `/api/facturen/${d.id}/efactuur`)).body); fs.writeFileSync(path.join(process.env.EFACTUREN!, `${naam}.pdf`), (await call("GET", `/api/facturen/${d.id}/pdf`)).rawPayload); return d; };
    for (const btw of ["hoog", "nul", "verlegd", "eu", "export", "vrij"]) await stuk(btw, await maak(be, [regel({ btw }), regel({ aantal: -5000, btw })], { van: "2027-01-01", tot: "2027-01-15", kenmerk: "PO-1", tekst: "Bedankt voor de opdracht." }));
    await stuk("credit", await doe("POST", `/api/facturen/${(await stuk("gemengd", await maak(k, [regel(), regel({ tekst: "Ontwerp van het nieuwe logo, met drie rondes en een presentatie op kantoor", aantal: 13333, eenheid: "uur", prijs: 9000, btw: "laag" })]))).id}/credit`));
    await doe("PUT", "/api/facturen/bedrijf", { kor: true, btw: "" }); await stuk("kor", await maak(k));
  }
});

test("ieder zijn eigen facturen; weg is weg, en overdragen houdt de nummers", async () => {
  const k = await klant(), f = await vast(await maak(k)); await fout(404, "GET", `/api/facturen/${f.id}`, undefined, lid); assert.equal((await call("GET", `/api/facturen/${f.id}/pdf`, undefined, lid)).statusCode, 404); assert.equal((await doe("GET", "/api/facturen", undefined, lid)).totaal, 0);
  assert.equal((await doe("GET", "/api/zoeken?q=2027-0001")).delen?.find?.((d: any) => d.soort === "facturen")?.items.length ?? 1, 1);
  await doe("PUT", "/api/facturen/bedrijf", BEDRIJF, lid); const lk = await klant({}, lid), lf = await doe("POST", "/api/facturen", { klant: lk.id }, lid); await doe("PATCH", `/api/facturen/${lf.id}`, { regels: [regel()] }, lid);
  assert.equal((await doe("POST", `/api/facturen/${lf.id}/definitief`, { vandaag: NU }, lid)).nummer, "2027-0001");
  db.transaction(() => draagOver(lidId, 1))(); assert.equal((await doe("GET", "/api/facturen")).totaal, 2); assert.equal((await vast(await maak(k))).nummer, "2027-0002");
  await klant({}, lid); deleteUserData(lidId); for (const t of ["facturen", "factuur_bedrijf", "klanten"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t} WHERE user_id = ?`).pluck().get(lidId), 0, t);
});
