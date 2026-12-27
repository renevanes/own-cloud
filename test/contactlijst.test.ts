/** Contacten uit een lijst van Outlook, Google of Excel: de kolommen herkennen, wie er al is aanvullen, en daarna niets onthouden. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "contactlijst-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { alsTekst, leesLijst } = await import("../src/contacten/lijst.js");
const { detailsVan } = await import("../src/contacten/kaart.js");
const { processTakeout, newProgress } = await import("../src/import/takeout.js");

let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const doe = async (url: string, body: unknown, code = 200) => { const r = await app.inject({ method: "POST", url, payload: body as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const csv = (rijen: string[][], s = ",") => rijen.map((r) => r.map((v) => (/["\n,;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(s)).join("\r\n") + "\r\n";
const hier = () => (db.prepare("SELECT name, vcard FROM contacts WHERE user_id = 1 ORDER BY name").all() as { name: string; vcard: string }[]).map((c) => ({ naam: c.name, ...detailsVan(c.vcard) }));

before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const OUTLOOK = csv([
  ["First Name", "Middle Name", "Last Name", "Title", "Nickname", "Surname Yomi", "E-mail Address", "E-mail 2 Address", "Home Phone", "Business Phone", "Mobile Phone", "Home Fax", "Company", "Job Title", "Business Street", "Business City", "Business State", "Business Postal Code", "Business Country/Region", "Home Street", "Home City", "Home Postal Code", "Home Country/Region", "Web Page", "Birthday", "Notes", "Categories"],
  ["Anna", "de", "Vries", "Dr.", "An", "", "anna@voorbeeld.test", "anna@werk.test", "", "020 1234567", "+31 6 12345678", "030 999", "Bakker, Zoon & Co", "Inkoper", "Kade 1", "Rotterdam", "ZH", "3011 AA", "Nederland", "Dorpsstraat 5", "Ons Dorp", "1234 AB", "Nederland", "https://anna.test", "4/12/1985", "Regel een\nregel \"twee\"", "Vrienden;Sport"],
  ["", "", "", "", "", "", "", "", "", "0101112233", "", "", "Loodgieter Jansen", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
  ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "alleen een notitie", ""],
]);

test("Outlook: alle velden op hun plek, en zeggen wat niet meekomt", () => {
  const l = leesLijst(OUTLOOK); assert.deepEqual([l.mensen.length, l.leeg, l.over], [2, 1, ["Title", "Home Fax"]]); const [a, b] = l.mensen;
  assert.equal(a.naam, "Anna de Vries"); assert.equal(b.naam, "Loodgieter Jansen");
  assert.deepEqual(a.details.emails, [{ waarde: "anna@voorbeeld.test", soort: "" }, { waarde: "anna@werk.test", soort: "" }]); assert.deepEqual(a.details.phones, [{ waarde: "020 1234567", soort: "work" }, { waarde: "+31 6 12345678", soort: "cell" }]);
  assert.deepEqual(a.details.adressen!.map((x) => [x.soort, x.straat, x.postcode, x.plaats, x.regio, x.land]), [["work", "Kade 1", "3011 AA", "Rotterdam", "ZH", "Nederland"], ["home", "Dorpsstraat 5", "1234 AB", "Ons Dorp", "", "Nederland"]]);
  assert.deepEqual([a.details.verjaardag, a.details.bedrijf, a.details.groepen, a.details.notitie], ["1985-04-12", "Bakker, Zoon & Co", ["Vrienden", "Sport"], "Regel een\nregel \"twee\"\nFunctie: Inkoper\nBijnaam: An\nWebsite: https://anna.test"]);
});

test("Google, nu en vroeger: soort per rij, meer waarden in een vak en labels", () => {
  const nu = leesLijst(csv([
    ["First Name", "Middle Name", "Last Name", "Phonetic First Name", "Nickname", "File As", "Organization Name", "Organization Title", "Birthday", "Notes", "Photo", "Labels", "E-mail 1 - Label", "E-mail 1 - Value", "Phone 1 - Label", "Phone 1 - Value", "Phone 2 - Label", "Phone 2 - Value", "Address 1 - Label", "Address 1 - Formatted", "Address 1 - Street", "Address 1 - City", "Address 1 - PO Box", "Address 1 - Region", "Address 1 - Postal Code", "Address 1 - Country", "Address 1 - Extended Address", "Website 1 - Label", "Website 1 - Value"],
    ["Bram", "", "Klein", "", "", "", "", "", "--03-09", "", "https://lh3.test/foto.jpg", "Familie ::: * myContacts", "* Work", "bram@werk.test ::: bram@thuis.test", "Mobile", "0611111111 ::: 0622222222", "Home", "0301234567", "Home", "Laan 2\n3500 AB Utrecht\nNL", "Laan 2", "Utrecht", "", "", "3500 AB", "NL", "", "", ""],
  ])).mensen[0];
  assert.deepEqual([nu.naam, nu.details.verjaardag, nu.details.groepen], ["Bram Klein", "--03-09", ["Familie"]]); assert.deepEqual(nu.details.emails!.map((e) => `${e.soort} ${e.waarde}`), ["work bram@werk.test", "work bram@thuis.test"]); assert.deepEqual(nu.details.phones!.map((e) => `${e.soort} ${e.waarde}`), ["cell 0611111111", "cell 0622222222", "home 0301234567"]);
  assert.deepEqual(nu.details.adressen!.map((x) => [x.soort, x.straat, x.postcode, x.plaats, x.land]), [["home", "Laan 2", "3500 AB", "Utrecht", "NL"]]);
  const toen = leesLijst(csv([["Name", "Given Name", "Additional Name", "Family Name", "Group Membership", "E-mail 1 - Type", "E-mail 1 - Value", "Phone 1 - Type", "Phone 1 - Value", "Address 1 - Type", "Address 1 - Formatted", "Organization 1 - Name"], ["Cor de Boer", "Cor", "de", "Boer", "* myContacts ::: Club", "* Home", "cor@x.test", "Work", "010", "Work", "Straat 1, Stad", "Zaak"]])).mensen[0];
  assert.deepEqual([toen.naam, toen.details.groepen, toen.details.bedrijf, toen.details.emails![0].soort, toen.details.adressen![0].straat], ["Cor de Boer", ["Club"], "Zaak", "home", "Straat 1, Stad"]);
});

test("een Nederlandse lijst uit Excel: puntkomma's, oude tekens, dag voor maand en een los huisnummer", () => {
  const t = alsTekst(Buffer.from(`sep=;\r\n${csv([["Voornaam", "Tussenvoegsel", "Achternaam", "E-mailadres", "Mobiele telefoon", "Telefoon op werk", "Straat", "Huisnummer", "Postcode", "Woonplaats", "Geboortedatum", "Schoenmaat"], ["Zoë", "van der", "Hé", "'=zoe@x.test", "06-12345678", "", "Kerkweg", "12a", "1000 AA", "Één", "4-12-1985", "38"], ["Zoë", "van der", "Hé", "'=zoe@x.test", "06-12345678", "", "Kerkweg", "12a", "1000 AA", "Één", "4-12-1985", "39"]], ";")}`, "latin1")), l = leesLijst(t), z = l.mensen[0];
  assert.deepEqual([l.mensen.length, l.over], [1, ["Schoenmaat"]]); assert.deepEqual([z.naam, z.details.verjaardag, z.details.phones, z.details.adressen!.map((a) => [a.straat, a.plaats])], ["Zoë van der Hé", "1985-12-04", [{ waarde: "06-12345678", soort: "cell" }], [["Kerkweg 12a", "Één"]]]);
  assert.throws(() => leesLijst("datum;bedrag\n1-1-2026;12,50\n"), /geen contacten/); assert.throws(() => leesLijst("naam;bedrag\nJan;12,50\n"), /geen contacten/);
});

test("overnemen: eerst alleen kijken, wie er al is wordt aangevuld, en nog eens inlezen geeft niets dubbel", async () => {
  await doe("/api/contacts", { name: "Vries, Anna de", phone: "0612345678" }); const kijk = await doe("/api/contacts/inlezen", { tekst: OUTLOOK });
  assert.deepEqual([kijk.aantal, kijk.leeg, kijk.over, kijk.voorbeeld[0]], [2, 1, ["Title", "Home Fax"], { naam: "Anna de Vries", sub: "anna@voorbeeld.test · 020 1234567" }]); assert.equal(hier().length, 1);
  assert.deepEqual(await doe("/api/contacts/inlezen", { tekst: OUTLOOK, bewaar: true }), { nieuw: 1, bekend: 1, mislukt: 0 }); const na = hier(); assert.deepEqual(na.map((c) => c.naam), ["Loodgieter Jansen", "Vries, Anna de"]); assert.equal(na[1].emails.length, 2); assert.equal(na[1].phones.length, 2);
  assert.deepEqual(await doe("/api/contacts/inlezen", { tekst: OUTLOOK, bewaar: true }), { nieuw: 0, bekend: 2, mislukt: 0 }); assert.deepEqual(hier(), na); assert.equal(db.prepare("SELECT COUNT(*) FROM contact_bron").pluck().get(), 0, "de lijst zelf onthouden we niet");
  const kaart = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Dirk\\, bakker\r\nTEL:0401234567\r\nEND:VCARD\r\n"; assert.deepEqual((await doe("/api/contacts/inlezen", { tekst: kaart })).voorbeeld, [{ naam: "Dirk, bakker", sub: "" }]); assert.deepEqual(await doe("/api/contacts/inlezen", { tekst: kaart, bewaar: true }), { nieuw: 1, bekend: 0, mislukt: 0 });
  await doe("/api/contacts/inlezen", { tekst: "zomaar wat" }, 400);
});

test("via Importeren kan het ook, en veel mensen duren niet lang", async () => {
  const f = path.join(tmp, "contacts.csv"), los = csv([["Naam", "E-mail", "Telefoon"], ...Array.from({ length: 5000 }, (_, i) => [`Mens Nummer${i}`, `mens${i}@x.test`, `06${String(10_000_000 + i)}`])]); fs.writeFileSync(f, los);
  const p = newProgress(), start = Date.now(); await processTakeout([{ name: "contacts.csv", path: f }], path.join(tmp, "werk"), p, () => {}); assert.deepEqual(p.contacts, { added: 5000, skipped: 0, failed: 0 }); assert.ok(Date.now() - start < 20_000);
});
