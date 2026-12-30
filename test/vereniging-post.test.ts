/** Mail aan leden: wie het krijgt, invullen, en dat er niets weggaat zolang mail naar buiten uit staat. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMTPServer } from "smtp-server";
import { simpleParser, type ParsedMail } from "mailparser";
import { freePort } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ledenpost-")), poort = await freePort();
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "club.test", MAIL_FROM: "rene@club.test", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: `smtp://127.0.0.1:${poort}` });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { dagHier } = await import("../src/dag.js");
const { setMailOut } = await import("../src/mail/slot.js");
const { plusDagen } = await import("../src/vereniging/basis.js");
const { nogInvullen, onbekend, verstuurRonde } = await import("../src/vereniging/post.js");
const { ruimLedenpost, ruimOudLeden } = await import("../src/vereniging/ruim.js");
const { zetBeleid } = await import("../src/beleid/index.js");

const nu = dagHier(), jaar = Number(nu.slice(0, 4)), P = "/post", binnen: ParsedMail[] = [];
const server = new SMTPServer({ disabledCommands: ["AUTH", "STARTTLS"], onRcptTo: (a, _s, cb) => cb(a.address.startsWith("weg@") ? Object.assign(new Error("Bestaat niet"), { responseCode: 550 }) : null), onData: (stroom, _s, cb) => { void simpleParser(stroom).then((m) => { binnen.push(m); cb(); }); } });
let app: Awaited<ReturnType<typeof buildApp>>, baas = "", kas = "", tim = "", v = 0; const lid: Record<string, number> = {};
const call = (method: string, url: string, payload?: unknown, token = tim) => app.inject({ method: method as "GET", url: url.startsWith("/d/") ? url : `/api/vereniging${url}`, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} });
const doe = async (method: string, url: string, body?: unknown, code = 200, token = tim) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return /^[[{]/.test(r.body) ? r.json() : r.body; };
const AAN = { wie: "leden", soorten: [], team: "" }, maak = async (w: object) => (await doe("POST", P, { v, onderwerp: "Nieuws", tekst: "Beste {voornaam},\n\nEr is nieuws: https://club.test/nieuws.", aan: AAN, soort: "nieuws", ...w })).id as number;
const klaar = async (id: number) => { for (let i = 0; i < 100; i++) { await verstuurRonde(); const b = await doe("GET", `${P}/${id}`); if (b.stand !== "bezig") return b; await new Promise((r) => setTimeout(r, 30)); } throw new Error("blijft bezig"); };

before(async () => {
  await new Promise<void>((r) => server.listen(poort, "127.0.0.1", r)); app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken(); setMailOut(false);
  const vraag = async (method: string, url: string, payload: object) => { const r = await app.inject({ method: method as "POST", url, payload, headers: { authorization: `Bearer ${baas}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  await vraag("PUT", "/api/gebruik", { soort: "vereniging" });
  const [timId, kasId] = await Promise.all(["Tim", "Kas"].map(async (name) => (await vraag("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number));
  tim = (await vraag("POST", "/api/login", { user: "tim", password: "Tim-wachtwoord-1" })).token; kas = (await vraag("POST", "/api/login", { user: "kas", password: "Kas-wachtwoord-1" })).token;
  v = (await vraag("POST", "/api/vereniging", { naam: "Tennisclub De Bal", bestuur: [{ wie: timId, functie: 1 }, { wie: timId, functie: 2 }, { wie: kasId, functie: 5 }] })).id;
  const { deze } = await doe("GET", ""); for (const s of deze.soorten.slice(0, 2)) await doe("PUT", `/soorten/${s.id}`, { v, naam: s.naam, bedrag: 5000, vanaf: s.vanaf, tot: s.tot });
  const er = { v, sinds: `${jaar - 5}-01-01`, geboren: `${jaar - 40}-01-01`, nieuws: true }, gezin = { ouder: "Piet de Vries", oudermail: "piet@thuis.test" };
  for (const [wie, w] of Object.entries({ mia: { voor: "Mia", achter: "Vries", geboren: `${jaar - 9}-01-01`, teams: ["Welpen"], ...gezin }, tom: { voor: "Tom", achter: "Vries", geboren: `${jaar - 11}-01-01`, ...gezin }, ank: { voor: "Ank", achter: "Visser", mail: "Ank@Thuis.test" }, joost: { voor: "Joost", achter: "Dekker", straat: "Dorpsstraat 1", postcode: "1234 AB", plaats: "Hoorn" }, stil: { voor: "Stil", achter: "Zonder", mail: "stil@thuis.test", nieuws: false }, weg: { voor: "Weg", achter: "Adres", mail: "weg@thuis.test" } }))
    lid[wie] = (await doe("POST", "/leden", { ...er, ...w })).id;
});
after(async () => { await app.close(); db.close(); await new Promise<void>((r) => server.close(() => r())); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wie het krijgt: één bericht per adres, en nieuws alleen voor wie dat wil", async () => {
  const id = await maak({}), k = await doe("GET", `${P}/${id}/voorbeeld`); assert.deepEqual([k.adressen, k.leden, k.geenNieuws, k.zonder.eerste.map((x: any) => x.naam)], [3, 4, 1, ["Joost Dekker"]]);
  const wie = async (w: object) => { await doe("PATCH", `${P}/${id}`, w); const r = await doe("GET", `${P}/${id}/voorbeeld`); return [r.adressen, r.leden, r.geenNieuws]; };
  assert.deepEqual(await wie({ soort: "nodig" }), [4, 5, 0]); assert.deepEqual(await wie({ aan: { ...AAN, team: "Welpen" } }), [1, 1, 0]); assert.deepEqual(await wie({ aan: { ...AAN, wie: "nieuw" } }), [0, 0, 0]); assert.deepEqual(await wie({ aan: { ...AAN, wie: "laat" } }), [0, 0, 0]);
  await doe("PATCH", `${P}/${id}`, { aan: AAN, tekst: "Beste {voornaam}, lidnummer {lidnummer}, {naam}" }); const gezin = [0, 1, 2, 3].map((nr) => doe("GET", `${P}/${id}/voorbeeld?nr=${nr}`)); const teksten = (await Promise.all(gezin)).map((x) => x.eerste.tekst.split("\n")[0]);
  // De kinderen delen het adres van hun ouder: die krijgt één bericht, op zijn eigen naam.
  assert.ok(teksten.includes("Beste Piet, lidnummer 1 en 2, Mia Vries en Tom Vries"), teksten.join(" | ")); await doe("DELETE", `${P}/${id}`); await doe("GET", `${P}/${id}`, undefined, 404);
  assert.deepEqual(onbekend("Beste {voornaam}, {foo} en {betalen}"), ["{foo}"]); assert.deepEqual(nogInvullen("Op [datum] om [tijd], zie [1]."), ["[datum]", "[tijd]"]);
});

test("mail naar buiten staat uit: er gaat niets weg, en het bericht blijft klaarstaan", async () => {
  const id = await maak({}); assert.equal((await doe("GET", `${P}?v=${v}`)).open, false); assert.match((await doe("POST", `${P}/${id}/versturen`, undefined, 409)).error, /Mail naar buiten staat uit/);
  assert.equal((await doe("GET", `${P}/${id}`)).stand, "concept"); await verstuurRonde(); assert.equal(db.prepare("SELECT COUNT(*) FROM vereniging_post_aan").pluck().get(), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0);
  // Een proef naar jezelf blijft binnen je cloud, dus dat kan wel.
  assert.equal((await doe("POST", `${P}/${id}/proef`)).naar, "tim@club.test"); for (let i = 0; i < 100 && !db.prepare("SELECT 1 FROM messages WHERE subject = 'Proef: Nieuws'").get(); i++) await new Promise((r) => setTimeout(r, 30)); assert.ok(db.prepare("SELECT 1 FROM messages WHERE subject = 'Proef: Nieuws'").get()); assert.equal(binnen.length, 0);
  // Ook als mail daarna open gaat, gebeurt er niets vanzelf.
  setMailOut(true); await verstuurRonde(); assert.equal(db.prepare("SELECT COUNT(*) FROM vereniging_post_aan").pluck().get(), 0); setMailOut(false);
  // Wel kan iemand zelf verstuuren: de adressen kopiëren, of brieven printen voor wie geen adres heeft.
  assert.deepEqual((await doe("GET", `${P}/${id}/adressen`)).adressen.sort(), ["ank@thuis.test", "piet@thuis.test", "weg@thuis.test"]); const pdf = await call("GET", `${P}/${id}/brieven.pdf?wie=zonder`); assert.equal(pdf.statusCode, 200); assert.equal(pdf.rawPayload.subarray(0, 5).toString(), "%PDF-");
  await doe("POST", `${P}/${id}/zelf`); assert.equal((await doe("GET", `${P}/${id}`)).stand, "zelf"); await doe("PATCH", `${P}/${id}`, { tekst: "anders" }, 409);
});

test("versturen als mail open is: ieder een eigen bericht, en dicht is meteen stop", async () => {
  setMailOut(true); const half = await maak({ tekst: "Beste {voornaam}, [vul in]" }); assert.match((await doe("POST", `${P}/${half}/versturen`, undefined, 400)).error, /\[vul in\]/);
  const id = await maak({}); assert.equal((await doe("POST", `${P}/${id}/versturen`)).aantal, 3); await doe("POST", `${P}/${id}/versturen`, undefined, 409); const b = await klaar(id); assert.equal(b.stand, "weg"); for (let i = 0; i < 100 && binnen.length < 2; i++) await new Promise((r) => setTimeout(r, 30));
  assert.equal(binnen.length, 2); const ank = binnen.find((m) => (m.to as any).text.includes("ank@"))!; assert.match(ank.text!, /^Beste Ank,/); assert.match(ank.text!, /omdat je lid bent van Tennisclub De Bal/); assert.ok(!ank.text!.includes("piet@")); assert.equal((ank.to as any).value.length, 1); assert.match(ank.html as string, /href="https:\/\/club\.test\/nieuws"/);
  const na = await doe("GET", `${P}/${id}`); assert.deepEqual([na.tel.adressen, na.tel.weg, na.tel.wacht, na.tel.mislukt], [3, 2, 0, 1]); assert.equal(na.mislukt[0].adres, "weg@thuis.test");
  // Afmelden: openen doet niets, de knop wel, en daarna krijgt iemand geen nieuws meer.
  const link = /\/d\/afmelden\/[\w-]+/.exec(ank.text!)![0]; assert.ok(String(ank.headerLines.find((h) => h.key === "list-unsubscribe")?.line).includes(link)); assert.equal((await call("GET", link, undefined, "")).statusCode, 200); const nieuws = () => db.prepare("SELECT nieuws FROM vereniging_leden WHERE id = ?").pluck().get(lid.ank); assert.equal(nieuws(), 1);
  const af = await app.inject({ method: "POST", url: link, payload: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } }); assert.equal(af.statusCode, 303, af.body); assert.equal(nieuws(), 0); assert.equal((await call("GET", `/d/afmelden/${"x".repeat(22)}`, undefined, "")).statusCode, 404);
});

test("gaat mail dicht of zit de schrijver niet meer in het bestuur, dan stopt het", async () => {
  const id = await maak({ soort: "nodig" }), rij = () => db.prepare("SELECT stand, reden FROM vereniging_post WHERE id = ?").get(id) as { stand: string; reden: string }; const zet = () => { db.prepare("UPDATE vereniging_post SET stand = 'bezig' WHERE id = ?").run(id); };
  zet(); setMailOut(false); await verstuurRonde(); assert.deepEqual(rij(), { stand: "gestopt", reden: "dicht" }); await doe("POST", `${P}/${id}/verder`, undefined, 409); setMailOut(true); await verstuurRonde(); assert.equal(rij().stand, "gestopt");
  zet(); db.prepare("UPDATE vereniging_post SET door = 1 WHERE id = ?").run(id); await verstuurRonde(); assert.deepEqual(rij(), { stand: "gestopt", reden: "functie" }); setMailOut(false);
});

test("wie wat mag, en een herinnering voor de contributie", async () => {
  const id = await maak({}); await doe("GET", `${P}/${id}`, undefined, 403, kas); await doe("GET", `${P}?v=${v}`, undefined, 403, baas); await doe("POST", P, { v }, 403, kas);
  await doe("POST", "/contributie/rondes", { v, naam: "Contributie", van: `${jaar}-01-01`, keuze: { soort: "bedrag", bedrag: 5000, soorten: [], team: "", verval: plusDagen(nu, 1), termijnen: 1, rato: false, gezin: 0 } }); db.prepare("UPDATE vereniging_posten SET verval = ?").run(plusDagen(nu, -10));
  await doe("PATCH", "", { v, gegevens: { iban: "NL91ABNA0417164300" } }); const { begin } = await doe("GET", `${P}?v=${v}`), b = begin.find((x: any) => x.wie === "laat"), h = await maak({ onderwerp: b.onderwerp, tekst: b.tekst, soort: b.soort, aan: { ...AAN, wie: "laat" } }), k = await doe("GET", `${P}/${h}/voorbeeld`);
  assert.deepEqual([k.leden, k.adressen], [5, 4]); assert.match(k.eerste.tekst, /NL91 ABNA 0417 1643 00/); assert.match(k.eerste.tekst, /C1-\d+-1/); await doe("POST", `${P}/${h}/zelf`); assert.equal(db.prepare("SELECT MIN(herinnerd) FROM vereniging_posten").pluck().get(), 1);
});

test("oude berichten gaan weg, en van een gewist oud-lid blijft geen adres over", async () => {
  db.prepare("UPDATE vereniging_leden SET tot = ? WHERE id = ?").run(plusDagen(nu, -800), lid.ank); ruimOudLeden(); assert.equal(db.prepare("SELECT COUNT(*) FROM vereniging_post_aan WHERE adres LIKE 'ank@%'").pluck().get(), 0);
  const tel = () => db.prepare("SELECT COUNT(*) FROM vereniging_post WHERE stand <> 'concept'").pluck().get() as number, had = tel(); assert.ok(had >= 3); ruimLedenpost(Date.now() + 700 * 864e5); assert.equal(tel(), had);
  zetBeleid("cloud", { "ledenpost-bewaren": { stand: "verplicht", waarde: 0 } }); ruimLedenpost(Date.now() + 9000 * 864e5); assert.equal(tel(), had); zetBeleid("cloud", { "ledenpost-bewaren": null }); ruimLedenpost(Date.now() + 740 * 864e5); assert.equal(tel(), 0); assert.ok((db.prepare("SELECT COUNT(*) FROM vereniging_post").pluck().get() as number) > 0);
});
