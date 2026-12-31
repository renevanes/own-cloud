/** Contributie: uitrekenen, rondes, betalen, een bankafschrift ernaast leggen, incasso en betaalverzoeken. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "contributie-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "club.test", MAIL_FROM: "rene@club.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { dagHier } = await import("../src/dag.js");
const { plusDagen } = await import("../src/vereniging/basis.js");
const { inDelen, maandenOver } = await import("../src/vereniging/contributie.js");
const { werkdag } = await import("../src/vereniging/incasso.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { ruimContributie } = await import("../src/vereniging/ruim.js");
const { sepaTekst } = await import("../src/vereniging/bankbestand.js");

const IBAN = "NL91ABNA0417164300", VAN_PIET = "NL20INGB0001234567", VAN_MIA = "NL44RABO0123456789", INCASSANT = "NL12ZZZ123456780000";
let app: Awaited<ReturnType<typeof buildApp>>, baas = "", kas = "", tim = "", v = 0, ronde = 0; const lid: Record<string, number> = {};
const call = (method: string, url: string, payload?: unknown, token = tim) => app.inject({ method: method as "GET", url: `/api/vereniging${url}`, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) } });
const doe = async (method: string, url: string, body?: unknown, code = 200, token = tim) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return /^[[{]/.test(r.body) ? r.json() : r.body; };
const G = "/contributie", posten = async (vraag = "toon=alle") => (await doe("GET", `${G}/posten?v=${v}&${vraag}`)).items as any[], van = async (naam: string) => (await posten()).find((p) => p.naam.startsWith(naam));
const jaar = Number(dagHier().slice(0, 4)), nu = dagHier(), KEUZE = { soort: "contributie", bedrag: 0, soorten: [], team: "", verval: plusDagen(nu, 30), termijnen: 1, rato: true, gezin: 0 };
/** Een afschrift zoals een bank het geeft. */
const camt = (regels: { bedrag: number; naam?: string; iban?: string; tekst?: string; dag?: string }[], rekening = IBAN) => Buffer.from(`<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>${rekening}</IBAN></Id></Acct>${regels.map((r) => { const kant = r.bedrag > 0 ? "Dbtr" : "Cdtr"; return `<Ntry><Amt Ccy="EUR">${(Math.abs(r.bedrag) / 100).toFixed(2)}</Amt><CdtDbtInd>${r.bedrag > 0 ? "CRDT" : "DBIT"}</CdtDbtInd><BookgDt><Dt>${r.dag ?? nu}</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><${kant}><Pty><Nm>${r.naam ?? ""}</Nm></Pty></${kant}><${kant}Acct><Id><IBAN>${r.iban ?? ""}</IBAN></Id></${kant}Acct></RltdPties><RmtInf><Ustrd>${r.tekst ?? ""}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`; }).join("")}</Stmt></BkToCstmrStmt></Document>`);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken();
  const vraag = async (method: string, url: string, payload: object) => { const r = await app.inject({ method: method as "POST", url, payload, headers: { authorization: `Bearer ${baas}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  await vraag("PUT", "/api/gebruik", { soort: "vereniging" });
  const [timId, kasId] = await Promise.all(["Tim", "Kas"].map(async (name) => (await vraag("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number));
  tim = (await vraag("POST", "/api/login", { user: "tim", password: "Tim-wachtwoord-1" })).token; kas = (await vraag("POST", "/api/login", { user: "kas", password: "Kas-wachtwoord-1" })).token;
  v = (await vraag("POST", "/api/vereniging", { naam: "Tennisclub De Bal", bestuur: [{ wie: timId, functie: 2 }, { wie: timId, functie: 3 }, { wie: kasId, functie: 5 }] })).id;
  const { deze } = await doe("GET", ""), [gewoon, jeugd] = deze.soorten; await doe("PUT", `/soorten/${gewoon.id}`, { v, naam: "Lid", bedrag: 12000, vanaf: 18, tot: null }); await doe("PUT", `/soorten/${jeugd.id}`, { v, naam: "Jeugdlid", bedrag: 6000, vanaf: null, tot: 17 });
  const er = { v, sinds: `${jaar - 5}-01-01`, geboren: `${jaar - 40}-01-01` }, adres = { straat: "Dorpsstraat 1", postcode: "1234 AB", plaats: "Hoorn" };
  for (const [naam, w] of Object.entries({ piet: { voor: "Piet", tussen: "de", achter: "Vries", iban: VAN_PIET, ...adres }, mia: { voor: "Mia", achter: "Vries", geboren: `${jaar - 9}-01-01`, ouder: "Piet de Vries", ...adres }, ank: { voor: "Ank", achter: "Visser", wijze: "incasso", iban: VAN_MIA, mandaat_op: `${jaar - 1}-02-01` }, joost: { voor: "Joost", tussen: "van", achter: "Dekker" }, ere: { voor: "Ere", achter: "Lid", soort_id: deze.soorten[2].id } }))
    lid[naam] = (await doe("POST", "/leden", { ...er, ...w })).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("rekenen: termijnen, een deel van het jaar, werkdagen en letters voor de bank", () => {
  assert.deepEqual(inDelen(10000, 3), [3334, 3333, 3333]); assert.deepEqual(inDelen(12000, 4), [3000, 3000, 3000, 3000]);
  const j = { van: "2027-01-01", tot: "2027-12-31" }, s = { van: "2026-09-01", tot: "2027-08-31" };
  assert.deepEqual([maandenOver("2020-05-05", j), maandenOver("2027-01-20", j), maandenOver("2027-07-01", j), maandenOver("2027-12-31", j), maandenOver("2027-01-01", s), maandenOver("2026-09-01", s)], [12, 12, 6, 1, 8, 12]);
  assert.deepEqual([werkdag("2027-01-02"), werkdag("2027-01-03"), werkdag("2027-01-04")], ["2027-01-04", "2027-01-04", "2027-01-04"]);
  assert.equal(sepaTekst("//Café “Ünïek” & Zoon / Øst", 70), "Cafe Uniek Zoon / Ost"); assert.equal(sepaTekst("漢字", 70), "onbekend");
});

test("een ronde: eerst kijken, dan maken; wie niets betaalt staat er niet in", async () => {
  const plan = await doe("GET", `${G}/voorstel?v=${v}`); assert.equal(plan.jaren.length, 2);
  const w = { v, naam: "Contributie", van: `${jaar}-01-01`, keuze: KEUZE }, proef = await doe("POST", `${G}/rondes`, { ...w, proef: true }); assert.deepEqual([proef.aantal, proef.totaal, proef.gratis, proef.zonder.length, proef.incasso], [4, 42000, 1, 0, 1]); assert.equal((await posten()).length, 0, "kijken maakt nog niets");
  assert.equal((await doe("POST", `${G}/rondes`, { ...w, proef: true, keuze: { ...KEUZE, gezin: 50 } })).totaal, 39000, "Mia woont bij Piet: de helft"); await doe("POST", `${G}/rondes`, { ...w, keuze: { ...KEUZE, termijnen: 5 } }, 400); await doe("POST", `${G}/rondes`, w, 403, kas); await doe("GET", `${G}?v=${v}`, undefined, 404, baas).catch(() => doe("GET", `${G}?v=${v}`, undefined, 403, baas));
  ronde = (await doe("POST", `${G}/rondes`, w)).id; const s = await doe("GET", `${G}?v=${v}`, undefined, 200, kas); assert.deepEqual([s.tel.n, s.tel.open, s.tel.laatN, s.rondes[0].naam], [4, 42000, 0, "Contributie"]);
  const piet = await van("Piet"); assert.deepEqual([piet.bedrag, piet.kenmerk, piet.soort, piet.wijze], [12000, `C${ronde}-1-1`, "Lid", "zelf"]);
  // Wie er later bij komt, zet je er met één knop bij en betaalt alleen de rest van het jaar.
  const laat = (await doe("POST", "/leden", { v, voor: "Tijn", achter: "Kuiper", geboren: `${jaar - 30}-01-01`, sinds: `${jaar}-${nu.slice(5, 7)}-01` })).id, over = 13 - Number(nu.slice(5, 7)); assert.equal((await doe("GET", `${G}/rondes/${ronde}`)).erbij.aantal, 1);
  assert.equal((await doe("POST", `${G}/rondes/${ronde}/erbij`, { verval: plusDagen(nu, 14) })).aantal, 1); assert.equal((await van("Tijn")).bedrag, 1000 * over); await doe("POST", `${G}/rondes/${ronde}/erbij`, { verval: nu }, 409);
  await doe("DELETE", `/leden/${laat}`); assert.equal((await posten()).length, 4, "een lid dat er per ongeluk in stond neemt zijn open bedrag mee");
  // Eén bedrag voor een groepje, in drie termijnen.
  const kamp = (await doe("POST", `${G}/rondes`, { v, naam: "Kamp", van: `${jaar}-01-01`, keuze: { ...KEUZE, soort: "bedrag", bedrag: 10000, termijnen: 3, soorten: [(await doe("GET", "")).deze.soorten[1].id] } })).id, l = (await posten(`toon=alle&ronde=${kamp}`)); assert.deepEqual(l.map((p) => [p.naam, p.bedrag, p.termijn]), [["Mia Vries", 3334, 1], ["Mia Vries", 3333, 2], ["Mia Vries", 3333, 3]]); await doe("DELETE", `${G}/rondes/${kamp}`); assert.equal((await posten()).length, 4);
});

test("betalen, een deel, te veel aangeklikt, kwijtschelden en een andere vervaldag", async () => {
  const p = await van("Joost"), url = `${G}/posten/${p.id}`; await doe("POST", `${url}/betaald`, { dag: nu, bedrag: 5000, hoe: "contant" }, 403, kas);
  let h = await doe("POST", `${url}/betaald`, { dag: nu, bedrag: 5000, hoe: "contant" }); assert.deepEqual([h.open, h.betaald, h.betalingen[0].door], [7000, 5000, "Tim"]); assert.equal(h.verzoek.tekst.includes("€ 70,00"), true, h.verzoek.tekst); await doe("DELETE", `/leden/${lid.joost}`, undefined, 409); await doe("DELETE", `${G}/rondes/${ronde}`, undefined, 409);
  await doe("DELETE", `${G}/betalingen/${h.betalingen[0].id}`); h = await doe("GET", url); assert.equal(h.open, 12000); h = await doe("PATCH", url, { kwijt: 2000, reden: "Blessure" }); assert.deepEqual([h.open, h.kwijt, h.reden], [10000, 2000, "Blessure"]); await doe("PATCH", url, { kwijt: 99999 }, 400);
  h = await doe("PATCH", url, { verval: plusDagen(nu, -10) }); assert.equal(h.laat, true); assert.match(h.verzoek.onderwerp, /^Herinnering: Contributie/); assert.deepEqual((await posten("toon=laat")).map((x) => x.naam), ["Joost van Dekker"]); assert.deepEqual((await posten("toon=open&q=vries")).map((x) => x.naam), ["Mia Vries", "Piet de Vries"]);
  await doe("POST", `${G}/posten/${p.id}/betaald`, { dag: plusDagen(nu, 9), bedrag: 100, hoe: "bank" }, 400);
});

test("zonder rekening is er geen QR-code; het eerste afschrift vult hem in", async () => {
  const p = await van("Piet"); assert.equal((await doe("GET", `${G}/posten/${p.id}`)).verzoek.qr, false); await doe("GET", `${G}/posten/${p.id}/qr.svg`, undefined, 404); await doe("POST", `${G}/bank?v=${v}`, Buffer.from("geen afschrift"), 400);
  // Piet noemt het kenmerk en betaalt twee delen; Mia komt van Piets rekening; Joost noemt niets; iemand geeft een gift.
  const r = await doe("POST", `${G}/bank?v=${v}`, camt([{ bedrag: 4000, naam: "P de Vries", tekst: `contributie ${p.kenmerk}` }, { bedrag: 8000, naam: "P de Vries", tekst: `rest c${ronde} 1 1`, iban: VAN_PIET }, { bedrag: 6000, naam: "P de Vries", iban: VAN_PIET, tekst: "voor Mia" }, { bedrag: 10000, naam: "J. van Dekker", iban: "NL02ABNA0123456789", tekst: "tennis" }, { bedrag: 2500, naam: "Oma Bakker", tekst: "gift" }, { bedrag: -9900, naam: "Verhuurder", tekst: "huur baan" }]));
  assert.deepEqual([r.gelezen, r.nieuw, r.betaald, r.bedrag], [6, 5, 2, 12000]); assert.equal((await van("Piet")).open, 0); assert.equal((await doe("GET", "")).deze.gegevens.iban, IBAN); assert.equal((await doe("GET", `${G}/posten/${(await van("Mia")).id}`)).verzoek.qr, true);
  const joost = r.items.find((x: any) => x.bedrag === 10000); assert.deepEqual([joost.voorstel.waarom, joost.voorstel.posten[0].naam], ["naam", "Joost van Dekker"]); assert.deepEqual(r.items.map((x: any) => [x.bedrag, !!x.voorstel]).sort(), [[10000, true], [2500, false], [6000, true]].sort());
  // Nog een keer hetzelfde afschrift doet niets, en dat van een andere rekening weigeren we.
  assert.equal((await doe("POST", `${G}/bank?v=${v}`, camt([{ bedrag: 4000, naam: "P de Vries", tekst: `contributie ${p.kenmerk}` }]))).nieuw, 0); await doe("POST", `${G}/bank?v=${v}`, camt([{ bedrag: 1 }], VAN_MIA), 400);
  const zet = async (wie: (x: any) => boolean, l: number[]) => { const rij = (await doe("GET", `${G}/bank?v=${v}`)).items.find(wie); return doe("POST", `${G}/bank/bij`, { v, regel: rij.id, posten: l }); };
  await zet((x) => x.bedrag === 10000, [joost.voorstel.posten[0].id]); assert.equal((await van("Joost")).open, 0); await zet((x) => x.bedrag === 2500, []); assert.deepEqual(db.prepare("SELECT naam, tekst, stand FROM vereniging_bankregels WHERE bedrag = 2500").get(), { naam: "", tekst: "", stand: "niet" });
  const mia = await van("Mia"); assert.equal((await zet((x) => x.bedrag === 6000, [mia.id])).items.length, 0); const h = await doe("GET", `${G}/posten/${mia.id}`); await doe("DELETE", `${G}/betalingen/${h.betalingen[0].id}`); assert.equal((await doe("GET", `${G}/bank?v=${v}`)).items.length, 1, "een betaling die er niet hoort staat weer open"); await zet((x) => x.bedrag === 6000, [mia.id]);
  // Piets rekening kennen we nu ook voor Mia.
  await doe("POST", `${G}/rondes`, { v, naam: "Toernooi", van: `${jaar}-01-01`, keuze: { ...KEUZE, soort: "bedrag", bedrag: 1500 } }); const t = await doe("POST", `${G}/bank?v=${v}`, camt([{ bedrag: 3000, naam: "P de Vries", iban: VAN_PIET, tekst: "toernooi" }])); assert.equal(t.betaald, 1); assert.deepEqual((await posten("toon=open")).filter((x) => /Vries/.test(x.naam)), []);
});

test("incasso: een bestand voor de bank, afgeschreven, en teruggeboekt", async () => {
  const morgen = plusDagen(nu, 1), ver = werkdag(plusDagen(nu, 40)); assert.deepEqual((await doe("GET", `${G}/incasso?v=${v}&dag=${ver}`)).mist, ["incassant"]); await doe("POST", `${G}/incasso`, { v, dag: ver }, 409); await doe("PATCH", "", { v, gegevens: { incassant: INCASSANT } });
  // Vandaag kan niet meer. In het weekend schuift vandaag naar maandag en dat mag wel; neem dan een werkdag die voorbij is.
  const k = await doe("GET", `${G}/incasso?v=${v}&dag=${ver}`); assert.deepEqual([k.aantal, k.bedrag, k.niet.length], [2, 13500, 0]); await doe("POST", `${G}/incasso`, { v, dag: werkdag(nu) === nu ? nu : plusDagen(nu, -3) }, 400); await doe("GET", `${G}/incasso?v=${v}&dag=${morgen}`);
  let { id } = await doe("POST", `${G}/incasso`, { v, dag: ver }); assert.equal((await van("Ank")).incasso, id); await doe("DELETE", `${G}/incasso/${id}`); assert.equal((await van("Ank")).incasso, null); id = (await doe("POST", `${G}/incasso`, { v, dag: ver })).id;
  const xml = await doe("GET", `${G}/incasso/${id}.xml`) as string; for (const s of [`<IBAN>${VAN_MIA}</IBAN>`, `<IBAN>${IBAN}</IBAN>`, INCASSANT, `<InstdAmt Ccy="EUR">120.00</InstdAmt>`, "<CtrlSum>135.00</CtrlSum>", "<NbOfTxs>2</NbOfTxs>", `<ReqdColltnDt>${ver}</ReqdColltnDt>`, `<DtOfSgntr>${jaar - 1}-02-01</DtOfSgntr>`, `<EndToEndId>C${ronde}-3-1</EndToEndId>`]) assert.ok(xml.includes(s), `${s} staat erin`);
  assert.equal(xml.split("<").length, xml.split(">").length); await doe("GET", `${G}/incasso/${id}.xml`, undefined, 403, kas); await doe("POST", `${G}/incasso/${id}/gedaan`, undefined, 409);
  // De bank boekt het hele bedrag in één keer bij: dan staat iedereen op betaald.
  db.prepare("UPDATE vereniging_incassos SET dag = ? WHERE id = ?").run(nu, id); const r = await doe("POST", `${G}/bank?v=${v}`, camt([{ bedrag: 13500, tekst: "SEPA incassobatch" }])); assert.deepEqual([r.incasso, r.items.length], [1, 0]); assert.equal((await van("Ank")).open, 0);
  assert.equal(db.prepare("SELECT mandaat_laatst FROM vereniging_leden WHERE id = ?").pluck().get(lid.ank), nu);
  const terug = await doe("POST", `${G}/bank?v=${v}`, camt([{ bedrag: -12000, naam: "A Visser", tekst: `STORNO C${ronde}-3-1` }])); assert.equal(terug.terug, 1); const ank = (await posten("toon=open")).find((p) => p.kenmerk === `C${ronde}-3-1`); assert.deepEqual([ank.open, ank.wijze], [12000, "zelf"]);
  // Een machtiging die drie jaar niet gebruikt is, mag niet meer.
  await doe("PATCH", `${G}/posten/${ank.id}`, { wijze: "incasso" }); db.prepare("UPDATE vereniging_leden SET mandaat_laatst = ?, mandaat_op = ? WHERE id = ?").run(`${jaar - 4}-01-01`, `${jaar - 6}-01-01`, lid.ank); assert.equal((await doe("GET", `${G}/incasso?v=${v}&dag=${ver}`)).niet[0].waarom, "verlopen");
});

test("betaalverzoeken op papier, een herinnering onthouden, en de lijst voor de kascommissie", async () => {
  const r = await call("GET", `${G}/brieven.pdf?v=${v}&merk=1`); assert.equal(r.statusCode, 200); assert.equal(r.rawPayload.subarray(0, 5).toString(), "%PDF-"); assert.equal((await posten("toon=open")).every((p) => p.herinnerd === 1), true); await doe("GET", `${G}/brieven.pdf?v=${v}`, undefined, 403, kas);
  const lijst = await doe("GET", `${G}/contributie.csv?v=${v}`, undefined, 200, kas) as string; assert.match(lijst, /Kwijtgescholden/); assert.match(lijst, new RegExp(`Joost van Dekker;Lid;C${ronde}-4-1;[^;]*;120,00;20,00;100,00;0,00;${nu} 100,00 Bank`));
  assert.equal((await doe("GET", `${G}/posten?v=${v}&toon=alle&lid=${lid.piet}`)).totaal, 2);
});

test("oude jaren gaan weg als de bewaartijd om is, en eerder niet", async () => {
  const tel = () => ["rondes", "posten", "betalingen"].map((t) => Number(db.prepare(`SELECT COUNT(*) FROM vereniging_${t} WHERE groep_id = ?`).pluck().get(v)) > 0), tot = db.prepare("SELECT MAX(tot) FROM vereniging_rondes WHERE groep_id = ?").pluck().get(v) as string;
  assert.deepEqual(tel(), [true, true, true]); ruimContributie(plusDagen(tot, 2550)); assert.deepEqual(tel(), [true, true, true]);
  zetBeleid("cloud", { "contributie-bewaren": { stand: "verplicht", waarde: 0 } }); ruimContributie(plusDagen(tot, 9000)); assert.deepEqual(tel(), [true, true, true]); zetBeleid("cloud", { "contributie-bewaren": null });
  ruimContributie(plusDagen(tot, 2560)); assert.deepEqual(tel(), [false, false, false]); assert.equal(db.prepare("SELECT COUNT(*) FROM vereniging_bankregels WHERE groep_id = ?").pluck().get(v), 0);
});
