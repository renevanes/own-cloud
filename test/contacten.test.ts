import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-contacten-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "contact.test"; process.env.MAIL_FROM = "owner@contact.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { importVCards, parseVCard } = await import("../src/dav.js");
const { detailsVan, metDetails, dagVan } = await import("../src/contacten/kaart.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const kaart = (...r: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...r, "END:VCARD", ""].join("\r\n");
const alle = async () => ok(await call("GET", "/api/contacts")) as any[];
const groepen = async () => ok(await call("GET", "/api/contact-dubbel")).groepen as any[][];
const schoon = () => db.prepare("DELETE FROM contacts").run();

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("verjaardagen in elke schrijfwijze, en onzin wordt niets", () => {
  for (const [in_, uit] of [["19850412", "1985-04-12"], ["1985-04-12", "1985-04-12"], ["1985-04-12T00:00:00Z", "1985-04-12"], ["--0412", "--04-12"], ["1604-04-12", "--04-12"], ["20240229", "2024-02-29"], ["--0229", "--02-29"], ["20230229", ""], ["1985", ""], ["ooit", ""]]) assert.equal(dagVan(in_), uit, in_);
});

test("alleen wat verandert wijzigt op de kaart; onbekende regels en eigen namen blijven staan", () => {
  const k = kaart("FN:Anna", "N:;Anna;;;", "item1.EMAIL;TYPE=INTERNET:anna@x.test", "item1.X-ABLabel:Vereniging", 'TEL;TYPE="cell,voice":+31 6 12345678', "ADR;TYPE=HOME:;2 hoog;Dorpsstraat 1\\, achter;Utrecht;;3511 AA;Nederland", "X-SKYPE:anna.x", "NOTE:lange\\nnotitie");
  const d = detailsVan(k);
  assert.deepEqual([d.emails, d.phones, d.notitie], [[{ waarde: "anna@x.test", soort: "" }], [{ waarde: "+31 6 12345678", soort: "cell" }], "lange\nnotitie"]);
  assert.equal(d.adressen[0].straat, "Dorpsstraat 1, achter"); assert.equal(d.adressen[0].extra, "2 hoog");
  assert.equal(metDetails(k, d), k);
  const n = metDetails(k, { ...d, emails: [...d.emails, { waarde: "werk@x.test", soort: "work" }], verjaardag: "--04-12", bedrijf: "Jansen; Zn" });
  for (const r of ["item1.EMAIL;TYPE=INTERNET:anna@x.test", "item1.X-ABLabel:Vereniging", "EMAIL;TYPE=work:werk@x.test", "BDAY;X-APPLE-OMIT-YEAR=1604:1604-04-12", "ORG:Jansen\\; Zn", "X-SKYPE:anna.x"]) assert.ok(n.includes(r + "\r\n"), r);
  assert.deepEqual([detailsVan(n).verjaardag, detailsVan(n).bedrijf], ["--04-12", "Jansen; Zn"]);
  const weg = metDetails(k, { emails: [] }); assert.ok(!/EMAIL|X-ABLabel/i.test(weg)); assert.ok(weg.includes("X-SKYPE")); parseVCard(weg);
});

test("maken en wijzigen met alle gegevens; een oud scherm of telefoon zonder details haalt niets weg", async () => {
  const id = ok(await call("POST", "/api/contacts", { name: "Bram", details: { emails: [{ waarde: "bram@x.test", soort: "home" }, { waarde: " ", soort: "" }], phones: [{ waarde: "0301234567", soort: "work" }, { waarde: "0612345678", soort: "cell" }], verjaardag: "1990-02-03", adressen: [{ straat: "Laan 2", postcode: "1000 AA", plaats: "Zeist" }, { straat: "" }] } })).id;
  let c = (await alle())[0];
  assert.deepEqual([c.email, c.phone, c.details.emails.length, c.details.phones.length, c.details.adressen.length, c.details.verjaardag, c.vcard], ["bram@x.test", "0301234567", 1, 2, 1, "1990-02-03", undefined]);
  ok(await call("PUT", `/api/contacts/${id}`, { name: "Bram B", email: "nieuw@x.test", phone: "0301234567", revision: 1 }));
  c = (await alle())[0]; assert.deepEqual([c.name, c.email, c.details.phones.length, c.details.verjaardag], ["Bram B", "nieuw@x.test", 2, "1990-02-03"]);
  ok(await call("PUT", `/api/contacts/${id}`, { name: "Bram B", details: { ...c.details, emails: [], notitie: "hoi" }, revision: 2 }));
  c = (await alle())[0]; assert.deepEqual([c.email, c.details.emails, c.details.notitie, c.details.adressen[0].plaats], ["", [], "hoi", "Zeist"]);
  ok(await call("PUT", `/api/contacts/${id}`, { name: "x", details: { verjaardag: "1990-02-31" }, revision: 3 }), 400);
  ok(await call("PUT", `/api/contacts/${id}`, { name: "x", details: { verjaardag: "1990-02-03" }, revision: 1 }), 409);
  schoon();
});

test("wat de Android-app stuurt komt letterlijk zo terug, en alleen wat meegaat verandert", async () => {
  // Kwam er iets anders terug, dan ziet de app dat als iets wat de cloud niet bewaarde (ContactSamen.java).
  const adres = { straat: "Laan 2; achter, links", postbus: "Postbus 7", extra: "3 hoog", plaats: "'s-Hertogenbosch", regio: "NB\\Noord", postcode: "5211 AA", land: "Nederland", soort: "home" };
  const details = { emails: [{ waarde: "a+b@x.test", soort: "work" }, { waarde: "c@x.test", soort: "cell" }], phones: [{ waarde: "+31 6-12 34;ext=5", soort: "cell" }, { waarde: "*21*0612#,,3", soort: "" }, { waarde: "+31 6-12 34;ext=5", soort: "work" }],
    adressen: [adres, { ...adres, straat: "één regel\ntwee", postbus: "", soort: "" }], verjaardag: "--02-29", bedrijf: "Bakker, Zn; BV \\ co", notitie: "Regel 1\n\n  - twee; drie, vier\\n vijf 🎂\tzes:zeven" };
  const { id } = ok(await call("POST", "/api/contacts", { name: "Dora; Draad, \\ 🎂", details }));
  let c = (await alle())[0]; assert.deepEqual([c.name, c.details], ["Dora; Draad, \\ 🎂", { ...details, groepen: [] }]);
  ok(await call("PUT", `/api/contacts/${id}`, { name: c.name, revision: c.revision, details: { groepen: ["Familie"] } }));
  ok(await call("PUT", `/api/contacts/${id}`, { name: c.name, revision: c.revision + 1, details: { phones: details.phones.slice(1) } }));
  c = (await alle())[0]; assert.deepEqual(c.details, { ...details, phones: details.phones.slice(1), groepen: ["Familie"] });
  // Een oudere cloud weigert wat hij niet kent met 400; daarop stuurt de app het opnieuw zonder dat. Hetzelfde geldt voor een veld dat nog moet komen.
  ok(await call("PUT", `/api/contacts/${id}`, { name: c.name, revision: c.revision, details: { bijnaam: "D" } }), 400);
  schoon();
});

test("dubbele contacten: zelfde persoon wel, een gezin met één nummer niet", async () => {
  importVCards([kaart("FN:Anna de Vries", "TEL:0612345678", "EMAIL:anna@x.test", "BDAY:1985-04-12"), kaart("FN:Vries, Anna de", "TEL:020 1234567"), kaart("FN:+31612345678", "TEL:+31 6 12345678"),
    kaart("FN:Piet Bos", "TEL:030-7654321"), kaart("FN:Els Bos", "TEL:0307654321"), kaart("FN:Jan Smit", "BDAY:1950-01-01"), kaart("FN:Jan Smit", "BDAY:1980-05-05")].join(""), 1);
  const g = await groepen(); assert.equal(g.length, 1); assert.equal(g[0].length, 3); assert.equal(g[0][0].name, "Anna de Vries");
  schoon();
});

test("samenvoegen houdt alles, en is terug te draaien", async () => {
  importVCards([kaart("FN:Zoë Vos", "EMAIL:zoe@x.test", "TEL:0612345678", "NOTE:een"), kaart("FN:Zoe Vos", "EMAIL:ZOE@x.test", "EMAIL;TYPE=work:zoe@werk.test", "TEL:+31612345678", "BDAY:1991-01-02", "NOTE:twee", "item1.URL:https://zoe.test", "X-SKYPE:zoe")].join(""), 1);
  const [g] = await groepen(), r = ok(await call("POST", "/api/contact-dubbel/samen", { ids: g.map((c: any) => c.id) }));
  const [c, ...meer] = await alle(); assert.equal(meer.length, 0);
  assert.deepEqual([c.details.emails.length, c.details.phones.length, c.details.verjaardag, c.details.notitie.split("\n\n").sort()], [2, 1, "1991-01-02", ["een", "twee"]]);
  const vc = db.prepare("SELECT vcard FROM contacts").pluck().get() as string; assert.match(vc, /URL:https:\/\/zoe\.test\r\n/); assert.equal(vc.match(/^UID/gm)!.length, 1); assert.equal(vc.match(/^END:VCARD/gm)!.length, 1);
  assert.deepEqual(await groepen(), []);
  ok(await call("POST", "/api/contact-dubbel/terug", r.terug)); assert.equal((await alle()).length, 2);
  ok(await call("POST", "/api/contact-dubbel/terug", r.terug), 409);
  const weer = (await groepen())[0].map((x: any) => x.id);
  ok(await call("POST", "/api/contact-dubbel/apart", { ids: weer })); assert.deepEqual(await groepen(), []);
  ok(await call("POST", "/api/contact-dubbel/samen", { ids: [weer[0], "bestaat-niet"] }), 409);
});

test("een groep die een programma er zelf op zette, zoals Imported, zie je nergens; het contact en je eigen groepen blijven", async () => {
  schoon(); importVCards([kaart("FN:Anna", "EMAIL:anna@x.test", "CATEGORIES:Imported on 12/27/26,Familie"), kaart("FN:Bram", "EMAIL:bram@x.test", "CATEGORIES:imported"), kaart("FN:Cor", "EMAIL:cor@x.test", "CATEGORIES:Geïmporteerd op 27-12-2026 1,Importeurs")].join(""), 1);
  const lijst = await alle(), van = (n: string) => lijst.find((c: any) => c.name === n); assert.deepEqual(["Anna", "Bram", "Cor"].map((n) => van(n).details.groepen), [["Familie"], [], ["Importeurs"]]);
  assert.deepEqual(ok(await call("GET", "/api/mail/groepen")).map((g: any) => g.naam), ["Familie", "Importeurs"]);
  // Opslaan laat staan wat er op de kaart stond.
  ok(await call("PUT", `/api/contacts/${van("Anna").id}`, { name: "Anna", details: { ...van("Anna").details, groepen: ["Familie", "Club"] }, revision: 1 }));
  assert.match(db.prepare("SELECT vcard FROM contacts WHERE name='Anna'").pluck().get() as string, /^CATEGORIES:Imported on 12\/27\/26,Familie,Club\r$/m);
});

test("groepen: op de kaart, bij samenvoegen, en om in één keer te mailen", async () => {
  schoon(); importVCards([kaart("FN:Anna", "EMAIL:anna@x.test", "CATEGORIES:myContacts,Familie"), kaart("FN:Bram", "EMAIL:bram@x.test")].join(""), 1);
  const bram = (await alle()).find((c: any) => c.name === "Bram"), anna = (await alle()).find((c: any) => c.name === "Anna"); assert.deepEqual(anna.details.groepen, ["Familie"], "wat Google er zelf op zet, tonen we niet");
  ok(await call("PUT", `/api/contacts/${bram.id}`, { name: "Bram", details: { ...bram.details, groepen: ["familie", " Sport, club ", "sport club", ""] }, revision: 1 }));
  assert.deepEqual(ok(await call("GET", "/api/mail/groepen")), [{ naam: "Familie", adressen: ["Anna <anna@x.test>", "Bram <bram@x.test>"] }, { naam: "sport club", adressen: ["Bram <bram@x.test>"] }]);
  ok(await call("PUT", `/api/contacts/${anna.id}`, { name: "Anna", details: { ...anna.details, groepen: [] }, revision: 1 })); assert.match(db.prepare("SELECT vcard FROM contacts WHERE name='Anna'").pluck().get() as string, /^CATEGORIES:myContacts\r$/m);
  schoon();
});
