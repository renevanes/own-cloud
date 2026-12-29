/** Wat je cloud bij Compliance in de gaten houdt: nieuws over lekken, bewijs bij een voorval, iets opvallends in het logboek, en de overeenkomst voor een klant. Het NCSC is nagebootst. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-bewaken-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "norm.test", MAIL_FROM: "owner@norm.test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db, getSetting, setSetting } = await import("../src/db.js"), { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { BRON, inGebruik, korter, leesStand, openLekken } = await import("../src/compliance/lekken.js"), { complianceRonde } = await import("../src/compliance/ronde.js"), { alles } = await import("../src/compliance/stand.js"), { dossier } = await import("../src/compliance/dossier.js");
const { feitenVan, meet } = await import("../src/compliance/meten.js"), { inhoudVan, vastgezet } = await import("../src/compliance/vastzetten.js"), { bijlageVoor } = await import("../src/compliance/verwerker.js"), { vul, woorden } = await import("../src/tekenen/contract.js");

const DAG = 864e5, CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", sanneId = 0, kijker = "", bron: http.Server, feed: string | null = "", gevraagd: http.IncomingHttpHeaders[] = [];
const call = (method: string, url: string, payload?: unknown, token = owner, headers = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = async () => ok(await call("GET", "/api/compliance")), taak = async (id: string) => (await stand()).taken.find((t: any) => t.id === id);
const bericht = (nr: number, titel: string, op = Date.now(), over = "Er zijn <b>lekken</b> gevonden.") => `<item><title>NCSC-2026-${nr} [1.0.0] [M/H] ${titel}</title><link>https://advisories.ncsc.nl/advisory?id=NCSC-2026-${nr}</link><description><![CDATA[${over}]]></description><pubDate>${new Date(op).toUTCString()}</pubDate></item>`;
const ronde = async (nu = Date.now()) => { setSetting("compliance_ronde", ""); await complianceRonde(nu); };
before(async () => {
  bron = http.createServer((req, res) => { gevraagd.push(req.headers); if (feed === null) { res.statusCode = 503; return res.end(); } res.setHeader("content-type", "application/rss+xml"); res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>NCSC</title>${feed}</channel></rss>`); });
  await new Promise<void>((r) => bron.listen(0, "127.0.0.1", r)); BRON.adres = `http://127.0.0.1:${(bron.address() as AddressInfo).port}/rss`; lokaalVoorTests(true);
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  const maak = async (name: string, localpart: string) => { const id = ok(await call("POST", "/api/users", { name, localpart, password: `${localpart}-wachtwoord-1`, invite: false })).user.id; return [id, ok(await call("POST", "/api/login", { user: localpart, password: `${localpart}-wachtwoord-1` }, "", { "user-agent": CHROME })).token] as const; };
  [sanneId, sanne] = await maak("Sanne", "sanne"); const [karel, token] = await maak("Karel", "karel"); kijker = token; ok(await call("PUT", `/api/users/${karel}/rol`, { rol: "controleur" }));
});
after(async () => { lokaalVoorTests(false); await app.close(); bron.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("nieuws over lekken: pas lezen als de eigenaar begon, en alleen bewaren wat over iets van jullie gaat", async () => {
  feed = bericht(1, "Kwetsbaarheden verholpen in Google Chrome") + bericht(2, "Kwetsbaarheden verholpen in Cisco IOS XE") + bericht(3, "Kwetsbaarheden verholpen in Microsoft Windows", Date.now() - 90 * DAG) + bericht(4, "Kwetsbaarheid verholpen in Afas Profit");
  await ronde(); assert.equal(gevraagd.length, 0); assert.deepEqual((await stand()).lekken, { open: 0, volgt: false, uit: false });
  ok(await call("POST", "/api/compliance/onderwerp/wetten", { stand: "gedaan", tekst: "Zo doen we het.", maanden: 12 })); assert.ok(inGebruik().some((x) => x.naam === "Chrome") && inGebruik().some((x) => x.naam === "Windows"));
  // De ronde van vandaag was al geweest: het eerste nieuws wacht niet tot morgen.
  assert.equal(getSetting("compliance_ronde"), new Date().toISOString().slice(0, 10)); await complianceRonde(); assert.equal(gevraagd.length, 1); assert.deepEqual(openLekken().map((l) => [l.id, l.titel, l.raakt, l.tekst]), [["NCSC-2026-1", "Google Chrome", ["Chrome"], "Er zijn lekken gevonden."]]);
  await complianceRonde(); assert.equal(gevraagd.length, 1, "één keer per dag"); assert.doesNotMatch(JSON.stringify(gevraagd), /sanne|norm\.test|Windows NT/i, "er gaat niets over jullie mee");
  const t = await taak("lekken"); assert.deepEqual([t.titel, t.doe], ["Kijk een lek na: Google Chrome", { hoe: "lekken" }]); assert.equal((await stand()).onderwerpen.find((o: any) => o.id === "risico").stand, "let");
  assert.equal(korter("NCSC-2026-0599 [1.0.1] Kwetsbaarheden verholpen in Apple iOS en iPadOS"), "Apple iOS en iPadOS"); assert.equal(korter("Iets anders"), "Iets anders");
});

test("eigen woorden, nakijken, en een oud bericht komt niet terug", async () => {
  ok(await call("PUT", "/api/compliance/lekken/woorden", { woorden: ["Afas Profit"] }, kijker), 403); const l = ok(await call("PUT", "/api/compliance/lekken/woorden", { woorden: ["Afas Profit", "x"] })); assert.deepEqual([l.woorden, l.regels.length], [["Afas Profit"], 2]);
  ok(await call("POST", "/api/compliance/lekken", { ids: ["NCSC-2026-1"], besluit: "gedaan" }, kijker), 403); ok(await call("POST", "/api/compliance/lekken", { ids: ["bestaat-niet"], besluit: "niet" }), 404);
  ok(await call("POST", "/api/compliance/lekken", { ids: ["NCSC-2026-1"], besluit: "gedaan" })); ok(await call("POST", "/api/compliance/lekken", { ids: ["NCSC-2026-4"], besluit: "niet" })); assert.equal(await taak("lekken"), undefined);
  feed = bericht(1, "Kwetsbaarheden verholpen in Google Chrome"); await ronde(); assert.equal(openLekken().length, 0); assert.equal(ok(await call("GET", "/api/compliance/lekken", undefined, kijker)).regels.find((x: any) => x.id === "NCSC-2026-1").besluit, "gedaan");
  assert.match(ok(await call("GET", "/api/compliance/gedaan")).regels[0].detail + ok(await call("GET", "/api/compliance/gedaan")).regels[1].detail, /Raakt ons niet|Bijgewerkt/);
});

test("het NCSC is niet te bereiken: de rest gaat door, en na een week staat het er", async () => {
  feed = null; await ronde(); assert.match(leesStand().fout, /503/); assert.ok(leesStand().gelukt); const feiten = async (nu?: number) => (await alles(undefined, nu)).onderwerpen.find((o) => o.id === "risico")!.feiten.map((f) => f.tekst).join(" ");
  assert.match(await feiten(), /leest elke dag/); assert.match(await feiten(Date.now() + 8 * DAG), /al een week niet lezen/); const n = gevraagd.length;
  ok(await call("PUT", "/api/compliance/zelf", { werk: "nieuws", stand: "uit" })); await ronde(); assert.equal(gevraagd.length, n); assert.match(await feiten(), /volgt nieuws over lekken zelf/); feed = ""; ok(await call("PUT", "/api/compliance/zelf", { werk: "nieuws", stand: "zelf" }));
});

test("een voorval: de logboeken van dat moment blijven bewaard, en je ziet of er later iets aan veranderde", async () => {
  ok(await call("POST", "/api/login", { user: "sanne", password: "fout" }, "", { "user-agent": CHROME }), 401);
  const { id } = ok(await call("POST", "/api/compliance/register/voorvallen", { waarden: { naam: "Laptop kwijt", soort: "datalek", ontdekt: Date.now(), risico: "zoek" } })), b = ok(await call("GET", `/api/compliance/voorval/${id}/bewijs`, undefined, kijker)); assert.equal(b.regels.length, 1); assert.deepEqual([b.regels[0].klopt, b.regels[0].naam, b.regels[0].aantal > 0], [true, "", true]);
  ok(await call("GET", `/api/compliance/bewijs/${b.regels[0].id}`, undefined, kijker), 403); const r = await call("GET", `/api/compliance/bewijs/${b.regels[0].id}`); assert.match(r.body, /niet gewijzigd sinds/); assert.match(r.body, new RegExp(b.regels[0].som)); assert.match(String(r.headers["content-disposition"]), /bewijs-\d{4}/);
  ok(await call("POST", `/api/compliance/voorval/${id}/bewijs`)); assert.equal(vastgezet(id).length, 2); ok(await call("POST", "/api/compliance/voorval/bestaat-niet/bewijs"), 404);
  db.prepare("UPDATE compliance_vastgezet SET inhoud = ? WHERE id = ?").run(Buffer.from("anders").toString("base64"), b.regels[0].id); assert.equal(inhoudVan(b.regels[0].id)!.klopt, false); assert.match((await call("GET", `/api/compliance/bewijs/${b.regels[0].id}`)).body, /gewijzigd nadat/);
  // Iemand anders meldt iets: dan ook. Houdt de eigenaar bewijs zelf bij, dan niet vanzelf.
  ok(await call("POST", "/api/compliance/stuk/afspraken", { tekst: "Zo werken we veilig met elkaar.", maanden: 12 })); ok(await call("PUT", "/api/compliance/samen", { aan: true, lessen: true })); ok(await call("POST", "/api/veiligwerken/melden", { soort: "kwijt", naam: "Telefoon kwijt" }, sanne)); assert.equal(vastgezet().length, 3);
  ok(await call("PUT", "/api/compliance/zelf", { werk: "bewijs", stand: "uit" })); ok(await call("POST", "/api/compliance/register/voorvallen", { waarden: { naam: "Nog iets", soort: "anders", ontdekt: Date.now(), risico: "nee" } })); assert.equal(vastgezet().length, 3); ok(await call("PUT", "/api/compliance/zelf", { werk: "bewijs", stand: "zelf" }));
});

test("iets opvallends: je cloud legt het voor, en iemand zegt wat het is", async () => {
  const zet = (wie: number, soort: string, aantal: number, at = Date.now()) => db.prepare("INSERT INTO security_events (user_id, at, soort, aantal) VALUES (?,?,?,?)").run(wie, at, soort, aantal);
  db.prepare("DELETE FROM security_events").run(); zet(sanneId, "mislukt", 10); assert.deepEqual((await stand()).signalen, []);
  zet(sanneId, "mislukt", 20); zet(1, "mislukt", 40, Date.now() - 3 * DAG); zet(1, "nieuw", 1, Date.now() - 3 * DAG + 1000);
  const s = (await stand()).signalen; assert.deepEqual(s.map((x: any) => [x.erg, /Sanne/.test(x.titel)]), [[true, false], [false, true]]); assert.equal((await taak(`signaal:${s[0].id}`)).rang, 1); assert.match(s[0].uitleg, /nieuw apparaat/);
  ok(await call("POST", `/api/compliance/signaal/${encodeURIComponent(s[0].id)}`, { besluit: "klopt" }, kijker), 403);
  const { voorval } = ok(await call("POST", `/api/compliance/signaal/${encodeURIComponent(s[0].id)}`, { besluit: "voorval" })); assert.equal(vastgezet(voorval).length, 1); assert.ok(await taak(`voorval:${voorval}`)); ok(await call("POST", `/api/compliance/signaal/${encodeURIComponent(s[0].id)}`, { besluit: "klopt" }), 404);
  ok(await call("POST", `/api/compliance/signaal/${encodeURIComponent(s[1].id)}`, { besluit: "klopt" })); assert.deepEqual((await stand()).signalen, []);
});

test("bewaartermijnen tellen mee bij Bewaren en weggooien", async () => {
  const zeg = (b: object | null) => feitenVan({ ...meet(), bewaar: b && { termijnen: 0, metLijst: 0, vastDoorTermijn: 0, vastgezet: 0, wacht: 0, laatst: null, ...b } }).bewaren.map((f) => `${f.stand}: ${f.tekst}`).join("\n");
  assert.doesNotMatch(zeg(null), /map/); assert.match(zeg({}), /info: Nog voor geen enkele map/); assert.match(zeg({ termijnen: 3, wacht: 1, vastgezet: 2 }), /goed: Voor 3 mappen en labels[\s\S]*let: Er ligt een lijst klaar[\s\S]*info: Er liggen bestanden vast/); assert.ok(meet().bewaar);
});

test("opletten bij gevoelige gegevens en het label Vertrouwelijk tellen mee, en uit is met één knop hersteld", async () => {
  const m = meet(), zeg = (l: object, id: string) => feitenVan({ ...m, lekken: { ...m.lekken, ...l } })[id].map((f) => `${f.stand}: ${f.tekst}`).join("\n");
  assert.equal(m.lekken.gevoelig, "vragen"); assert.match(zeg({ gevraagd: 4, tegen: 1 }, "delen"), /goed: Je cloud vraagt het eerst[\s\S]*info: [^\n]*4 keer of iets[\s\S]*info: [^\n]*één keer iets tegen/); assert.match(zeg({ gevoelig: "tegenhouden" }, "delen"), /goed: Je cloud houdt gevoelige gegevens tegen/);
  assert.match(zeg({ label: 0 }, "gegevens"), /info: Nog geen bestand/); assert.match(zeg({ label: 2, link: "niet" }, "gegevens"), /goed: Op 2 bestanden[\s\S]*kan niet met een link/);
  // De teller van dit jaar telt mee, die van langer geleden niet.
  const nu = new Date(), oud = new Date(nu.getTime() - 400 * 864e5); setSetting("lekken_teller", JSON.stringify({ [nu.toISOString().slice(0, 7)]: { gevraagd: 2, tegen: 1 }, [oud.toISOString().slice(0, 7)]: { gevraagd: 9 } })); assert.deepEqual([meet().lekken.gevraagd, meet().lekken.tegen], [2, 1]);
  assert.ok((await bijlageVoor(1, "nl"))!.maatregelen.includes("lekken"));
  ok(await call("PUT", "/api/beleid", { id: "lek-gevoelig", stand: "voor", waarde: "niet" })); assert.ok(!(await bijlageVoor(1, "nl"))!.maatregelen.includes("lekken"));
  const t = (await taak("regel:lek-gevoelig"))!; assert.deepEqual(t.doe, { hoe: "regel", onderwerp: "delen", id: "lek-gevoelig", waarde: "vragen" }); ok(await call("PUT", "/api/beleid", { id: t.doe.id, stand: "verplicht", waarde: t.doe.waarde })); assert.equal(await taak("regel:lek-gevoelig"), undefined);
  // Wie iets opende staat in het register van verwerkingen, tot je het bijhouden uitzet.
  const inLijst = async () => ok(await call("GET", "/api/compliance/register/verwerkingen")).rijen.some((r: any) => r.id === "gezien"); assert.equal(await inLijst(), true); ok(await call("PUT", "/api/beleid", { id: "gezien-bijhouden", stand: "verplicht", waarde: false })); assert.equal(await inLijst(), false);
});

test("in het dossier: wat er met het nieuws, het bewijs en de signalen is gedaan, met namen alleen als je dat vraagt", async () => {
  const a = await alles(), stuk = (mensen: boolean) => dossier(a, { t: (s) => s, taal: "nl", mensen }).filter((x) => /Nieuws over lekken|Bewijs bij voorvallen|Opgevallen/.test(x.naam)).map((x) => String(x.inhoud)).join("\n"), zonder = stuk(false);
  assert.match(zonder, /Google Chrome/); assert.match(zonder, /Raakt ons niet/); assert.match(zonder, /Laptop kwijt/); assert.match(zonder, /Nagekeken, het klopte/); assert.match(zonder, /[0-9a-f]{64}/); assert.doesNotMatch(zonder, /Sanne/);
  const ik = ok(await call("GET", "/api/me")).user.name; const wie = new RegExp(`"?${ik}"?[;,]`); assert.doesNotMatch(zonder, wie); assert.match(stuk(true), wie);
});

test("verwerkersovereenkomst: je cloud vult in wat hij weet, en alleen voor de eigenaar", async () => {
  ok(await call("PUT", "/api/uitbreidingen/tekenen", { aan: true })); assert.equal((await stand()).verwerker.aan, true);
  ok(await call("POST", "/api/compliance/register/leveranciers", { waarden: { naam: "Hosting {BV}", doet: "Bewaart de back-ups", land: "Duitsland", contract: "ja", belang: "hoog" } })); ok(await call("POST", "/api/compliance/register/leveranciers", { waarden: { naam: "Schoonmaker", contract: "nvt", belang: "laag" } }));
  const b = ok(await call("GET", "/api/tekenen/contract/begin?soort=verwerker&taal=nl")); assert.match(b.tekst, /- Hosting BV \(Duitsland\): Bewaart de back-ups/); assert.doesNotMatch(b.tekst, /Schoonmaker|%/); assert.match(b.tekst, /- Iedereen logt in met een eigen account\./); assert.equal(b.velden.opzeg, "");
  const en = ok(await call("GET", "/api/tekenen/contract/begin?soort=verwerker&taal=en")).tekst; assert.match(en, /Everyone logs in with their own account/); assert.equal((en.match(/^## /gm) ?? []).length, (b.tekst.match(/^## /gm) ?? []).length);
  assert.equal(await bijlageVoor(sanneId, "nl"), undefined);
  // De tekst dekt wat artikel 28 vraagt, en alles tussen accolades is in te vullen.
  for (const w of [/schriftelijk om vraagt/, /geheimhouden/, /ander bedrijf/, /datalek/, /eigen gegevens/, /geeft de verwerker de gegevens terug of verwijdert/, /nakijken of laten nakijken/, /Europese Economische Ruimte/]) assert.match(b.tekst, w);
  const partij = (naam: string) => ({ naam, adres: "", kvk: "" }), v = vul(b.tekst, woorden({ soort: "verwerker", tekst: b.tekst, velden: { ...b.velden, opdracht: "De loonadministratie" }, ik: partij("Ik"), klant: partij("Bakkerij Jansen") }, "nl", "2026-12-29")); assert.doesNotMatch(v.tekst, /[{}]/); assert.match(v.tekst, /De loonadministratie/); assert.deepEqual(v.mist, []);
});
