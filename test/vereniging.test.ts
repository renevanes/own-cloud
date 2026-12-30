/** Vereniging: leden, functies en wie wat mag, opzeggen, een lijst inlezen, nakijken en opruimen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vereniging-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "club.test", MAIL_FROM: "rene@club.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { zoekIn } = await import("../src/zoeken.js");
const { standVan } = await import("../src/stand.js");
const { boekjaar, eindeNa, leeftijd, plusDagen } = await import("../src/vereniging/basis.js");
const { leesDag, leesLedenlijst, splitsNaam } = await import("../src/vereniging/inlezen.js");
const { ruimOudLeden } = await import("../src/vereniging/ruim.js");
const { soortBij, jubileum } = await import("../src/vereniging/leden.js");
const { dagHier } = await import("../src/dag.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", sanne = "", tim = "", eva = "", sanneId = 0, timId = 0, evaId = 0, v = 0;
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.body.startsWith("{") || r.body.startsWith("[") ? r.json() : r.body; };
const doe = async (method: string, url: string, body?: unknown, token = sanne, code = 200) => ok(await call(method, `/api/vereniging${url}`, body, token), code);
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string]; };
const stand = async (token = sanne) => (await doe("GET", "", undefined, token)).deze, namen = async (vraag: string, token = sanne) => (await doe("GET", `/leden?v=${v}&${vraag}`, undefined, token)).items.map((l: any) => l.naam) as string[];
const jaar = Number(dagHier().slice(0, 4)), geboren = (n: number) => `${jaar - n}-01-01`;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); [evaId, eva] = await add("Eva");
  ok(await call("GET", "/api/vereniging"), 404); ok(await call("PUT", "/api/gebruik", { soort: "vereniging" }));
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("boekjaar, opzegtermijn, leeftijd en soorten", () => {
  assert.deepEqual(boekjaar("2027-03-05", 1), { van: "2027-01-01", tot: "2027-12-31", naam: "2027" }); assert.deepEqual(boekjaar("2027-03-05", 9), { van: "2026-09-01", tot: "2027-08-31", naam: "2026-2027" }); assert.equal(boekjaar("2027-09-01", 9).naam, "2027-2028");
  const wet = { boekjaar: 1, opzeg: { weken: 4, einde: "boekjaar" as const } };
  assert.equal(eindeNa("2027-06-01", wet), "2027-12-31"); assert.equal(eindeNa("2027-12-03", wet), "2027-12-31"); assert.equal(eindeNa("2027-12-04", wet), "2028-12-31", "te laat: dan een jaar later");
  assert.equal(eindeNa("2027-01-10", { boekjaar: 1, opzeg: { weken: 4, einde: "maand" } }), "2027-02-28"); assert.equal(eindeNa("2027-01-10", { boekjaar: 1, opzeg: { weken: 0, einde: "direct" } }), "2027-01-10");
  assert.equal(eindeNa("2027-07-10", { boekjaar: 9, opzeg: { weken: 4, einde: "boekjaar" } }), "2027-08-31");
  assert.deepEqual([leeftijd("2010-06-15", "2027-06-14"), leeftijd("2010-06-15", "2027-06-15"), leeftijd(null)], [16, 17, null]);
  const s = [["Lid", 18, null], ["Jeugd", null, 17], ["Erelid", null, null]].map(([naam, vanaf, tot], i) => ({ id: i + 1, naam, vanaf, tot, bedrag: 0, groep_id: 1, volgorde: i, weg: 0 })) as any[];
  assert.deepEqual([soortBij(s, geboren(30)), soortBij(s, geboren(9)), soortBij(s, null)], [1, 2, 3]); assert.deepEqual([jubileum(`${jaar - 25}-12-01`), jubileum(`${jaar - 24}-12-01`)], [25, null]);
});

test("de eigenaar maakt de vereniging en kiest het bestuur, maar ziet de leden niet", async () => {
  const leeg = await doe("GET", "", undefined, baas); assert.equal(leeg.deze, null); assert.equal(leeg.mensen.length, 4); await doe("GET", "", undefined, eva); await doe("POST", "", { naam: "Stiekem", bestuur: [] }, eva, 403);
  v = (await doe("POST", "", { naam: "Tennisclub De Bal", bestuur: [{ wie: sanneId, functie: 1 }, { wie: timId, functie: 2 }] }, baas)).id;
  const s = await stand(); assert.deepEqual([s.naam, s.functies, s.regelt], ["Tennisclub De Bal", ["Secretaris"], true]); assert.deepEqual(s.mag.sort(), ["bestuur", "leden", "leden-zien", "mail"]); assert.deepEqual((await stand(tim)).mag.sort(), ["geld", "geld-zien", "leden-zien", "mail"]);
  const b = await stand(baas); assert.deepEqual([b.mag, b.regelt, b.tel], [[], true, null]); await doe("GET", `/leden?v=${v}`, undefined, baas, 403); assert.equal((await doe("GET", "", undefined, eva)).deze, null); await doe("GET", `/leden?v=${v}`, undefined, eva, 404);
  assert.deepEqual(s.soorten.map((x: any) => x.naam), ["Lid", "Jeugdlid", "Erelid"]);
});

test("een lid erbij, wijzigen en zoeken; elke functie ziet en doet alleen wat erbij hoort", async () => {
  const voor = standVan(timId).vereniging, l = await doe("POST", "/leden", { v, voor: "Joost", tussen: "van", achter: "Dékker", geboren: geboren(40), mail: "joost@voorbeeld.test", straat: "Dorpsstraat 1", postcode: "1234ab", plaats: "Hoorn", iban: "NL91 ABNA 0417 1643 00", wijze: "incasso", teams: ["Heren 1", "Heren 1", " "], notitie: "Heeft de sleutel" });
  assert.notEqual(standVan(timId).vereniging, voor, "het scherm van de penningmeester ververst vanzelf"); assert.deepEqual([l.nummer, l.postcode, l.iban, l.teams, l.soort, l.leeftijd >= 39], [1, "1234 AB", "NL91ABNA0417164300", ["Heren 1"], (await stand()).soorten[0].id, true]); assert.match(l.mandaat, /^LID1-\d{8}$/); assert.equal(l.mandaat_op, dagHier());
  const kind = await doe("POST", "/leden", { v, voor: "Noor", achter: "Bakker", geboren: geboren(10), ouder: "Kees Bakker", oudermail: "kees@voorbeeld.test" }); assert.equal(kind.soort, (await stand()).soorten[1].id); assert.deepEqual(kind.mist, ["adres"]);
  for (const [w, zin] of [[{ voor: " " }, /naam/], [{ achter: "X", mail: "geen adres" }, /mailadres/], [{ achter: "X", iban: "NL00ABNA0417164300" }, /IBAN/], [{ achter: "X", geboren: "2999-01-01" }, /toekomst/], [{ achter: "X", nummer: 1 }, /lidnummer/]] as const) { const r = await call("POST", "/api/vereniging/leden", { v, ...w }, sanne); assert.ok(r.statusCode >= 400, r.body); assert.match(r.json().error, zin); }
  await doe("POST", "/leden", { v, achter: "Mag niet" }, tim, 403); await doe("PATCH", `/leden/${l.id}`, { achter: "X" }, tim, 403); await doe("GET", `/leden/${l.id}`, undefined, eva, 404); await doe("GET", `/leden/${l.id}`, undefined, baas, 403);
  const bijTim = await doe("GET", `/leden/${l.id}`, undefined, tim); assert.deepEqual([bijTim.iban, bijTim.notitie, bijTim.logboek], ["NL91ABNA0417164300", "", []]);
  assert.deepEqual(await namen("q=dekker"), ["Joost van Dékker"]); assert.deepEqual(await namen("q=bakker+noor"), ["Noor Bakker"]); assert.deepEqual(await namen("team=Heren%201"), ["Joost van Dékker"]); assert.deepEqual(await namen("toon=nakijken"), ["Noor Bakker"]); assert.deepEqual(await namen(""), ["Noor Bakker", "Joost van Dékker"]);
  const g = await doe("PATCH", `/leden/${l.id}`, { telefoon: "06 12345678", teams: ["Heren 2"] }); assert.deepEqual(g.logboek[0].gegevens, { velden: ["telefoon", "teams"] }); assert.deepEqual((await stand()).teams, [{ naam: "Heren 2", n: 1 }]);
  assert.equal((await zoekIn("vereniging", sanneId, ["dekker"], 5)).totaal, 1); assert.equal((await zoekIn("vereniging", evaId, ["dekker"], 5)).totaal, 0);
});

test("opzeggen volgt de termijn van de vereniging, en iemand kan zich bedenken", async () => {
  const l = await doe("POST", "/leden", { v, voor: "Ank", achter: "Visser", sinds: `${jaar - 25}-05-01`, geboren: geboren(50), mail: "ank@voorbeeld.test", straat: "Kade 2", plaats: "Hoorn" }); assert.equal(l.jubileum, 25); assert.ok((await namen("toon=jubileum")).includes("Ank Visser"));
  const { tot } = await doe("GET", `/leden/${l.id}/einde?op=${dagHier()}`); let o = await doe("POST", `/leden/${l.id}/opzeggen`, { op: dagHier(), reden: "Verhuisd" }); assert.deepEqual([o.tot, o.stand, o.reden, o.jubileum], [tot, "weg", "Verhuisd", null]); assert.match(tot, /-12-31$/); assert.deepEqual(await namen("toon=weg"), ["Ank Visser"]);
  o = await doe("POST", `/leden/${l.id}/blijft`, {}); assert.deepEqual([o.stand, o.tot, o.sinds], ["lid", null, `${jaar - 25}-05-01`]); await doe("POST", `/leden/${l.id}/opzeggen`, { op: "2999-01-01" }, sanne, 400);
  o = await doe("POST", `/leden/${l.id}/opzeggen`, { op: plusDagen(dagHier(), -3), tot: plusDagen(dagHier(), -1) }); assert.equal(o.stand, "oud"); assert.equal((await namen("")).includes("Ank Visser"), false); assert.deepEqual(await namen("toon=oud"), ["Ank Visser"]);
  o = await doe("POST", `/leden/${l.id}/blijft`, {}); assert.deepEqual([o.stand, o.sinds, o.nummer], ["lid", dagHier(), l.nummer], "wie terugkomt houdt zijn nummer");
});

test("soorten: leeftijd nakijken en in één keer goedzetten", async () => {
  const s = (await stand()).soorten, l = await doe("POST", "/leden", { v, voor: "Bo", achter: "Jong", geboren: geboren(19), soort_id: s[1].id, mail: "bo@voorbeeld.test", straat: "Kade 3", plaats: "Hoorn" }); assert.deepEqual(l.mist, ["leeftijd"]);
  assert.deepEqual(await doe("POST", "/leeftijden", { v }), { aantal: 1 }); assert.equal((await doe("GET", `/leden/${l.id}`)).soort, s[0].id); await doe("DELETE", `/soorten/${s[0].id}`, { v }, sanne, 409);
  const { id } = await doe("POST", "/soorten", { v, naam: "Donateur", bedrag: 2500, vanaf: null, tot: null }, tim); await doe("POST", "/soorten", { v, naam: "donateur", bedrag: 0, vanaf: null, tot: null }, tim, 409); await doe("PUT", `/soorten/${id}`, { v, naam: "Donateur", bedrag: 3000, vanaf: null, tot: null }); assert.equal((await stand()).soorten.at(-1).bedrag, 3000); await doe("DELETE", `/soorten/${id}`, { v });
});

test("een ledenlijst van elders: koppen, namen en datums herkennen, eerst kijken en dan bewaren", async () => {
  assert.deepEqual([leesDag("4-12-1985"), leesDag("1985-12-04"), leesDag("04/12/85"), leesDag("4 december 1985"), leesDag("gisteren")], ["1985-12-04", "1985-12-04", "1985-12-04", "1985-12-04", null]);
  assert.deepEqual(splitsNaam("Jan van der Berg"), { voor: "Jan", tussen: "van der", achter: "Berg" }); assert.deepEqual(splitsNaam("Berg, Jan van der"), { voor: "Jan", tussen: "van der", achter: "Berg" }); assert.deepEqual(splitsNaam("Anna Maria Smit"), { voor: "Anna", tussen: "", achter: "Maria Smit" });
  const tekst = `Relatiecode;Roepnaam;Tussenvoegsel(s);Achternaam;Geboortedatum;E-mail;Mobiel;Straatnaam;Huisnr;Toevoeging;Postcode;Woonplaats;Lidsoort;Team;Lid sinds;Incasso;IBAN;Schoenmaat\n
101;Piet;de;Vries;04-12-1985;piet@voorbeeld.test;0612345678;Laan;5;A;1234 ab;Hoorn;Senior;"Heren 1, Bar";01-09-2015;Ja;NL91ABNA0417164300;44\n102;Mia;;Kok;31-02-2001;geen;;;;;;;Recreant;;;Nee;NL00;\n;;;;;;;;;;;;;;;;;\n1;Joost;van;Dekker;;joost.nieuw@voorbeeld.test;;;;;;;;;;;;\n;;;;;x@y.test;;;;;;;;;;;;\n`;
  const g = leesLedenlijst(tekst); assert.deepEqual(g.rijen[0].lid, { nummer: 101, voor: "Piet", tussen: "de", achter: "Vries", mail: "piet@voorbeeld.test", postcode: "1234 ab", plaats: "Hoorn", iban: "NL91ABNA0417164300", straat: "Laan 5 A", telefoon: "0612345678", geboren: "1985-12-04", sinds: "2015-09-01", wijze: "incasso", teams: ["Heren 1", "Bar"] });
  const voor = (await stand()).tel.leden, kijk = await doe("POST", "/inlezen", { v, tekst }); assert.deepEqual([kijk.nieuw, kijk.bekend, kijk.leeg, kijk.over, kijk.soorten], [2, 1, 1, ["Schoenmaat"], ["Senior", "Recreant"]]); assert.equal((await stand()).tel.leden, voor, "kijken verandert niets");
  await doe("POST", "/inlezen", { v, tekst, bewaar: true }, tim, 403); const r = await doe("POST", "/inlezen", { v, tekst, bewaar: true }); assert.deepEqual([r.nieuw, r.bekend], [2, 1]); assert.equal((await stand()).tel.leden, voor + 2);
  const piet = (await doe("GET", `/leden?v=${v}&q=vries`)).items[0]; assert.deepEqual([piet.nummer, piet.soort, piet.teams], [101, "Senior", ["Heren 1", "Bar"]]); const joost = await doe("GET", "/leden/1"); assert.deepEqual([joost.mail, joost.telefoon, joost.achter], ["joost.nieuw@voorbeeld.test", "06 12345678", "Dekker"]);
  const nog = await doe("POST", "/inlezen", { v, tekst, bewaar: true }); assert.deepEqual([nog.nieuw, nog.bekend], [0, 0], "twee keer dezelfde lijst doet niets"); await doe("POST", "/inlezen", { v, tekst: "a;b\n1;2" }, sanne, 400);
  const lijst = await doe("GET", `/leden.csv?v=${v}`); assert.match(lijst, /101;Piet;de;Vries;1985-12-04/); await doe("GET", `/leden.csv?v=${v}`, undefined, tim, 403); assert.equal((await doe("GET", `/bestuur?v=${v}`)).logboek[0].wat, "lijst-opgehaald");
});

test("wie het bestuur in of uit gaat, kan er meteen wel of niet meer bij", async () => {
  const b = await doe("GET", `/bestuur?v=${v}`), kas = b.functies.find((f: any) => f.naam === "Penningmeester"); await doe("POST", "/bestuur", { v, functie: kas.id, wie: evaId }, tim, 403);
  const { id } = await doe("POST", "/bestuur", { v, functie: kas.id, wie: evaId, tot: `${jaar + 2}-12-31` }); assert.ok((await stand(eva)).mag.includes("geld")); await doe("POST", "/bestuur", { v, functie: kas.id, wie: evaId }, sanne, 409);
  assert.ok(ok(await call("GET", "/api/groepen", undefined, eva)).groepen.some((g: any) => g.id === v), "ook bij de mappen en de agenda van het bestuur");
  await doe("POST", `/bestuur/${kas.wie[0].id}/stop`, { uit: true }); assert.equal((await doe("GET", "", undefined, tim)).deze, null); await doe("GET", `/leden?v=${v}`, undefined, tim, 404); const na = await doe("GET", `/bestuur?v=${v}`); assert.deepEqual([na.eerder[0].naam, na.eerder[0].functienaam, na.eerder[0].einde], ["Tim", "Penningmeester", dagHier()]);
  await doe("DELETE", `/functies/${kas.id}`, { v }, sanne, 409); await doe("PUT", `/functies/${kas.id}`, { v, naam: "Penningmeester", mag: ["geld-zien"] }); assert.equal((await stand(eva)).mag.includes("geld"), false); await doe("PUT", `/functies/${kas.id}`, { v, naam: "Penningmeester", mag: ["geld", "leden-zien"] });
  await doe("POST", `/bestuur/${id}/stop`, {}); assert.deepEqual((await stand(eva)).mag, [], "nog in de groep, maar zonder functie"); assert.deepEqual((await doe("GET", `/bestuur?v=${v}`)).zonder.map((x: any) => x.naam), ["Eva"]);
});

test("gegevens van de vereniging, en wie de rekening ziet", async () => {
  await doe("PATCH", "", { v, gegevens: { iban: "NL91ABNA0417164300", tenaam: "TC De Bal", incassant: "nl12zzz123456780000", boekjaar: 9, opzeg: { weken: 4, einde: "boekjaar" }, velden: [{ naam: "Sleutel" }] } }); await doe("PATCH", "", { v, gegevens: { iban: "NL00" } }, sanne, 400); await doe("PATCH", "", { v, gegevens: { incassant: "123" } }, sanne, 400);
  const g = (await stand()).gegevens; assert.deepEqual([g.iban, g.incassant, g.boekjaar, g.velden.length], ["NL91ABNA0417164300", "NL12ZZZ123456780000", 9, 1]); await doe("PATCH", "/leden/1", { velden: { [g.velden[0].id]: "Ja", onbekend: "x" } }); assert.deepEqual((await doe("GET", "/leden/1")).velden, { [g.velden[0].id]: "Ja" });
  assert.equal((await stand(baas)).gegevens.iban, ""); await doe("PATCH", "", { v, naam: "Anders" }, baas, 403);
});

test("oud-leden worden na de gekozen tijd gewist, op nummer en jaren na", async () => {
  const l = await doe("POST", "/leden", { v, voor: "Oud", achter: "Lid", sinds: "2010-01-01", mail: "oud@voorbeeld.test" }); db.prepare("UPDATE vereniging_leden SET tot = ? WHERE id = ?").run(plusDagen(dagHier(), -800), l.id); db.prepare("UPDATE vereniging_leden SET tot = ? WHERE nummer = 102").run(plusDagen(dagHier(), -100));
  setSetting("regel:oudleden-bewaren", ""); ruimOudLeden(); const r = db.prepare("SELECT * FROM vereniging_leden WHERE id = ?").get(l.id) as any; assert.deepEqual([r.voor, r.achter, r.mail, r.nummer, r.sinds, !!r.gewist], ["", "", "", l.nummer, "2010-01-01", true]); assert.deepEqual(await namen("toon=oud"), ["Mia Kok"]); await doe("PATCH", `/leden/${l.id}`, { achter: "Terug" }, sanne, 409);
});

test("een groep met een vereniging gaat niet zomaar weg; sluiten kan met de naam erbij", async () => {
  const g = ok(await call("GET", "/api/groepen")).groepen.find((x: any) => x.id === v); assert.equal((await call("DELETE", `/api/groepen/${v}`, { confirm: g.naam })).statusCode, 409); assert.ok(await stand());
  await doe("DELETE", "", { v, confirm: "fout" }, sanne, 400); await doe("DELETE", "", { v, confirm: "tennisclub de bal" }); assert.equal((await doe("GET", "")).deze, null); assert.equal(db.prepare("SELECT COUNT(*) FROM vereniging_leden").pluck().get(), 0); ok(await call("DELETE", `/api/groepen/${v}`, { confirm: g.naam }));
});
