/** Contacten uit de accounts op je telefoon (ook Google) komen vanzelf in je cloud, zonder dubbele en zonder te overschrijven wat je hier wijzigde. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-telefooncontacten-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "tel.test"; process.env.MAIL_FROM = "owner@tel.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { importVCards } = await import("../src/dav.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const call = (method: string, url: string, payload?: unknown, wie = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${wie}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const PIXEL = "a".repeat(16), OUD = "b".repeat(16), GOOGLE = "com.google|rene@gmail.test", LOS = "|";
type C = { sleutel: string; naam: string; bel?: string[]; mail?: string[]; [k: string]: any };
/** Zoals de app het stuurt. */
const vorm = ({ sleutel, naam, bel = [], mail = [], eerder, foto, ...d }: C) => {
  const c = { sleutel, naam, ...(eerder ? { eerder } : {}), ...(foto ? { foto } : {}), details: { phones: bel.map((waarde) => ({ waarde, soort: "cell" })), emails: mail.map((waarde) => ({ waarde, soort: "" })), ...d } };
  return { ...c, hash: crypto.createHash("sha256").update(JSON.stringify([naam, c.details, foto])).digest("hex").slice(0, 16) };
};
/** Eén ronde van een telefoon: dit staat er nu, alles bij elkaar. */
async function ronde(contacten: C[], { toestel = PIXEL, rekening = GOOGLE, wissen = false, omgeving = undefined as number | undefined } = {}) {
  const { stand } = ok(await call("GET", `/api/contacts/telefoon/${toestel}`)), stuur = contacten.map(vorm).filter((c) => stand[rekening]?.[c.sleutel] !== c.hash);
  const uit = stuur.length ? ok(await call("POST", `/api/contacts/telefoon/${toestel}`, { rekening, ...(omgeving ? { omgeving } : {}), contacten: stuur })) : { nieuw: 0, gekoppeld: 0, gewijzigd: 0, mislukt: 0 };
  return { ...uit, gestuurd: stuur.length, ...ok(await call("POST", `/api/contacts/telefoon/${toestel}/klaar`, { rekeningen: [{ rekening, sleutels: contacten.map((c) => c.sleutel) }], wissen })) };
}
const alle = async (q = "") => ok(await call("GET", `/api/contacts${q}`)) as any[];
const een = async (naam: string) => { const l = (await alle()).filter((c) => c.name === naam); assert.equal(l.length, 1, `${naam}: ${l.length}`); return l[0]; };
const wijzig = async (c: any, d: object, name = c.name) => ok(await call("PUT", `/api/contacts/${c.id}`, { name, revision: c.revision, details: { ...c.details, ...d } }));
const nummers = (c: any) => c.details.phones.map((p: any) => p.waarde);
const ANNA: C = { sleutel: "s:1a", naam: "Anna de Vries", bel: ["0612345678"], mail: ["anna@x.test"] };

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { db.prepare("DELETE FROM contacts").run(); db.prepare("DELETE FROM contact_bron").run(); });

test("alles van een contact komt mee, en een tweede ronde stuurt niets", async () => {
  const vol: C = { ...ANNA, bel: ["0612345678", "020 1234567"], verjaardag: "1985-04-12", bedrijf: "Bakkerij; Zn", notitie: "eerste\ntweede", groepen: ["Imported on 12/27/26", "Familie"], adressen: [{ straat: "Dorpsstraat 1", postcode: "3511 AA", plaats: "Utrecht", soort: "home" }] };
  const r = await ronde([vol, { sleutel: "s:2b", naam: "Bram" }]); assert.deepEqual([r.nieuw, r.mislukt], [2, 0]);
  const c = await een("Anna de Vries");
  assert.deepEqual([nummers(c), c.email, c.details.verjaardag, c.details.bedrijf, c.details.notitie, c.details.groepen, c.details.adressen[0].plaats, c.details.adressen[0].soort], [["0612345678", "020 1234567"], "anna@x.test", "1985-04-12", "Bakkerij; Zn", "eerste\ntweede", ["Familie"], "Utrecht", "home"]);
  assert.equal((await ronde([vol, { sleutel: "s:2b", naam: "Bram" }])).gestuurd, 0); assert.equal((await een("Anna de Vries")).revision, 1);
});

test("wat er al stond (bijvoorbeeld uit een bestand) komt niet dubbel, en wordt aangevuld", async () => {
  importVCards(["FN:Vries, Anna de\r\nTEL:+31 6 12345678\r\nNOTE:van hier", "FN:Jan Smit\r\nTEL:0301111111", "FN:0687654321\r\nTEL:0687654321"].map((r) => `BEGIN:VCARD\r\nVERSION:3.0\r\n${r}\r\nEND:VCARD\r\n`).join(""), 1);
  const r = await ronde([{ ...ANNA, notitie: "van daar" }, { sleutel: "s:3", naam: "Jan Smit", bel: ["0302222222"] }, { sleutel: "s:4", naam: "Kees", bel: ["+31687654321"] }]);
  assert.deepEqual([r.gekoppeld, r.nieuw], [2, 1]); // een andere Jan Smit is iemand anders
  const a = await een("Vries, Anna de"); assert.deepEqual([nummers(a), a.email, a.details.notitie], [["+31 6 12345678"], "anna@x.test", "van hier"]);
  assert.equal((await alle()).filter((c) => c.name === "Jan Smit").length, 2); assert.equal(nummers(await een("Kees")).length, 1);
});

test("twee mensen met dezelfde naam in één account blijven twee mensen", async () => {
  assert.equal((await ronde([{ sleutel: "s:1", naam: "Jan" }, { sleutel: "s:2", naam: "Jan" }])).nieuw, 2);
});

test("een wijziging daar komt binnen; wat je hier wijzigde blijft staan", async () => {
  await ronde([{ ...ANNA, bel: ["0612345678", "0201234567"], notitie: "oud" }]);
  await wijzig(await een("Anna de Vries"), { notitie: "zelf getypt", phones: [{ waarde: "0612345678", soort: "cell" }, { waarde: "0201234567", soort: "cell" }, { waarde: "0301234567", soort: "work" }] });
  const r = await ronde([{ ...ANNA, naam: "Anna Bakker", bel: ["0612345678", "0101234567"], notitie: "nieuw" }]); assert.equal(r.gewijzigd, 1);
  const c = await een("Anna Bakker"); assert.deepEqual([nummers(c), c.details.notitie], [["0612345678", "0301234567", "0101234567"], "zelf getypt"]);
  // Een nummer dat je hier weghaalde, komt niet terug als daar iets anders wijzigt.
  await wijzig(c, { phones: [{ waarde: "0101234567", soort: "cell" }] }, "Anna B.");
  await ronde([{ ...ANNA, naam: "Anna Bakker", bel: ["0612345678", "0101234567"], notitie: "nieuw", bedrijf: "Werk" }]);
  const d = await een("Anna B."); assert.deepEqual([nummers(d), d.details.bedrijf], [["0101234567"], "Werk"]);
});

test("weggegooid in de cloud blijft weg, tot je het toch ophaalt", async () => {
  await ronde([ANNA]); ok(await call("DELETE", `/api/contacts/${(await een("Anna de Vries")).id}`));
  const r = await ronde([{ ...ANNA, bedrijf: "Werk" }]); assert.deepEqual([(await alle()).length, r.hierWeg], [0, 1]);
  assert.equal(ok(await call("POST", `/api/contacts/telefoon/${PIXEL}/opnieuw`)).aantal, 1); await ronde([{ ...ANNA, bedrijf: "Werk" }]);
  assert.equal((await een("Anna de Vries")).details.bedrijf, "Werk");
});

test("verwijderen en meteen ongedaan maken: het contact blijft bijgehouden", async () => {
  await ronde([ANNA]); const { kaart } = ok(await call("DELETE", `/api/contacts/${(await een("Anna de Vries")).id}`)); ok(await call("POST", "/api/contacts/terugzetten", { kaart }));
  await ronde([{ ...ANNA, bedrijf: "Werk" }]); assert.equal((await een("Anna de Vries")).details.bedrijf, "Werk");
});

test("samenvoegen neemt de koppeling mee, en ongedaan maken ook", async () => {
  const mies = { sleutel: "s:9", naam: "A. de Vries", bel: ["0612345678"] }; await ronde([ANNA, mies]);
  const ids = [(await een("Anna de Vries")).id, (await een("A. de Vries")).id], { terug } = ok(await call("POST", "/api/contact-dubbel/samen", { ids }));
  await ronde([ANNA, { ...mies, bedrijf: "Werk" }]); assert.equal((await alle()).length, 1); const c = await een("Anna de Vries"); assert.equal(c.details.bedrijf, "Werk");
  ok(await call("POST", "/api/contact-dubbel/terug", { ...terug, revision: c.revision })); await ronde([ANNA, { ...mies, bedrijf: "Thuis" }]);
  assert.deepEqual([(await een("Anna de Vries")).details.bedrijf, (await een("A. de Vries")).details.bedrijf], ["", "Thuis"]);
});

test("weg op de telefoon: blijft standaard staan, gaat mee als je dat koos, maar nooit als een account leegraakt", async () => {
  const veel = Array.from({ length: 20 }, (_, i) => ({ sleutel: `s:${i}`, naam: `Persoon ${i}` })); await ronde(veel);
  await ronde(veel.slice(1)); assert.equal((await alle()).length, 20);
  await wijzig(await een("Persoon 1"), { notitie: "van mij" });
  const r = await ronde(veel.slice(3), { wissen: true }); assert.deepEqual([r.gewist, r.gebleven], [1, 1]); assert.equal((await alle()).length, 19);
  const leeg = await ronde(veel.slice(12), { wissen: true }); assert.deepEqual([leeg.gewist, leeg.gebleven], [0, 9]); await ronde([], { wissen: true }); assert.equal((await alle()).length, 19);
  // Een account dat niet meer meedoet wist ook niets.
  ok(await call("POST", `/api/contacts/telefoon/${PIXEL}/klaar`, { rekeningen: [], wissen: true })); assert.equal((await alle()).length, 19);
  await ronde(veel); assert.equal((await alle()).length, 20); // alleen Persoon 2, die echt gewist was, komt terug
});

test("twee telefoons met hetzelfde account: niets dubbel, en een telefoon die achterloopt draait niets terug", async () => {
  await ronde([{ ...ANNA, bel: ["0612345678"] }]); await ronde([{ ...ANNA, bel: ["0612345678"] }], { toestel: OUD });
  await ronde([{ ...ANNA, bel: ["0699999999"] }]); await ronde([{ ...ANNA, bel: ["0612345678"] }], { toestel: OUD });
  await ronde([{ ...ANNA, bel: ["0699999999"] }], { toestel: OUD });
  assert.deepEqual(nummers(await een("Anna de Vries")), ["0699999999"]);
  ok(await call("DELETE", `/api/contacts/${(await een("Anna de Vries")).id}`)); await ronde([{ ...ANNA, bel: ["0699999999"] }], { toestel: "c".repeat(16) }); assert.equal((await alle()).length, 0);
});

test("weg op beide telefoons gaat mee; een oude telefoon die zich een maand niet meldt houdt niets tegen, en mag terugkomen", async () => {
  const bram: C = { sleutel: "s:2b", naam: "Bram" }, carla: C = { sleutel: "s:3c", naam: "Carla", bel: ["0611111111", "0622222222"] }, samen = [ANNA, bram, carla], keus = { wissen: true };
  await ronde(samen); await ronde(samen, { toestel: OUD });
  await ronde([ANNA, carla], keus); assert.equal((await alle()).length, 3); // staat nog op de andere
  assert.equal((await ronde([ANNA, carla], { toestel: OUD, ...keus })).gewist, 1); assert.equal((await alle()).length, 2);
  const stand = JSON.parse(getSetting("contacten_telefoons:1")!); setSetting("contacten_telefoons:1", JSON.stringify({ ...stand, [OUD]: Date.now() - 40 * 864e5 }));
  await ronde([ANNA, carla]); await ronde([{ ...carla, bel: ["0611111111"] }], keus);
  assert.deepEqual((await alle()).map((c) => [c.name, nummers(c)]), [["Carla", ["0611111111"]]]);
  await ronde([carla], { toestel: OUD }); assert.deepEqual(nummers(await een("Carla")), ["0611111111"]); // wat hij nog wist, was al weg
});

test("langs twee wegen (de telefoon en rechtstreeks bij Google, of bij een andere dienst): niets dubbel, en wat overal weg is gaat mee", async () => {
  const { neemOver, rondAf } = await import("../src/contacten/bijhouden.js"), keus = { wissen: true };
  /** Een ronde rechtstreeks bij de dienst, zoals src/bijhouden dat doet. */
  const dienst = (contacten: C[], rekening = GOOGLE, toestel = "bijhouden:7") => { const r = neemOver(1, { toestel, rekening }, contacten.map(vorm)); return { ...r, ...rondAf(1, toestel, [{ rekening, sleutels: contacten.map((c) => c.sleutel) }], true) }; };
  const bram: C = { sleutel: "s:2b", naam: "Bram", bel: ["0687654321"] }, rest = Array.from({ length: 5 }, (_, i) => ({ sleutel: `s:9${i}`, naam: `Persoon ${i}` }));
  await ronde([ANNA, bram, ...rest]); assert.deepEqual([dienst([{ ...ANNA, bel: ["+31 6 12345678"] }, bram, ...rest]).nieuw, (await alle()).length], [0, 7]);
  // Een nieuw nummer: Google weet het eerder dan de telefoon. Geen van beide draait de ander terug.
  dienst([{ ...ANNA, bel: ["0699999999"] }, bram, ...rest]); await ronde([ANNA, bram, ...rest]); await ronde([{ ...ANNA, bel: ["0699999999"] }, bram, ...rest]); assert.deepEqual(nummers(await een("Anna de Vries")), ["0699999999"]);
  // Bram staat ook in iCloud, onder een ander nummer. Pas als hij overal weg is, gaat hij hier ook weg.
  const icloud = (l: C[]) => dienst(l, "dav|8", "bijhouden:8"), daar = [{ ...bram, sleutel: "/bram.vcf" }, ...rest.map((r, i) => ({ ...r, sleutel: `/p${i}.vcf` }))]; assert.deepEqual([icloud(daar).nieuw, (await alle()).length], [0, 7]);
  dienst([{ ...ANNA, bel: ["0699999999"] }, ...rest]); await ronde([{ ...ANNA, bel: ["0699999999"] }, ...rest], keus); assert.equal((await alle()).length, 7);
  assert.equal(icloud(daar.slice(1)).gewist, 1); assert.deepEqual((await alle()).filter((c) => c.name === "Bram"), []);
  // Hier weggegooid: geen van de drie haalt hem terug.
  ok(await call("DELETE", `/api/contacts/${(await een("Persoon 0")).id}`)); await ronde([{ ...ANNA, bel: ["0699999999"] }, { ...rest[0], notitie: "nieuw" }, ...rest.slice(1)]); dienst([{ ...ANNA, bel: ["0699999999"] }, { ...rest[0], notitie: "nieuw" }, ...rest.slice(1)]); icloud([{ ...daar[1], notitie: "nieuw" }, ...daar.slice(2)]);
  assert.equal((await alle()).length, 5);
});

test("een contact krijgt later zijn vaste nummer; en na het wissen van een telefoon is nummer 5 iemand anders", async () => {
  await ronde([{ sleutel: "r:5", naam: "Nieuw" }]); await ronde([{ sleutel: "s:ff", eerder: "r:5", naam: "Nieuw", bel: ["0611111111"] }]);
  assert.deepEqual(nummers(await een("Nieuw")), ["0611111111"]); assert.equal(db.prepare("SELECT COUNT(*) FROM contact_bron").pluck().get(), 1);
  await ronde([{ sleutel: "r:7", naam: "Opa", bel: ["0301234567"] }], { rekening: LOS }); await ronde([{ sleutel: "r:7", naam: "Tandarts", bel: ["0209876543"] }], { rekening: LOS });
  assert.deepEqual(nummers(await een("Opa")), ["0301234567"]); assert.deepEqual(nummers(await een("Tandarts")), ["0209876543"]);
});

test("de app ziet welke contacten al onder Google op die telefoon staan", async () => {
  await ronde([ANNA]); ok(await call("POST", "/api/contacts", { name: "Alleen hier" }));
  const bekend = async (t = PIXEL) => (await alle(`?toestel=${t}`)).filter((c) => c.bekend).map((c) => c.name);
  assert.deepEqual([await bekend(), await bekend(OUD), (await alle()).some((c) => "bekend" in c)], [["Anna de Vries"], [], false]);
  await wijzig(await een("Anna de Vries"), { phones: [{ waarde: "0688888888", soort: "cell" }] }); assert.deepEqual(await bekend(), []); // nieuw nummer: dat moet wel op de telefoon komen
  await ronde([]); assert.deepEqual(await bekend(), []);
});

test("met alles=1 is een contact pas bekend als alles ervan op de telefoon staat", async () => {
  const bekend = async (alles: boolean) => (await alle(`?toestel=${PIXEL}${alles ? "&alles=1" : ""}`)).some((c) => c.bekend);
  const adres = { straat: "Dorpsstraat 1", postcode: "3511 AA", plaats: "Utrecht", regio: "", land: "", postbus: "", extra: "", soort: "home" };
  const vol: C = { ...ANNA, bel: ["0612345678", "0201234567"], verjaardag: "1985-04-12", bedrijf: "Bakker", notitie: "een\ntwee", adressen: [adres] };
  await ronde([vol]); assert.deepEqual([await bekend(false), await bekend(true)], [true, true]);
  const begin = (await een(ANNA.naam)).details;
  for (const d of [{ phones: [...begin.phones, { waarde: "0301111111", soort: "" }] }, { emails: [...begin.emails, { waarde: "b@x.test", soort: "" }] }, { adressen: [adres, { ...adres, straat: "Kade 2" }] }, { verjaardag: "1985-04-13" }, { bedrijf: "Slager" }, { notitie: "van hier" }]) {
    await wijzig(await een(ANNA.naam), d); assert.deepEqual([await bekend(false), await bekend(true)], [true, false], Object.keys(d)[0]);
    await wijzig(await een(ANNA.naam), begin); assert.equal(await bekend(true), true);
  }
});

test("foto: komt mee, volgt een nieuwe foto daar, en een foto die je hier koos blijft", async () => {
  const sharp = (await import("sharp")).default, foto = async (k: string) => (await sharp({ create: { width: 40, height: 40, channels: 3, background: k } }).jpeg().toBuffer()).toString("base64");
  const [rood, blauw, groen] = await Promise.all(["#f00", "#00f", "#0f0"].map(foto)), nu = async (naam = "Anna de Vries") => { const r = await call("GET", `/api/contacts/${(await een(naam)).id}/foto`); return r.statusCode === 200 ? r.rawPayload.toString("base64") : null; };
  await ronde([{ ...ANNA, foto: rood }]); assert.equal(await nu(), rood); await ronde([{ ...ANNA, foto: blauw }]); assert.equal(await nu(), blauw);
  const c = await een("Anna de Vries"); ok(await call("PUT", `/api/contacts/${c.id}`, { name: c.name, revision: c.revision, foto: groen, details: c.details }));
  await ronde([{ ...ANNA, foto: rood }]); assert.equal(await nu(), groen); await ronde([ANNA]); assert.equal(await nu(), groen);
  await ronde([ANNA, { sleutel: "s:7", naam: "Piet", foto: rood }]); await ronde([ANNA, { sleutel: "s:7", naam: "Piet" }]); assert.equal(await nu("Piet"), null);
});

test("nieuwe contacten in de gekozen omgeving; en je ziet nooit iets van een ander", async () => {
  ok(await call("POST", "/api/omgevingen", { naam: "Bedrijf", soort: "bedrijf", kleur: "#2f6db3" }));
  const id = ok(await call("GET", `/api/contacts/telefoon/${PIXEL}`)).omgevingen.find((x: any) => x.naam === "Bedrijf").id;
  await ronde([ANNA], { omgeving: id }); assert.ok((await een("Anna de Vries")).boek);
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" })); const sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
  assert.deepEqual(ok(await call("GET", `/api/contacts/telefoon/${PIXEL}`, undefined, sanne)).stand, {}); ok(await call("POST", `/api/contacts/telefoon/${PIXEL}`, { rekening: GOOGLE, contacten: [vorm(ANNA)] }, sanne));
  assert.equal((await alle()).length, 1); assert.equal(ok(await call("GET", "/api/contacts", undefined, sanne)).length, 1);
});

test("een onbruikbaar contact houdt de rest niet tegen", async () => {
  const r = await ronde([{ sleutel: "s:1", naam: "Kapot", foto: "geen-foto!" }, ANNA]); assert.deepEqual([r.nieuw, r.mislukt], [1, 1]);
  ok(await call("POST", "/api/contacts/telefoon/kort", { rekening: GOOGLE, contacten: [] }), 400);
});

test("snel genoeg met veel contacten", async () => {
  const veel = Array.from({ length: 3000 }, (_, i) => vorm({ sleutel: `s:${i}`, naam: `Persoon ${i}`, bel: [`06${10_000_000 + i}`], mail: [`p${i}@x.test`] }));
  let langst = 0; for (let i = 0; i < veel.length; i += 100) { const t = performance.now(); ok(await call("POST", `/api/contacts/telefoon/${PIXEL}`, { rekening: GOOGLE, contacten: veel.slice(i, i + 100) })); langst = Math.max(langst, performance.now() - t); }
  assert.equal(db.prepare("SELECT COUNT(*) FROM contacts").pluck().get(), 3000); assert.ok(langst < 1500, `${langst} ms`); console.log(`langste stapel: ${Math.round(langst)} ms`);
});
