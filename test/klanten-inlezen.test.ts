/** Klanten uit een lijst van een ander programma: kolommen herkennen, eerst kijken, niets dubbel en niets overschrijven. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inlezen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { leesKlanten } = await import("../src/werk/inlezen.js");
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" }); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("kolommen van verschillende programma's", () => {
  const a = leesKlanten('\ufeffBedrijfsnaam;Voornaam;Achternaam;E-mailadres;Adres;Huisnummer;Postcode;Plaats;Land;KvK-nummer;BTW-nummer;Saldo\r\n"Jansen; Zonen";Piet;Jansen;Info@Jansen.nl;Dorpsstraat;12;1234 AB;Zeist;Nederland;12 34 56 78;nl001234567b01;5\r\n');
  assert.deepEqual([a.klanten[0].naam, a.klanten[0].adressen, a.klanten[0].kvk, a.klanten[0].factuur, a.over], ["Jansen; Zonen", ["info@jansen.nl"], "12345678", { straat: "Dorpsstraat 12", postcode: "1234 AB", plaats: "Zeist", land: "NL", mail: "info@jansen.nl", tav: "Piet Jansen" }, ["Saldo"]]);
  const b = leesKlanten("company_name,firstname,lastname,address1,zipcode,city,country,tax_number,send_invoices_to_email\nAcme,,,1 Road,1000,Brussel,Belgium,fout,geen mail\n,Eva,de Wit,,,,,,eva@gmail.com\n,,,x,,,,,\n");
  assert.deepEqual(b.klanten.map((k) => [k.naam, k.persoon, k.adressen, k.btw, k.factuur.land]), [["Acme", false, [], "", "BE"], ["Eva de Wit", true, ["eva@gmail.com"], "", undefined]]); assert.equal(b.zonderNaam, 1);
  assert.throws(() => leesKlanten("1;2;3\n4;5;6"), /geen kolom met namen/);
});

test("eerst kijken, dan bewaren; wie er al is wordt alleen aangevuld", async () => {
  const oud = (await doe("POST", "/api/klanten", { naam: "Bakker Bart", adressen: ["bart@bakker.nl"], telefoon: "030-1" })).id;
  const tekst = "Naam;E-mail;Telefoon;Adres;Postcode;Plaats;Klantnummer\nBart de Bakker;bart@bakker.nl;999;Markt 1;3500 AA;Utrecht;77\nNieuwe Zaak;a@nieuw.nl;;;;;\nNIEUWE ZAAK;;06-1;;;;\n=cmd|x;;;;;;\n";
  const kijk = await doe("POST", "/api/klanten-inlezen", { tekst }); assert.deepEqual([kijk.nieuw, kijk.bekend, kijk.dubbel], [2, 1, 1]); assert.equal((await doe("GET", "/api/klanten")).items.length, 1);
  await doe("POST", "/api/klanten-inlezen", { tekst, bewaar: true }); const l = (await doe("GET", "/api/klanten")).items; assert.equal(l.length, 3);
  const b = (await doe("GET", `/api/klanten/${oud}`)).klant ?? await doe("GET", `/api/klanten/${oud}`); assert.deepEqual([b.naam, b.telefoon, b.nummer], ["Bakker Bart", "030-1", "77"]); assert.equal((await doe("GET", `/api/klanten/${oud}/factuur`)).straat, "Markt 1");
  assert.equal(l.find((k: { naam: string }) => k.naam === "Nieuwe Zaak").telefoon, "06-1");
  const weer = await doe("POST", "/api/klanten-inlezen", { tekst, bewaar: true }); assert.equal(weer.nieuw, 0); assert.equal((await doe("GET", "/api/klanten")).items.length, 3);
});
