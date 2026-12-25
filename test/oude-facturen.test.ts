/** Facturen uit een ander programma: de lijst lezen, pdf's erbij zoeken, doornummeren, en niets naar de boekhouding. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oudefacturen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { leesGeld, leesLijst } = await import("../src/facturen/oud.js");
const { db } = await import("../src/db.js");
const { pdfVoor } = await import("../src/facturen/index.js");
const { drainInkoop } = await import("../src/inkoop/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, token = "", pdftotext = true;
try { execFileSync("pdftotext", ["-v"], { stdio: "ignore" }); } catch { pdftotext = false; }
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(body) ? { "content-type": "application/octet-stream" } : {}) } }); assert.equal(r.statusCode, code, r.body.slice(0, 300)); return r.headers["content-type"]?.toString().includes("json") ? r.json() : r.rawPayload; };
const pdf = (naam: string, inhoud: Buffer) => doe("POST", `/api/facturen-inlezen/pdf?naam=${encodeURIComponent(naam)}`, inhoud);
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Mijn Zaak", straat: "Dorp 1", postcode: "1234 AB", plaats: "Zeist", kvk: "12345678", btw: "NL001234567B01", iban: "NL91ABNA0417164300" }); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("bedragen zoals programma's ze schrijven", () => {
  assert.deepEqual(["€ 1.234,56", "1,234.56", "1234.5", "1.234", "-12", "12,00-", "1.234.567", "0", "", "twaalf", "121.0000"].map(leesGeld), [123456, 123456, 123450, 123400, -1200, -1200, 123456700, 0, null, null, 12100]);
});
test("kolommen, en regels die niet kloppen", () => {
  const l = leesLijst('Factuurnummer;Factuurdatum;Contact;Totaalprijs exclusief btw;Totaalprijs inclusief btw;Status\n2026-0041;5-10-2026;Jansen BV;"1.000,00";"1.210,00";betaald\n2026-0042;2026-11-02 00:00;Jansen BV;100;121;openstaand\n2026-0043;x;Jansen BV;100;121;\n2026-0044;1-12-2026;Jansen BV;100;150;\n2026-0045;1-12-2026;Jansen BV;1;1,21;concept\n7;1-1-2026;A;1;1,21;\n7;1-1-2026;A;1;1,21;\n;1-1-2026;A;1;1,21;\n');
  assert.deepEqual(l.goed.map((o) => [o.nummer, o.datum, o.incl, o.btw, o.betaald]), [["2026-0041", "2026-10-05", 121000, 21000, { dag: null, bedrag: 121000 }], ["2026-0042", "2026-11-02", 12100, 2100, { dag: null, bedrag: 0 }]]);
  assert.deepEqual(l.fout.map((f) => f.nummer), ["2026-0043", "2026-0044", "7", ""]);
  assert.throws(() => leesLijst("Factuurnummer;Datum;Klant;Totaal\n1;1-1-2026;A;5"), /hoeveel btw/); assert.throws(() => leesLijst("a;b\n1;2"), /factuurnummer/);
  assert.equal(leesLijst("Factuurnummer;Datum;Klant;Totaal\n1;1-1-2026;A;5", true).goed[0].btw, 0);
});

test("inlezen: eerst kijken, daarna doornummeren, zonder iets dubbel", async () => {
  await doe("POST", "/api/klanten", { naam: "Jansen BV", adressen: ["info@jansen.nl"] });
  const tekst = "Factuurnummer;Factuurdatum;Vervaldatum;Klant;Excl;Btw;Incl;Openstaand\n2026-0041;5-10-2026;19-10-2026;Jansen BV;1000;210;1210;0\n2026-0042;2-11-2026;16-11-2026;Pietersen;100;21;121;21\n2026-0043;3-11-2026;;Pietersen;-100;-21;-121;0\n";
  const kijk = await doe("POST", "/api/facturen-inlezen", { tekst }); assert.deepEqual([kijk.nieuw, kijk.klanten, kijk.van, kijk.tot], [3, 1, "2026-10-05", "2026-11-03"]); assert.equal((await doe("GET", "/api/facturen")).items.length, 0);
  await doe("POST", "/api/facturen-inlezen", { tekst, bewaar: true }); const l = (await doe("GET", "/api/facturen")).items as { id: string; nummer: string; soort: string; open: number; betaald: number; klant: string }[];
  assert.deepEqual(l.map((f) => [f.nummer, f.soort, f.betaald, f.open]), [["2026-0043", "credit", 0, 0], ["2026-0042", "factuur", 10000, 2100], ["2026-0041", "factuur", 121000, 0]]);
  assert.equal((await doe("POST", "/api/facturen-inlezen", { tekst, bewaar: true })).bekend, 3);
  const jaar = await doe("GET", "/api/geld/jaar?jaar=2026&vandaag=2026-12-25"); assert.equal(jaar.omzet, 100000); assert.equal(jaar.let.gaten, 0);
  assert.equal((await doe("GET", "/api/facturen/bedrijf?jaar=2026")).volgende, "2026-0044"); assert.equal((await doe("GET", "/api/facturen/bedrijf?jaar=2027")).volgende, "2027-0001");
  const oud = l.find((f) => f.nummer === "2026-0041")!, f = await doe("GET", `/api/facturen/${oud.id}`); assert.deepEqual(f.oud, { pdf: false }); assert.deepEqual([f.excl, f.btw, f.incl], [100000, 21000, 121000]);
  await doe("GET", `/api/facturen/${oud.id}/pdf`, undefined, 404); await doe("GET", `/api/facturen/${oud.id}/efactuur`, undefined, 409);
  // Zonder pdf komt er ook geen zelfgemaakte in de bewaarmap.
  await drainInkoop(); assert.equal(db.prepare("SELECT COUNT(*) FROM bewaard").pluck().get(), 0);
});

test("pdf's: op naam bij de lijst, op tekst een nieuwe, en niets van een ander", { skip: !pdftotext && "pdftotext ontbreekt" }, async () => {
  const klant = (await doe("GET", "/api/klanten")).items.find((k: { naam: string }) => k.naam === "Jansen BV").id, id = (await doe("GET", "/api/facturen")).items.find((f: { nummer: string }) => f.nummer === "2026-0041").id;
  // Een echte pdf van onszelf, en daarna doen alsof die ergens anders vandaan komt.
  await doe("PUT", `/api/klanten/${klant}/factuur`, { straat: "Markt 1", postcode: "3500 AA", plaats: "Utrecht" });
  const c = await doe("POST", "/api/facturen", { klant }); await doe("PATCH", `/api/facturen/${c.id}`, { datum: "2026-11-20", regels: [{ tekst: "Advies", aantal: 20000, eenheid: "uur", prijs: 10000, btw: "hoog" }] }); await doe("POST", `/api/facturen/${c.id}/definitief`, { vandaag: "2026-11-20" });
  const echt = pdfVoor(1, c.id); db.prepare("DELETE FROM facturen WHERE id = ?").run(c.id);
  const erbij = await pdf("Factuur 2026-0041.pdf", Buffer.from("%PDF-1.4\nleeg")); assert.deepEqual([erbij.status, erbij.id], ["erbij", id]); assert.ok((await doe("GET", `/api/facturen/${id}/pdf`)).subarray(0, 5).equals(Buffer.from("%PDF-")));
  const nieuw = await pdf("scan.pdf", echt); assert.deepEqual([nieuw.status, nieuw.nummer, nieuw.klant, nieuw.incl], ["nieuw", "2026-0044", "Jansen BV", 24200]); assert.equal((await pdf("scan.pdf", echt)).status, "bekend");
  assert.equal((await doe("GET", "/api/facturen/bedrijf?jaar=2026")).volgende, "2026-0045");
  await doe("PUT", "/api/facturen/bedrijf", { kvk: "87654321", btw: "NL999999999B99", iban: "" }); await doe("DELETE", `/api/facturen-inlezen/${nieuw.id}`); assert.match((await pdf("scan.pdf", echt)).reden, /eigen KVK/);
  await doe("POST", "/api/facturen-inlezen/pdf?naam=a.pdf", Buffer.from("geen"), 400);
  assert.equal(db.prepare("SELECT COUNT(*) FROM bewaard").pluck().get(), 1);
  assert.ok(db.prepare("SELECT 1 FROM files WHERE name LIKE '2026-10-05 Jansen BV 2026-0041%'").get());
});
