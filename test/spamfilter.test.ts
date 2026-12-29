import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-spam-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { setSenderResolver } = await import("../src/mail/afzender.js");
const { leerRonde, zoekVoorbeelden } = await import("../src/mail/spam/leren.js");
const { modelVan, keuze } = await import("../src/mail/spam/stand.js");
const { naarSpam } = await import("../src/mail/spam/nieuw.js");
const { Model, HOOGUIT, VERGEET } = await import("../src/mail/spam/model.js");
const { verdachteLinks, andersDan } = await import("../src/mail/spam/links.js");
const { kenmerken, linksUit, hoofddomein } = await import("../src/mail/spam/kenmerken.js");
const { signalen } = await import("../src/mail/spam/signalen.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { moveMessages } = await import("../src/mail/imap/mailbox.js");

// Nagebootste DNS: alleen echt.test mag vanaf dit adres versturen.
setSenderResolver(async (name: string, rr: string) => {
  const v = rr === "TXT" && ({ "echt.test": "v=spf1 ip4:203.0.113.10 -all", "nep.test": "v=spf1 ip4:203.0.113.10 -all" } as Record<string, string>)[name.toLowerCase()];
  if (!v) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  return [[v]];
});

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, n = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const map = (id: number) => db.prepare("SELECT folder FROM messages WHERE id=?").pluck().get(id);
interface Bericht { van?: string; onderwerp?: string; tekst?: string; html?: string; kop?: string; at?: number }
const maak = (b: Bericht) => Buffer.from(`${b.kop ?? ""}From: ${b.van ?? `iemand${n}@echt.test`}\r\nTo: owner@family.test\r\nSubject: ${b.onderwerp ?? `bericht ${n}`}\r\nMessage-ID: <spam-${++n}@x.test>\r\nDate: ${new Date(b.at ?? Date.now()).toUTCString()}\r\nContent-Type: text/${b.html ? "html" : "plain"}; charset=utf-8\r\n\r\n${b.html ?? b.tekst ?? "Hallo"}`);
const lever = async (b: Bericht, ip = "203.0.113.10") => { const van = /<?([^<>\s]+@[^<>\s]+)>?$/.exec(b.van ?? "a@echt.test")![1]; return (await deliverInbound(withEnvelope(maak(b), ["owner@family.test"]), { ip, helo: "mail.example", sender: van, recipients: ["owner@family.test"] }))[0]; };
const GOED = ["De vergadering van dinsdag begint om tien uur in de grote zaal", "Hierbij het verslag van de ouderavond op school", "De loodgieter komt donderdag de kraan in de keuken maken", "Wil je zaterdag mee fietsen door de duinen", "De factuur van de timmerman staat klaar in de map administratie"];
const FOUT = ["Verdien snel geld met crypto handelen, meld je vandaag aan voor bonus", "Goedkope pillen zonder recept, vandaag gratis verzending bonus", "Exclusieve casino bonus, speel vandaag en win geld", "Afslanken zonder moeite met pillen, bestel vandaag met bonus", "Snel geld lenen zonder toetsing, vandaag aanvragen"];
const leerAlles = async () => { while (await leerRonde()); };

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); });
after(async () => { setSenderResolver(); runtime.enabled = false; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("het filter leert van Spam en Geen spam, en onthoudt dat zuinig", async () => {
  const twee = Date.now() - 5 * 864e5;
  // Mail die er al was en gelezen is, telt vanzelf als goede mail.
  for (let i = 0; i < 40; i++) await storeRawMessage(maak({ van: `buur${i % 9}@echt.test`, onderwerp: GOED[i % 5].slice(0, 25), tekst: `${GOED[i % 5]}, groeten nummer ${i}`, at: twee }), { isRead: true });
  await storeRawMessage(maak({ tekst: "nog niet gelezen", at: twee }), {});
  await zoekVoorbeelden(1); await leerAlles();
  assert.deepEqual([modelVan(1).model.aantalGoed, modelVan(1).model.aantalSpam], [40, 0]);

  // Nog niets geleerd over spam: het komt gewoon binnen.
  const ids: number[] = [];
  for (let i = 0; i < 30; i++) ids.push(await lever({ van: `reclame${i}@site${i}.test`, onderwerp: FOUT[i % 5].slice(0, 30), tekst: `${FOUT[i % 5]} aanbieding ${i}` }));
  assert.ok(ids.every((id) => map(id) === "inbox"));
  ok(await call("POST", `/api/mail/messages/${ids[0]}/spam`, { spam: true }));
  ok(await call("POST", "/api/mail/bulk", { ids: ids.slice(1, 20), folder: "spam" }));
  ok(await call("PATCH", `/api/mail/messages/${ids[20]}`, { folder: "spam" }));
  moveMessages(1, ids.slice(21, 30), "spam"); // uit een mailprogramma
  await leerAlles();
  assert.equal(modelVan(1).model.aantalSpam, 30);
  assert.equal(ok(await call("GET", "/api/mail/spamfilter")).spamGeleerd, 30);

  // Een nieuwe afzender met hetzelfde soort verhaal.
  const nieuw = await lever({ van: "vreemd@nergens.test", onderwerp: "Exclusieve bonus vandaag", tekst: "Speel vandaag en win geld met deze casino bonus, zonder recept en zonder toetsing" });
  assert.equal(map(nieuw), "spam");
  const uitleg = ok(await call("GET", `/api/mail/messages/${nieuw}`)).spam.uitleg;
  assert.equal(uitleg[0], "Het lijkt op berichten die jij eerder spam noemde");
  assert.equal(map(await lever({ van: "nieuwe.buur@nergens.test", onderwerp: "Vergadering", tekst: "De vergadering van dinsdag is verzet, de grote zaal is bezet" })), "inbox");

  // Van gedachten veranderen haalt het er ook weer uit.
  ok(await call("POST", `/api/mail/messages/${nieuw}/spam`, { spam: false })); await leerAlles();
  assert.deepEqual([modelVan(1).model.aantalGoed, modelVan(1).model.aantalSpam], [41, 30]);
  ok(await call("PATCH", `/api/mail/messages/${ids[5]}`, { folder: "inbox" })); await leerAlles();
  assert.deepEqual([modelVan(1).model.aantalGoed, modelVan(1).model.aantalSpam], [42, 29]);
  const s = ok(await call("GET", "/api/mail/spamfilter")); assert.deepEqual([s.weg, s.terug], [1, 1]);
  // Van Spam naar de prullenbak is opruimen: daar leert het niets van.
  ok(await call("PATCH", `/api/mail/messages/${ids[6]}`, { folder: "trash" })); await leerAlles();
  assert.equal(modelVan(1).model.aantalSpam, 29);
});

test("wie je kent, wie antwoordt en wie je vaak leest komt altijd aan", async () => {
  const spam = { onderwerp: "Exclusieve bonus vandaag", tekst: "Speel vandaag en win geld met deze casino bonus, zonder recept en zonder toetsing" };
  assert.equal(map(await lever({ van: "piet@echt.test", ...spam })), "spam");
  ok(await call("POST", "/api/contacts", { name: "Piet", email: "piet@echt.test" }));
  assert.equal(map(await lever({ van: "piet@echt.test", ...spam })), "inbox");
  // Een ander die zich als Piet voordoet krijgt dat niet cadeau.
  assert.equal(map(await lever({ van: "piet@echt.test", ...spam }, "198.51.100.9")), "spam");
  await storeRawMessage(Buffer.from(`From: owner@family.test\r\nTo: Kees <kees@echt.test>\r\nSubject: vraag\r\nMessage-ID: <van-mij@family.test>\r\nDate: ${new Date().toUTCString()}\r\n\r\nHoi`), { folder: "sent", isRead: true });
  assert.equal(map(await lever({ van: "kees@echt.test", ...spam })), "inbox", "aan wie je schreef");
  assert.equal(map(await lever({ van: "ander@nergens.test", ...spam, kop: "In-Reply-To: <van-mij@family.test>\r\n" })), "inbox", "een antwoord op jouw bericht");
  assert.equal(map(await lever({ van: "buur1@echt.test", ...spam })), "inbox", "van wie je vaker iets las");
});

test("opgehaalde mail wordt voorzichtiger bekeken, en alles is te kiezen", async () => {
  const raw = maak({ van: "vreemd@nergens.test", onderwerp: "Exclusieve bonus vandaag", tekst: "Speel vandaag en win geld met deze casino bonus, zonder recept en zonder toetsing" }), opgehaald = { echt: () => null, opgehaald: true };
  assert.equal(await naarSpam(raw, 1, opgehaald), null);
  ok(await call("PUT", "/api/mail/spamfilter", { opgehaald: "gelijk" })); assert.ok(await naarSpam(Buffer.from(raw), 1, opgehaald));
  ok(await call("PUT", "/api/mail/spamfilter", { opgehaald: "nee" })); assert.equal(await naarSpam(Buffer.from(raw), 1, opgehaald), null);
  ok(await call("PUT", "/api/mail/spamfilter", { aan: false })); assert.equal(await naarSpam(Buffer.from(raw), 1, { echt: () => null }), null);
  assert.equal((await call("PUT", "/api/mail/spamfilter", { streng: "heel" })).statusCode, 400);
  ok(await call("PUT", "/api/mail/spamfilter", { aan: true, opgehaald: "duidelijk" })); assert.deepEqual(keuze(1), { aan: true, streng: "gewoon", opgehaald: "duidelijk", links: true });
  ok(await call("POST", "/api/mail/spamfilter/opnieuw")); assert.equal(modelVan(1).model.aantalGoed, 0);
  assert.equal(await naarSpam(Buffer.from(raw), 1, { echt: () => null }), null, "zonder geleerd te hebben is dit niet genoeg");
  assert.ok((await naarSpam(maak({ tekst: "XJS*C4JDBQADN1.NSBN3*2IDNEN*GTUBE-STANDARD-ANTI-UBE-TEST-EMAIL*C.34X" }), 1, { echt: () => null }))!.punten >= 100);
});

test("links die ergens anders heen gaan", async () => {
  const kijk = (html: string, van = "a@winkel.test", nieuwsbrief = false) => verdachteLinks({ adres: van, tekst: "", html }, { nieuwsbrief, gemeld: () => new Set() }).map((v) => [v.host, v.soort, v.ziet]);
  assert.deepEqual(kijk('<a href="https://inloggen.kwaad.example/x">www.ing.nl</a>'), [["inloggen.kwaad.example", "anders", "www.ing.nl"]]);
  assert.deepEqual(kijk('<p><a class="b" href=\'http://203.0.113.9/betaal\'><b>Betaal nu</b></a></p>'), [["203.0.113.9", "nummer", null]]);
  assert.deepEqual(kijk('<a href="https://xn--ng-4ja.example/">Naar je bank</a>'), [["xn--ng-4ja.example", "letters", null]]);
  // Gewone links, je eigen router, en een dienst die de link omwikkelt.
  assert.deepEqual(kijk('<a href="https://shop.bol.com/a">bol.com</a><a href="https://elders.example/">Lees meer</a><a href="http://192.168.1.1/">192.168.1.1</a><a href="mailto:a@b.nl">a@b.nl</a>'), []);
  assert.deepEqual(kijk('<a href="https://eur03.safelinks.protection.outlook.com/?url=https%3A%2F%2Fwww.nos.nl%2Fartikel&amp;data=1">nos.nl</a><a href="https://www.google.com/url?q=https://nos.nl/a">nos.nl</a><a href="https://urldefense.com/v3/x">nos.nl</a>'), []);
  assert.equal(kijk('<a href="https://eur03.safelinks.protection.outlook.com/?url=https%3A%2F%2Fkwaad.example%2F">ing.nl</a>')[0][0], "kwaad.example");
  // Een adres in codes, zonder https of via een basisadres: de browser volgt het gewoon.
  for (const html of ['<a href="&#104;ttps&colon;&sol;&sol;kwaad&period;example/x">&#105;ng.nl</a>', "<a\nclass=x href=//kwaad.example>ing.nl</a>", '<base href="https://kwaad.example/a/"><a href="inloggen">ing.nl</a>', '<a href="ht\ntps://kwaad.example">ing.nl</a>', '<a/href="https://kwaad.example">ing&shy;.nl</a>']) assert.deepEqual(kijk(html), [["kwaad.example", "anders", "ing.nl"]], html);
  // Een nieuwsbrief mag zijn eigen adres via een teller laten lopen, dat van een ander niet.
  const teller = '<a href="https://klik.teller.example/1">www.winkel.nl</a>';
  assert.equal(kijk(teller, "nieuws@winkel.nl").length, 1); assert.equal(kijk(teller, "nieuws@winkel.nl", true).length, 0); assert.equal(kijk(teller, "nieuws@ander.nl", true).length, 1);
  assert.equal(andersDan({ host: "a.example", tekst: "Zie de bijlage.Volgende week meer" }), null);
  assert.equal(hoofddomein("www.bbc.co.uk"), "bbc.co.uk");
});

test("nepmail melden: naar Spam, anderen gewaarschuwd, en terug te draaien", async () => {
  const html = '<p>Je bankpas verloopt. <a href="https://pas-vernieuwen.example/nu">Vernieuw je pas</a> <a href="https://www.facebook.com/bank">Volg ons</a> <a href="https://www.bank.nl/privacy">Privacy</a></p>';
  const id = await lever({ van: "Bank <info@bank.nl>", onderwerp: "Je bankpas verloopt", html });
  assert.equal(map(id), "inbox");
  assert.equal(ok(await call("GET", `/api/mail/messages/${id}`)).links, undefined);
  const r = ok(await call("POST", `/api/mail/messages/${id}/nepmail`)); assert.equal(r.map, "inbox"); assert.equal(map(id), "spam");
  // De echte link van de bank en die naar Facebook zijn geen spoor: de afzender was niet bewezen.
  assert.deepEqual(ok(await call("GET", "/api/mail/nepmail")).lijst.map((x: any) => [x.adres, x.onderwerp, x.hosts]), [["info@bank.nl", "Je bankpas verloopt", ["pas-vernieuwen.example"]]]);
  assert.equal(ok(await call("GET", `/api/mail/messages/${id}`)).nepmail, true);
  const tweede = await lever({ van: "service@anders.test", onderwerp: "Laatste herinnering", html: '<a href="https://pas-vernieuwen.example/b">Hier</a>' });
  assert.deepEqual(ok(await call("GET", `/api/mail/messages/${tweede}`)).links, [{ host: "pas-vernieuwen.example", soort: "gemeld", ziet: null }]);
  assert.equal(ok(await call("GET", `/api/mail/messages/${await lever({ van: "info@bank.nl", html: '<a href="https://www.bank.nl/">Mijn Bank</a>' })}`)).links, undefined);
  ok(await call("PUT", "/api/mail/spamfilter", { links: false })); assert.equal(ok(await call("GET", `/api/mail/messages/${tweede}`)).links, undefined); ok(await call("PUT", "/api/mail/spamfilter", { links: true }));
  ok(await call("POST", `/api/mail/nepmail/${r.id}/weg`, { terug: "inbox" })); assert.equal(map(id), "inbox");
  assert.equal(ok(await call("GET", "/api/mail/nepmail")).lijst.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM mail_rules WHERE pattern='info@bank.nl'").pluck().get(), 0);
  assert.equal((await call("POST", `/api/mail/nepmail/${r.id}/weg`, {})).statusCode, 404);
  // Ligt de mail vast door een bewaartermijn, dan blijft hij staan, met de reden erbij.
  ok(await call("POST", "/api/mail/labels", { name: "Bewijs" })); db.prepare("UPDATE messages SET labels='[\"Bewijs\"]' WHERE id=?").run(id);
  const t = ok(await call("POST", "/api/bewaartermijnen", { soort: "label", ding: "Bewijs", termijn: "84m", vanaf: "wijziging", vast: 1, daarna: "niets" }));
  const vast = await call("POST", `/api/mail/messages/${id}/nepmail`); assert.equal(vast.statusCode, 423); assert.match(vast.json().error, /ligt vast/); assert.equal(map(id), "inbox");
  assert.ok(t.id);
});

test("signalen: valse namen en vreemde letters, en gewone mail blijft schoon", () => {
  const rustig = { echt: true, antwoordNaar: null, heeftNummer: true, heeftDatum: true, heeftOntvanger: true, lijst: false }, b = { adres: "jan@bedrijf.nl", naam: "Jan", onderwerp: "Offerte", tekst: "Hierbij de offerte. Bel gerust: www.bedrijf.nl", html: "", bijlagen: [] };
  assert.deepEqual(signalen(b, rustig), []);
  const zin = (x: object, o = {}) => signalen({ ...b, ...x }, { ...rustig, ...o }).map((s) => s.zin).join("|");
  assert.match(zin({ naam: "klantenservice@ing.nl", adres: "x9@kwaad.example" }), /ander mailadres dan het echte/);
  assert.match(zin({ onderwerp: "Je pаkket staat klaar" }), /letters die erop lijken/);
  assert.match(zin({ tekst: "Uw rekening is tijdelijk geblokkeerd. Bevestig nu uw gegevens." }), /zinnen in die vaak in spam/);
  assert.match(zin({}, { antwoordNaar: "jan.bedrijf@gmail.com" }), /heel ander adres/);
});

test("het model blijft klein, en telt oud minder zwaar", async () => {
  let m = new Model();
  m = m.met(Array.from({ length: 90 }, (_, i) => ({ kenmerken: Array.from({ length: 1000 }, (_, j) => `w${i}-${j}`), spam: i % 3 === 0, keer: 1 as const })));
  assert.equal(m.grootte, HOOGUIT);
  const terug = Model.lees(await m.bewaar()); assert.deepEqual([terug.grootte, terug.aantalGoed, terug.aantalSpam], [HOOGUIT, 60, 30]);
  let k = new Model(); const b = (spam: boolean) => ({ kenmerken: [spam ? "fout" : "goed", "allebei"], spam, keer: 1 as const });
  k = k.met([b(true), b(false), b(false)]); assert.equal(k.inGoed("goed"), true); assert.equal(k.inGoed("fout"), false);
  k = k.met([{ ...b(true), keer: -1 }]); assert.equal(k.aantalSpam, 0); assert.equal(k.grootte, 2);
  k = new Model().met(Array.from({ length: VERGEET + 2 }, (_, i) => b(i % 2 === 0))); assert.equal(k.aantalGoed, VERGEET / 4 + 0);
});

test("een onzinnig bericht houdt het filter niet op", () => {
  const start = performance.now(), html = "<a href=".repeat(60_000) + "<a href='https://a.example/'>".repeat(5000);
  linksUit({ html, tekst: "" }); kenmerken({ adres: "a".repeat(5000), naam: "x", onderwerp: "!".repeat(100_000), tekst: "ing.nl ".repeat(50_000), html, bijlagen: [] });
  signalen({ adres: "a@b.nl", naam: "", onderwerp: "a".repeat(50_000), tekst: "binnen 24 uur ".repeat(5000) + "ik heb je computer gehackt ".repeat(2000), html, bijlagen: [] }, { echt: null, antwoordNaar: null, heeftNummer: true, heeftDatum: true, heeftOntvanger: true, lijst: false });
  assert.ok(performance.now() - start < 1500, `${performance.now() - start} ms`);
});
