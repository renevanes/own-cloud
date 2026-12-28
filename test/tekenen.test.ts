/** Ondertekenen: iemand zonder account tekent met een link die je zelf stuurt, en daarna is er één pdf met de handtekeningen en het bewijs. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { aanvraag, pdfLib } from "./helpers/formulierpdf.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tekenen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { addFile, trash, uploadDir } = await import("../src/bestanden/store.js");
const { getFile } = await import("../src/bestanden/basis.js");
const { mijnDeellinks } = await import("../src/deellinks.js");
const { overzicht } = await import("../src/rollen/toegang.js");
const { tekenRonde } = await import("../src/tekenen/klaar.js");
const { FEATURES } = await import("../src/cluster/updates.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", lidId = 0, klant = "", inhoud: Buffer;
const DAG = 864e5;
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
/** De ander: zonder account. */
const bezoek = (url: string, form?: Record<string, string>, kop: Record<string, string> = {}) => app.inject({ method: form ? "POST" : "GET", url, headers: { "user-agent": "Mozilla/5.0 (Linux; Android 15) Chrome/130.0 Mobile", ...kop, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, ...(form ? { payload: new URLSearchParams(form).toString() } : {}) });
const zetPdf = (naam: string, b: Buffer = inhoud, owner = 1) => { const p = path.join(uploadDir(), crypto.randomUUID()); fs.writeFileSync(p, b); return addFile(p, { owner, parent: null, name: naam, size: b.length, sha256: crypto.createHash("sha256").update(b).digest("hex") }).file; };
const LIJN = JSON.stringify([[100, 500, 300, 200, 600, 700, 900, 300, 1200, 600]]);
interface S { id: string; status: string; mensen: { id: string; naam: string; ik: boolean; link: string | null; code: string | null; status: string; veld: unknown }[]; [k: string]: any }
const PLEK = { blad: 0, x: 0.1, y: 0.8, b: 0.3, h: 0.07 };
/** Een stuk dat klaarstaat, met één ander die tekent. */
async function klaar(o: { code?: boolean; ik?: boolean; klant?: string } = {}): Promise<S> {
  const s: S = await doe("POST", "/api/tekenen", { bestand: zetPdf(`Afspraak ${crypto.randomUUID().slice(0, 8)}.pdf`).id, ...(o.klant ? { klant: o.klant } : {}) });
  await doe("PUT", `/api/tekenen/${s.id}`, { code: !!o.code, mensen: [{ naam: "Łukasz <Vos>", veld: PLEK }, ...(o.ik ? [{ naam: "Rene", ik: true }] : [])] });
  return doe("POST", `/api/tekenen/${s.id}/klaar`);
}
const pad = (s: S, n = 0) => new URL(s.mensen.filter((m) => !m.ik)[n]!.link!).pathname;
const stuk = (s: S): Promise<S> => doe("GET", `/api/tekenen/${s.id}`);
const versie = (body: string) => /name="versie" value="(\w+)"/.exec(body)?.[1] ?? "";
const teken = async (url: string, extra: Record<string, string> = {}, kop: Record<string, string> = {}) => bezoek(`${url}/teken`, { naam: "Łukasz Vos", gelezen: "ja", versie: versie((await bezoek(url, undefined, kop)).body), lijnen: LIJN, ...extra }, kop);

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); eigenaar = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" }); await doe("PUT", "/api/gebruik/onderdelen", { id: "tekenen", aan: true }).catch(() => {});
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token; lidId = db.prepare("SELECT id FROM users WHERE name = 'Lid'").pluck().get() as number;
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Proef <Bedrijf>", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  klant = (await doe("POST", "/api/klanten", { naam: "Bakkerij Jansen", adressen: ["info@jansen.test"] })).id; inhoud = await aanvraag();
});
beforeEach(() => { for (const t of ["teken_stukken", "teken_mensen", "teken_log", "teken_teksten", "bewaard", "klant_paginas", "klant_pagina_dingen", "klant_contact", "meldingen", "papieren", "files"]) db.prepare(`DELETE FROM ${t}`).run(); setSetting("file_links", "on"); setSetting("tekenen:1", ""); db.prepare("DELETE FROM settings WHERE key = 'tekenen:1'").run(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("van klaarzetten tot getekende pdf, met een bewijspagina", async () => {
  assert.ok(FEATURES.includes("tekenen-v1")); const s = await klaar({ ik: true }), url = pad(s); assert.equal(s.status, "open");
  for (const q of ["łukasz", "Áfspraak"]) assert.equal((await doe("GET", `/api/zoeken?soort=tekenen&q=${encodeURIComponent(q)}`)).groepen[0].totaal, 1, `de zoekbalk vindt hem op ${q}`);
  const p = await bezoek(url); assert.equal(p.statusCode, 200); for (const w of ["Afspraak", "vraagt je om dit te ondertekenen", "ip-adres", "borg staan"]) assert.ok(p.body.includes(w), w);
  assert.ok(p.body.includes('value="Łukasz &lt;Vos&gt;"'), "de naam staat er veilig in"); assert.equal(p.headers["cache-control"], "private, no-store"); assert.equal(p.headers["referrer-policy"], "no-referrer"); assert.match(String(p.headers["content-security-policy"]), /default-src 'none'/);
  const doc = await bezoek(`${url}/stuk.pdf`); assert.equal(doc.headers["content-type"], "application/pdf"); assert.ok(doc.rawPayload.equals(inhoud)); assert.equal((await bezoek(`${url}/getekend.pdf`)).statusCode, 404);
  assert.equal((await teken(url)).statusCode, 303); assert.match((await bezoek(url)).body, /Er moet nog één ander tekenen/);
  let n = await stuk(s); assert.equal(n.status, "open"); assert.equal(n.ikNog, true); assert.equal(n.mensen[0]!.status, "getekend");
  n = await doe("POST", `/api/tekenen/${s.id}/teken`, { naam: "Rene van Es", lijnen: null, versie: versie(p.body) }); assert.equal(n.status, "klaar", n.fout); assert.match(n.getekendBestand.naam, /\(ondertekend\)\.pdf$/);
  const uit = await bezoek(`${url}/getekend.pdf?download=1`); assert.equal(uit.statusCode, 200); assert.match(String(uit.headers["content-disposition"]), /attachment/);
  const { PDFDocument } = await pdfLib(); assert.equal((await PDFDocument.load(uit.rawPayload)).getPageCount(), (await PDFDocument.load(inhoud)).getPageCount() + 1, "er komt één bladzijde bewijs achter");
  assert.deepEqual(n.log.map((r: { wat: string }) => r.wat), ["klaargezet", "geopend", "getekend", "getekend", "klaar"]); assert.match((await bezoek(url)).body, /Iedereen heeft ondertekend/);
  // Allebei de bestanden liggen vast, tot je het stuk weghaalt.
  for (const b of [n.bestand.id, n.getekendBestand.id]) { assert.match(await fout(423, "DELETE", `/api/bestanden/${b}`), /Ondertekenen/); }
  await doe("DELETE", `/api/tekenen/${s.id}`); assert.equal((await bezoek(url)).statusCode, 404); assert.ok(getFile(n.getekendBestand.id), "de getekende pdf blijft"); await doe("DELETE", `/api/bestanden/${n.getekendBestand.id}`);
});

test("met een code gaat er niets open zonder die code, en de link staat nergens leesbaar", async () => {
  const s = await klaar({ code: true }), url = pad(s), m = s.mensen[0]!; assert.match(m.code!, /^\d{6}$/);
  const dicht = await bezoek(url); assert.match(dicht.body, /Code nodig/); assert.ok(!dicht.body.includes("Afspraak")); assert.equal((await bezoek(`${url}/stuk.pdf`)).statusCode, 303);
  assert.equal((await bezoek(`${url}/teken`, { naam: "X", gelezen: "ja", versie: "x" })).headers.location, url); assert.equal((await stuk(s)).mensen[0]!.status, "wacht");
  assert.equal((await bezoek(url, { wachtwoord: m.code === "000000" ? "111111" : "000000" })).statusCode, 403); const goed = await bezoek(url, { wachtwoord: m.code! }); assert.equal(goed.statusCode, 303);
  const cookie = String(goed.headers["set-cookie"]).split(";")[0]!; assert.equal((await teken(url, {}, { cookie })).statusCode, 303); assert.equal((await stuk(s)).status, "klaar"); assert.equal(db.prepare("SELECT code FROM teken_mensen").pluck().get(), 1);
  const geheim = url.split("/").at(-1)!; for (const t of ["teken_mensen", "teken_stukken", "teken_log", "api_operations"]) assert.ok(!JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()).includes(geheim), t);
});

test("tekenen zonder te tekenen lukt niet: naam, vinkje, versie, robot, te weinig lijn, je eigen voorbeeld", async () => {
  const s = await klaar(), url = pad(s); const mis = async (code: number, extra: Record<string, string>) => { assert.equal((await teken(url, extra)).statusCode, code, JSON.stringify(extra)); assert.equal((await stuk(s)).mensen[0]!.status, "wacht"); };
  await mis(400, { naam: "  " }); await mis(400, { gelezen: "" }); await mis(409, { versie: "f".repeat(64) }); await mis(400, { website: "x" }); await mis(400, { lijnen: "[[1,1,2,2]]" }); await mis(400, { lijnen: "{" });
  const zelf = { cookie: `session=${eigenaar}` }, keer = db.prepare("SELECT opened FROM teken_mensen").pluck(), eerst = keer.get(); assert.match((await bezoek(url, undefined, zelf)).body, /Zo ziet de ander het/); assert.equal(keer.get(), eerst, "je eigen bezoek telt niet"); assert.equal((await teken(url, {}, zelf)).statusCode, 403);
  // Zonder script is je getypte naam de handtekening.
  assert.equal((await teken(url, { lijnen: "" })).statusCode, 303); assert.equal((await stuk(s)).status, "klaar"); assert.equal(db.prepare("SELECT lijnen FROM teken_mensen").pluck().get(), null);
  // Twee keer tikken geeft geen tweede handtekening.
  assert.equal((await bezoek(`${url}/teken`, { naam: "Ander", gelezen: "ja", versie: "x" })).statusCode, 303); assert.equal(db.prepare("SELECT tekende FROM teken_mensen").pluck().get(), "Łukasz Vos");
});

test("niet ondertekenen, intrekken, verlengen en een nieuwe link", async () => {
  const a = await klaar(), url = pad(a); assert.equal((await bezoek(`${url}/nee`, { reden: "Het bedrag klopt niet" })).statusCode, 303); let n = await stuk(a); assert.equal(n.status, "nee"); assert.equal((n.mensen[0] as any).reden, "Het bedrag klopt niet");
  assert.match((await bezoek(url)).body, /dat je dit niet ondertekent/); await doe("DELETE", `/api/bestanden/${n.bestand.id}`); assert.equal((await stuk(a)).bestand, null, "het bestand ligt niet meer vast");
  const b = await klaar(), oud = pad(b); await fout(400, "POST", `/api/tekenen/${b.id}/langer`, { dagen: 91 }); await doe("POST", `/api/tekenen/${b.id}/langer`, { dagen: 60 }); assert.ok(Math.abs((await stuk(b)).tot - Date.now() - 60 * DAG) < 60_000);
  n = await doe("POST", `/api/tekenen/${b.id}/mensen/${b.mensen[0]!.id}/link`, {}); assert.notEqual(pad(n), oud); assert.equal((await bezoek(oud)).statusCode, 404); assert.equal((await bezoek(pad(n))).statusCode, 200);
  await fout(409, "PUT", `/api/tekenen/${b.id}`, { titel: "Anders" }); await doe("POST", `/api/tekenen/${b.id}/intrekken`); const weg = await bezoek(pad(n)); assert.equal(weg.statusCode, 404); assert.equal(weg.body, (await bezoek(`/d/tekenen/${"x".repeat(43)}`)).body, "ingetrokken en onbekend geven hetzelfde antwoord");
  const k: S = await doe("POST", `/api/tekenen/${b.id}/kopie`); assert.equal(k.status, "concept"); assert.deepEqual(k.mensen.map((m) => [m.naam, m.veld]), [["Łukasz <Vos>", PLEK]]);
  db.prepare("UPDATE teken_mensen SET expires = 1 WHERE stuk_id = ?").run((await klaar()).id); setSetting("file_links", "off"); assert.equal((await bezoek("/d/tekenen/controle")).statusCode, 404); await fout(403, "POST", `/api/tekenen/${k.id}/klaar`);
});

test("meer mensen: ieder een eigen link, en de pdf komt pas als iedereen tekende", async () => {
  const f = zetPdf("Samen.pdf"), s: S = await doe("POST", "/api/tekenen", { bestand: f.id }); await fout(400, "POST", `/api/tekenen/${s.id}/klaar`); assert.match(await fout(400, "PUT", `/api/tekenen/${s.id}`, { mensen: [{ naam: "A", veld: { ...PLEK, blad: 9 } }] }), /past niet/);
  await doe("PUT", `/api/tekenen/${s.id}`, { code: false, mensen: [{ naam: "Anna", veld: PLEK }, { naam: "Bram", veld: { ...PLEK, x: 0.5 } }] }); const o: S = await doe("POST", `/api/tekenen/${s.id}/klaar`); assert.notEqual(pad(o, 0), pad(o, 1));
  assert.equal(mijnDeellinks(1).filter((l) => l.soort === "tekenen").length, 2); assert.equal(overzicht().links.filter((l) => l.soort === "tekenen").length, 2);
  await teken(pad(o, 1), { naam: "Bram" }); assert.equal((await stuk(s)).status, "open"); await doe("DELETE", `/api/toegang/tekenen/${o.mensen[0]!.id}`); assert.equal((await bezoek(pad(o, 0))).statusCode, 404, "de eigenaar van de cloud kan een link stoppen");
  const n: S = await doe("POST", `/api/tekenen/${s.id}/mensen/${o.mensen[0]!.id}/link`, {}); await teken(pad(n, 0), { naam: "Anna" }); assert.equal((await stuk(s)).status, "klaar"); assert.equal((await bezoek(`${pad(n, 1)}/getekend.pdf`)).statusCode, 200);
});

test("alleen je eigen pdf's, en niemand anders ziet of verandert jouw stukken", async () => {
  assert.match(await fout(400, "POST", "/api/tekenen", { bestand: zetPdf("brief.txt").id }), /alleen met een pdf/); assert.match(await fout(400, "POST", "/api/tekenen", { bestand: zetPdf("kapot.pdf", Buffer.from("geen pdf")).id }), /beschadigd/);
  await fout(403, "POST", "/api/tekenen", { bestand: zetPdf("van-lid.pdf", inhoud, lidId).id }); const weg = zetPdf("weg.pdf"); trash(getFile(weg.id)!); await fout(404, "POST", "/api/tekenen", { bestand: weg.id });
  const s = await klaar(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" }, lid).catch(() => {}); for (const [m, u, b] of [["GET", ""], ["POST", "/intrekken"], ["DELETE", ""], ["POST", "/kopie"]] as const) { const r = await call(m, `/api/tekenen/${s.id}${u}`, b, lid); assert.ok([403, 404].includes(r.statusCode), `${m} ${u} ${r.statusCode}`); }
  // Wijzigt de pdf nog voordat je hem klaarzet, dan moet je hem eerst weer bekijken.
  const f = zetPdf("Wijzigt.pdf"), c: S = await doe("POST", "/api/tekenen", { bestand: f.id }); await doe("PUT", `/api/tekenen/${c.id}`, { mensen: [{ naam: "Anna" }] }); db.prepare("UPDATE files SET sha256 = ? WHERE id = ?").run("0".repeat(64), f.id); await fout(409, "POST", `/api/tekenen/${c.id}/klaar`); assert.equal((await stuk(c)).veranderd, true);
});

test("controleren of een getekende pdf niet is veranderd", async () => {
  const s = await klaar(), url = pad(s); await teken(url); const uit = (await bezoek(`${url}/getekend.pdf`)).rawPayload;
  const kijk = (b: Buffer) => { const g = "grens123"; return app.inject({ method: "POST", url: "/d/tekenen/controle", headers: { "content-type": `multipart/form-data; boundary=${g}` }, payload: Buffer.concat([Buffer.from(`--${g}\r\nContent-Disposition: form-data; name="bestand"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n`), b, Buffer.from(`\r\n--${g}--\r\n`)]) }); };
  const goed = await kijk(uit); assert.equal(goed.statusCode, 200); assert.match(goed.body, /niet veranderd/); assert.ok(!goed.body.includes("Vos") && !goed.body.includes("Afspraak"), "geen namen"); const anders = Buffer.from(uit); anders[anders.length - 20]! ^= 1; assert.match((await kijk(anders)).body, /kennen we niet/);
});

test("een contract van een voorbeeldtekst: vooraf ingevuld, bij de klant, op de klantpagina en daarna in Papieren", async () => {
  const b = await doe("GET", `/api/tekenen/contract/begin?klant=${klant}&soort=onderhoud`); assert.equal(b.klant.naam, "Bakkerij Jansen"); assert.equal(b.ik.naam, "Proef <Bedrijf>"); const { woorden: _w, eigen: _e, ...c } = b;
  await fout(400, "POST", "/api/tekenen/contract", { ...c, titel: "Onderhoud website" }); const s: S = await doe("POST", "/api/tekenen/contract", { ...c, titel: "Onderhoud website", velden: { ...c.velden, opdracht: "De website bijhouden", bedrag: "€ 50 per maand", eind: "2099-01-01" } });
  assert.equal(s.status, "concept"); assert.equal(s.klant.id, klant); assert.deepEqual(s.mensen.map((m) => [m.ik, !!m.veld]), [[false, true], [true, true]]); assert.equal(getFile(s.bestand.id)!.name.endsWith(".pdf"), true);
  const w: S = await doe("PUT", `/api/tekenen/${s.id}/contract`, { ...c, titel: "Onderhoud site", velden: { ...c.velden, opdracht: "Alleen de site", bedrag: "€ 40", eind: null } }); assert.equal(w.id, s.id); assert.equal(w.bestand.id, s.bestand.id, "hetzelfde bestand"); assert.equal(w.titel, "Onderhoud site");
  await doe("PUT", `/api/klanten/${klant}/pagina`, { vanzelf: ["tekenen"] }); const o: S = await doe("POST", `/api/tekenen/${s.id}/klaar`), kp = new URL((await doe("POST", `/api/klanten/${klant}/pagina/link`, {})).pagina.link).pathname, blad = await bezoek(kp);
  assert.ok(blad.body.includes("Onderhoud site") && blad.body.includes(pad(o)), "op de klantpagina staat de knop naar de link"); assert.match(blad.body, /Nog te ondertekenen/);
  // Met een code vraagt de link daar eerst om: de klantpagina geeft hem niet weg.
  const code = o.mensen.find((m) => !m.ik)!.code!; assert.ok(!blad.body.includes(code)); const cookie = String((await bezoek(pad(o), { wachtwoord: code })).headers["set-cookie"]).split(";")[0]!; await teken(pad(o), {}, { cookie }); assert.match((await bezoek(kp)).body, /Door jou ondertekend/);
  const n: S = await doe("POST", `/api/tekenen/${s.id}/teken`, { naam: "Rene", lijnen: JSON.parse(LIJN), versie: versie((await bezoek(pad(o), undefined, { cookie })).body) || getFile(o.bestand.id)!.sha256 }); assert.equal(n.status, "klaar", n.fout);
  assert.ok(n.inPapieren); assert.deepEqual(db.prepare("SELECT soort, afzender, status FROM papieren").get(), { soort: "contract", afzender: "Bakkerij Jansen", status: "nieuw" }); assert.equal((await doe("GET", `/api/tekenen?klant=${klant}`)).items.length, 1);
  const k: S = await doe("POST", `/api/tekenen/${s.id}/kopie`); assert.notEqual(k.bestand.id, n.bestand.id, "een kopie krijgt een eigen bestand"); assert.equal(k.tekst.velden.opdracht, "Alleen de site");
  // Een eigen tekst bewaren en weer gebruiken.
  const { id } = await doe("POST", "/api/tekenen/teksten", { naam: "Mijn tekst", soort: "onderhoud", taal: "nl", tekst: "# Afspraak\n{klant} betaalt {bedrag}." }); const e = await doe("GET", `/api/tekenen/contract/begin?soort=${id}`); assert.match(e.tekst, /betaalt/); assert.equal(e.eigen.length, 1); await doe("DELETE", `/api/tekenen/teksten/${id}`); await fout(404, "GET", `/api/tekenen/contract/begin?soort=${id}`);
});

test("lukt de pdf niet meteen, dan komt hij later vanzelf en blijven de handtekeningen staan", async () => {
  const s = await klaar(), url = pad(s), lokaal = path.join(tmp, getFile(s.bestand.id)!.path!); fs.renameSync(lokaal, `${lokaal}.weg`); const oud = console.error; console.error = () => {}; await teken(url); console.error = oud;
  let n = await stuk(s); assert.equal(n.status, "maken"); assert.ok(n.fout); assert.match((await bezoek(url)).body, /wordt nu gemaakt/); fs.renameSync(`${lokaal}.weg`, lokaal);
  await tekenRonde(); assert.equal((await stuk(s)).status, "maken", "niet elke minuut opnieuw"); await tekenRonde(Date.now() + 11 * 60_000); n = await stuk(s); assert.equal(n.status, "klaar"); assert.equal(n.fout, "");
});

test("handtekeningen staan nooit alleen op een bladzijde van een contract", async () => {
  const { contractPdf } = await import("../src/tekenen/contract.js"), { PDFDocument } = await pdfLib();
  // Bij elke lengte van de tekst: de handtekeningen passen op het blad, en als het blad vol is gaat het laatste stukje tekst mee.
  for (let n = 1; n < 75; n++) {
    const tekst = `# Afspraak\n\n${"Een regel tekst.\n".repeat(n)}\n## Tot slot\nDe laatste afspraak.`, { pdf, velden } = contractPdf({ titel: "Afspraak", maker: "Proef", taal: "nl", tekst, namen: ["Jan", "Piet"] }), bladen = (await PDFDocument.load(pdf)).getPageCount();
    assert.ok(velden.every((v) => v.blad === bladen - 1 && v.y + v.h < 0.93), `${n} regels`); assert.equal(velden[0]!.y, velden[1]!.y);
    if (bladen > 1 && n < 45) assert.ok(velden[0]!.y > 0.16, `${n} regels: er staat tekst boven`);
  }
  assert.equal(contractPdf({ titel: "A", maker: "P", taal: "nl", tekst: "Alleen dit.", namen: ["Jan"] }).velden[0]!.blad, 0);
});
