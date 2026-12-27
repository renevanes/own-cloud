/** De klantpagina: alleen wat je klaarzet, achter een link die je kunt intrekken, met een einddatum en een wachtwoord. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "klantpagina-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { addFile, createFolder, trash, uploadDir } = await import("../src/bestanden/store.js");
const { getFile } = await import("../src/bestanden/basis.js");
const { isShared } = await import("../src/bestanden/delen.js");
const { mijnDeellinks } = await import("../src/deellinks.js");
const { klantpaginaRonde } = await import("../src/klantpagina/index.js");
const { overzicht } = await import("../src/rollen/toegang.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", lidId = 0, klant = "", ander = "";
const DAG = 864e5, NU = new Date().toISOString().slice(0, 10);
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
/** Als je klant: zonder account. */
const bezoek = (url: string, form?: Record<string, string>, kop: Record<string, string> = {}) => app.inject({ method: form ? "POST" : "GET", url, headers: { ...kop, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, ...(form ? { payload: new URLSearchParams(form).toString() } : {}) });
const regel = { tekst: "Ontwerp", aantal: 100000, eenheid: "uur", prijs: 9000, btw: "hoog" };
const offerte = async (k = klant) => { const o = await doe("POST", "/api/offertes", { klant: k }); await doe("PATCH", `/api/offertes/${o.id}`, { regels: [regel] }); return doe("POST", `/api/offertes/${o.id}/klaar`, { vandaag: NU }); };
const factuur = async (k = klant) => { const f = await doe("POST", "/api/facturen", { klant: k }); await doe("PATCH", `/api/facturen/${f.id}`, { regels: [regel] }); return doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: NU }); };
const pagina = (k = klant) => `/api/klanten/${k}/pagina`;
const zet = (erop: { soort: string; id: string }[], eraf: { soort: string; id: string }[] = [], k = klant) => doe("PUT", `${pagina(k)}/dingen`, { erop, eraf });
const maak = async (o: object = {}, k = klant) => new URL((await doe("POST", `${pagina(k)}/link`, o)).pagina.link).pathname;
const bestand = (naam: string, inhoud: string, parent: number | null = null, owner = 1) => { const p = path.join(uploadDir(), crypto.randomUUID()); fs.writeFileSync(p, inhoud); return addFile(p, { owner, parent, name: naam, size: inhoud.length, sha256: crypto.createHash("sha256").update(inhoud).digest("hex") }).file; };
const afspraak = (titel: string, over: number, extra: Record<string, unknown> = {}) => { const e = { uid: crypto.randomUUID(), titel, start: Date.now() + over, rrule: null, omschrijving: "Niet voor de klant", ...extra }; db.prepare("INSERT INTO events (uid,calendar_id,title,description,location,start,end,all_day,tz,rrule,reminder_min,updated,user_id) VALUES (?,(SELECT id FROM calendars WHERE user_id = 1 LIMIT 1),?,?,'Kantoor',?,?,0,'Europe/Amsterdam',?,30,1,1)").run(e.uid, e.titel, e.omschrijving, e.start, e.start + 3600e3, e.rrule); return e.uid; };

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); eigenaar = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token; lidId = db.prepare("SELECT id FROM users WHERE name = 'Lid'").pluck().get() as number;
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Proef <Bedrijf>", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  klant = (await doe("POST", "/api/klanten", { naam: "Bakkerij <Jansen>", adressen: ["info@jansen.test"], notitie: "Betaalt altijd laat", plaats: "Dorpsstraat 2, 3511 AB Utrecht" })).id; ander = (await doe("POST", "/api/klanten", { naam: "Slager Bos", plaats: "Markt 1, 3511 AB Utrecht" })).id;
});
beforeEach(() => { for (const t of ["klant_paginas", "klant_pagina_dingen", "klant_vragen", "klant_contact", "offertes", "facturen", "factuur_betalingen", "betaallinks", "urenbriefjes", "uren", "meldingen", "events", "boekingspaginas", "vragenlijsten", "files", "api_operations"]) db.prepare(`DELETE FROM ${t}`).run(); setSetting("file_links", "on"); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("je klant ziet alleen wat je klaarzet, nooit het dossier of iets van een ander", async () => {
  const o = await offerte(), o2 = await offerte(), f = await factuur(), vreemd = await offerte(ander);
  await doe("POST", `/api/klanten/${klant}/contact`, { soort: "bellen", tekst: "Vond de prijs te hoog" });
  assert.equal((await doe("GET", pagina())).pagina, null, "er is niets voordat je er iets mee doet");
  await zet([{ soort: "offerte", id: o.id }, { soort: "factuur", id: f.id }]); assert.equal((await doe("GET", pagina())).pagina.link, null, "klaarzetten maakt geen link");
  const url = await maak(), p = await bezoek(url); assert.equal(p.statusCode, 200);
  for (const s of ["Proef &lt;Bedrijf&gt;", "Bakkerij &lt;Jansen&gt;", o.nummer, f.nummer, "Wacht op jou"]) assert.ok(p.body.includes(s), s);
  for (const s of [o2.nummer === o.nummer ? "x-x" : o2.nummer, "Betaalt altijd laat", "te hoog", "<script", "Slager"]) assert.ok(!p.body.includes(s), s);
  assert.equal(p.headers["cache-control"], "private, no-store"); assert.equal(p.headers["referrer-policy"], "no-referrer"); assert.match(String(p.headers["content-security-policy"]), /default-src 'none'/);
  assert.equal((await bezoek(`${url}/offerte/${o.id}`)).statusCode, 200); assert.equal((await bezoek(`${url}/offerte/${o.id}/offerte.pdf`)).headers["content-type"], "application/pdf"); assert.equal((await bezoek(`${url}/factuur/${f.id}/factuur.pdf`)).rawPayload.subarray(0, 5).toString(), "%PDF-");
  assert.equal((await bezoek(`${url}/offerte/${o2.id}`)).statusCode, 404, "niet klaargezet"); assert.equal((await bezoek(`${url}/offerte/${vreemd.id}`)).statusCode, 404); assert.equal((await bezoek(`${url}/factuur/${o.id}/factuur.pdf`)).statusCode, 404);
  // Wat van een andere klant of van een ander is, krijg je er zelf ook niet op.
  await fout(404, "PUT", `${pagina()}/dingen`, { erop: [{ soort: "offerte", id: vreemd.id }] }); await fout(404, "GET", pagina(), undefined, lid); await fout(404, "POST", `${pagina()}/link`, {}, lid);
  // Eraf halen: de offerte zelf blijft.
  assert.equal((await zet([], [{ soort: "offerte", id: o.id }])).erop.length, 1); assert.equal((await bezoek(`${url}/offerte/${o.id}`)).statusCode, 404); assert.equal((await doe("GET", `/api/offertes/${o.id}`)).status, "open");
});

test("de link: intrekken, einddatum, verlengen, een ander adres, en links die uit staan", async () => {
  await zet([{ soort: "factuur", id: (await factuur()).id }]); await fout(400, "POST", `${pagina()}/link`, { dagen: 91 }); const url = await maak({ dagen: 7 });
  assert.equal(await maak({ dagen: 30 }), url, "langer laten werken geeft dezelfde link"); const p = (await doe("GET", pagina())).pagina; assert.ok(Math.abs(p.tot - Date.now() - 30 * DAG) < 60_000);
  assert.deepEqual(db.prepare("SELECT token_hash = ? AS hash, instr(link, ?) AS los FROM klant_paginas").get(crypto.createHash("sha256").update(url.split("/").at(-1)!).digest("hex"), url.split("/").at(-1)!), { hash: 1, los: 0 }, "de link staat nergens leesbaar in de database");
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM api_operations").all()).includes(url.split("/").at(-1)!), false);
  assert.deepEqual(mijnDeellinks(1).map((l) => [l.soort, l.naam, l.weg]), [["klant", "Bakkerij <Jansen>", `/api/klanten/${klant}/pagina/link`]]); assert.equal(overzicht().links.filter((l) => l.soort === "klantpagina").length, 1);
  setSetting("file_links", "off"); assert.equal((await bezoek(url)).statusCode, 404); assert.equal((await doe("GET", pagina())).linksAan, false); await fout(403, "POST", `${pagina()}/link`, {}); setSetting("file_links", "on"); assert.equal((await bezoek(url)).statusCode, 200);
  db.prepare("UPDATE klant_paginas SET expires = ?").run(Date.now() - 1); const dood = await bezoek(url); assert.equal(dood.statusCode, 404); assert.equal((await doe("GET", pagina())).pagina.werkt, false); assert.equal(await maak(), url, "een verlopen link kun je weer laten werken");
  const nieuw = await maak({ nieuw: true }); assert.notEqual(nieuw, url); assert.equal((await bezoek(url)).statusCode, 404); assert.equal((await bezoek(nieuw)).statusCode, 200);
  await doe("DELETE", `${pagina()}/link`); const weg = await bezoek(nieuw); assert.equal(weg.statusCode, 404); assert.equal(weg.body, dood.body, "ingetrokken en verlopen geven hetzelfde antwoord"); assert.equal((await bezoek(`/d/klant/${"x".repeat(43)}`)).body, dood.body);
  const na = await doe("GET", pagina()); assert.equal(na.pagina.link, null); assert.equal(na.erop.length, 1, "wat klaarstond, blijft klaarstaan"); assert.notEqual(await maak(), nieuw);
  await doe("DELETE", `/api/toegang/klantpagina/${db.prepare("SELECT id FROM klant_paginas").pluck().get()}`); assert.equal((await doe("GET", pagina())).pagina.werkt, false, "de eigenaar van de cloud kan hem ook stoppen");
});

test("met een wachtwoord gaat er niets open zonder dat wachtwoord", async () => {
  const f = await factuur(), b = bestand("tekening.txt", "geheim"); await zet([{ soort: "factuur", id: f.id }, { soort: "bestand", id: String(b.id) }]); await fout(400, "POST", `${pagina()}/link`, { wachtwoord: "kort" });
  const url = await maak({ wachtwoord: "appeltaart" }), dicht = await bezoek(url); assert.match(dicht.body, /Wachtwoord nodig/); assert.ok(!dicht.body.includes("Jansen"));
  for (const u of [`${url}/factuur/${f.id}/factuur.pdf`, `${url}/lijst/factuur`, `${url}/vraag`, `${url}/bestand/${b.id}`, `${url}/bestand/${b.id}/${b.id}/inhoud/tekening.txt`]) { const r = await bezoek(u); assert.equal(r.statusCode, 303, u); assert.equal(r.headers.location, url); }
  assert.equal((await bezoek(`${url}/vraag`, { naam: "Jan", tekst: "Hoi" })).headers.location, url); assert.equal(db.prepare("SELECT COUNT(*) FROM klant_vragen").pluck().get(), 0);
  assert.equal((await bezoek(url, { wachtwoord: "fout-fout" })).statusCode, 403); const goed = await bezoek(url, { wachtwoord: "appeltaart" }); assert.equal(goed.statusCode, 303); const cookie = String(goed.headers["set-cookie"]).split(";")[0];
  assert.ok((await bezoek(url, undefined, { cookie })).body.includes("Jansen")); assert.equal((await bezoek(`${url}/bestand/${b.id}/${b.id}/inhoud/tekening.txt`, undefined, { cookie })).body, "geheim");
  await maak({ dagen: 30 }); assert.match((await bezoek(url)).body, /Wachtwoord nodig/, "verlengen laat het wachtwoord staan"); await maak({ wachtwoord: "peren-vlaai" }); assert.match((await bezoek(url, undefined, { cookie })).body, /Wachtwoord nodig/, "een ander wachtwoord geldt meteen"); await maak({ wachtwoord: "" }); assert.equal((await bezoek(url)).statusCode, 200); assert.ok((await bezoek(url)).body.includes("Jansen"));
});

test("akkoord op een offerte en op uren, ook als de losse link is ingetrokken, en nooit op iets wat net veranderde", async () => {
  const o = await offerte(); await doe("DELETE", `/api/offertes/${o.id}/link`); await doe("POST", "/api/uren", { klant, dag: NU, minuten: 90, tekst: "Overleg" }); const u = await doe("POST", `/api/klanten/${klant}/briefjes`, { van: NU, tot: NU });
  await zet([{ soort: "offerte", id: o.id }, { soort: "uren", id: u.id }]); const url = await maak(), blad = await bezoek(`${url}/offerte/${o.id}`), versie = /name="versie" value="(\w+)"/.exec(blad.body)![1];
  await doe("POST", `/api/offertes/${o.id}/open`); assert.equal((await bezoek(`${url}/offerte/${o.id}`)).statusCode, 404, "een concept is niet te zien"); await doe("PATCH", `/api/offertes/${o.id}`, { regels: [{ ...regel, prijs: 99900 }] }); await doe("POST", `/api/offertes/${o.id}/klaar`, { vandaag: NU });
  assert.equal((await bezoek(`${url}/offerte/${o.id}`, { antwoord: "ja", naam: "Jan", versie })).statusCode, 409); assert.equal((await doe("GET", `/api/offertes/${o.id}`)).status, "open");
  const nu = /name="versie" value="(\w+)"/.exec((await bezoek(`${url}/offerte/${o.id}`)).body)![1]; assert.notEqual(nu, versie); const ja = await bezoek(`${url}/offerte/${o.id}`, { antwoord: "ja", naam: "Jan", versie: nu }); assert.equal(ja.statusCode, 303); assert.equal(ja.headers.location, `${url}/offerte/${o.id}`);
  assert.deepEqual([(await doe("GET", `/api/offertes/${o.id}`)).status, (await doe("GET", `/api/offertes/${o.id}`)).door], ["akkoord", "Jan"]); assert.match((await bezoek(`${url}/offerte/${o.id}`)).body, /Je bent akkoord gegaan met deze offerte/);
  assert.equal((await bezoek(`${url}/uren/${u.id}/uren.pdf`)).headers["content-type"], "application/pdf"); assert.equal((await bezoek(`${url}/uren/${u.id}`, { antwoord: "nee", naam: "Jan", bericht: "Was een uur" })).statusCode, 303); assert.equal((await doe("GET", `/api/klanten/${klant}/briefjes`)).items[0].status, "nee");
  assert.deepEqual((db.prepare("SELECT soort FROM meldingen ORDER BY soort").pluck().all() as string[]).filter((s) => s !== "delen.link"), ["werk.briefje", "werk.offerte"]);
});

test("facturen: wat nog open staat met een betaalknop, en wat betaald is", async () => {
  const f = await factuur(), g = await factuur(); await zet([{ soort: "factuur", id: f.id }, { soort: "factuur", id: g.id }]); const url = await maak(); assert.ok(!(await bezoek(url)).body.includes(">Betalen<"));
  db.prepare("INSERT INTO betaallinks (id,user_id,factuur_id,koppeling,adres,bedrag,gemaakt) VALUES ('b1',1,?,'k','https://betalen.test/abc',?,1)").run(f.id, f.open);
  const p = (await bezoek(url)).body; assert.ok(p.includes('href="https://betalen.test/abc"')); assert.ok(p.includes("Betalen tot en met"));
  await doe("POST", `/api/facturen/${g.id}/betaald`, { dag: NU }); const na = (await bezoek(`${url}/lijst/factuur`)).body; assert.ok(na.includes("Betaald")); assert.equal((await doe("GET", pagina())).erop.find((d: { id: string }) => d.id === g.id).status, "betaald");
});

test("bestanden: een los bestand en een map met wat erin zit, en niets daarbuiten", async () => {
  const map = createFolder(1, null, "Voor Jansen"), sub = createFolder(1, map.id, "Foto's"), in1 = bestand("plan.txt", "het plan", map.id), in2 = bestand("dak.txt", "het dak", sub.id), los = bestand("los.txt", "los bestand"), prive = bestand("prive.txt", "van mij"), vanLid = bestand("lid.txt", "van lid", null, lidId);
  assert.match(await fout(404, "PUT", `${pagina()}/dingen`, { erop: [{ soort: "bestand", id: String(vanLid.id) }] }), /eigen bestanden/); await zet([{ soort: "bestand", id: String(map.id) }, { soort: "bestand", id: String(los.id) }]); assert.equal(isShared(map.id), false, "zonder link deel je nog niets"); const url = await maak(), M = `${url}/bestand/${map.id}`;
  assert.equal(isShared(map.id), true); assert.deepEqual((await doe("GET", `/api/bestanden/${map.id}/delen`)).klanten, [{ id: klant, naam: "Bakkerij <Jansen>" }]);
  const p = await bezoek(M); assert.ok(p.body.includes("plan.txt") && p.body.includes("Foto&#39;s")); assert.ok((await bezoek(`${M}/${sub.id}`)).body.includes("dak.txt")); assert.equal((await bezoek(`${M}/${in2.id}/inhoud/dak.txt`)).body, "het dak"); assert.equal((await bezoek(`${M}/${in1.id}/inhoud/plan.txt?download=1`)).body, "het plan");
  assert.equal((await bezoek(`${M}/zip`)).statusCode, 200); assert.equal((await bezoek(`${M}/${sub.id}/zip`)).statusCode, 200);
  for (const u of [`${url}/bestand/${prive.id}`, `${M}/${prive.id}`, `${M}/${prive.id}/inhoud/prive.txt`, `${M}/${los.id}/inhoud/los.txt`, `${url}/bestand/${in1.id}`, `${url}/bestand/${vanLid.id}/${vanLid.id}/inhoud/lid.txt`]) assert.equal((await bezoek(u)).statusCode, 404, u);
  trash(getFile(map.id)!); assert.equal((await bezoek(M)).statusCode, 404, "in de prullenbak is ook van de pagina"); assert.ok(!(await bezoek(url)).body.includes("Voor Jansen"));
});

test("afspraken: titel, tijd en plek, nooit wat je er zelf bij schreef; en zelf een afspraak maken", async () => {
  const uid = afspraak("Oplevering Bakkerij Jansen", 3 * DAG), reeks = afspraak("Wekelijks met Jansen", 2 * DAG, { rrule: "FREQ=WEEKLY" }), geweest = afspraak("Kennismaking Jansen", -3 * DAG); afspraak("Tandarts", DAG);
  db.prepare("UPDATE klanten SET naam = 'Jansen' WHERE id = ?").run(klant);
  try {
    const kan = (await doe("GET", `${pagina()}/keuze`)).items.filter((d: { soort: string }) => d.soort === "afspraak").map((d: { id: string }) => d.id); assert.deepEqual(kan.sort(), [uid, reeks].sort(), "een reeks staat er één keer, en alleen wat bij deze klant hoort");
    await zet([uid, reeks, geweest].map((id) => ({ soort: "afspraak", id }))); await doe("POST", "/api/boeken", { titel: "Kennismaken" }); const b = (await doe("GET", "/api/boeken")).paginas[0]; await doe("PUT", pagina(), { boeken: b.id, tekst: "Fijn <dat> je er bent" }); await fout(400, "PUT", pagina(), { boeken: "bestaat-niet" });
    const url = await maak(), p = (await bezoek(url)).body; assert.ok(p.includes("Oplevering Bakkerij Jansen") && p.includes("Kantoor") && p.includes("Fijn &lt;dat&gt; je er bent")); assert.ok(!p.includes("Niet voor de klant") && !p.includes("Kennismaking") && !p.includes("Tandarts")); assert.ok(p.includes(new URL(b.url).pathname));
    const ics = await bezoek(/href="([^"]+afspraak\.ics)"/.exec(p)![1]); assert.equal(ics.statusCode, 200); assert.match(ics.body, /BEGIN:VEVENT/); assert.ok(!ics.body.includes("Niet voor de klant") && !ics.body.includes("VALARM"));
    await doe("PATCH", `/api/boeken/${b.id}`, { aan: false }); assert.ok(!(await bezoek(url)).body.includes("Afspraak maken"));
  } finally { db.prepare("UPDATE klanten SET naam = 'Bakkerij <Jansen>' WHERE id = ?").run(klant); }
});

test("vragen: je klant vraagt, jij antwoordt op de pagina, en er gaat geen mail uit", async () => {
  const uit = () => db.prepare("SELECT COUNT(*) FROM messages").pluck().get(), voor = uit(), url = await maak(); assert.equal((await bezoek(`${url}/vraag`, { naam: "Jan", tekst: "" })).statusCode, 400); assert.equal((await bezoek(`${url}/vraag`, { naam: "Bot", tekst: "x", website: "y" })).statusCode, 400);
  assert.equal((await bezoek(`${url}/vraag`, { naam: "Jan <i>", tekst: "Kan het\nin <maart>?" })).headers.location, `${url}/vraag?klaar=1`); const v = (await doe("GET", pagina())).vragen[0]; assert.deepEqual([v.naam, v.tekst, v.antwoord], ["Jan <i>", "Kan het\nin <maart>?", ""]);
  const m = db.prepare("SELECT soort, titel, link FROM meldingen WHERE soort = 'werk.klantvraag'").all(); assert.deepEqual(m, [{ soort: "werk.klantvraag", titel: "Vraag van Bakkerij <Jansen>", link: `werk/klant/${klant}/pagina` }]); assert.ok((await doe("GET", `/api/klanten/${klant}`)).tijdlijn.some((x: { tekst: string }) => x.tekst?.includes("Kan het")));
  await fout(404, "PUT", `/api/klant-vragen/${v.id}`, { antwoord: "x" }, lid); await doe("PUT", `/api/klant-vragen/${v.id}`, { antwoord: "Ja, <graag>" }); const p = (await bezoek(`${url}/vraag`)).body; assert.ok(p.includes("in &lt;maart&gt;?") && p.includes("Ja, &lt;graag&gt;")); assert.ok((await bezoek(url)).body.includes("1 van 1 beantwoord"));
  await doe("PUT", pagina(), { vragen: false }); assert.equal((await bezoek(`${url}/vraag`, { naam: "Jan", tekst: "Nog iets" })).statusCode, 404); assert.ok(!(await bezoek(`${url}/vraag`)).body.includes("<form")); await doe("DELETE", `/api/klant-vragen/${v.id}`); assert.equal((await bezoek(`${url}/vraag`)).statusCode, 404); assert.equal(uit(), voor);
});

test("vanzelf: alleen wat klaar komt nadat je het aanzette", async () => {
  const oud = await offerte(); await doe("PUT", pagina(), { vanzelf: ["offerte", "factuur"] }); assert.deepEqual((await doe("GET", pagina())).pagina.vanzelf, ["offerte", "factuur"]); const o = await offerte(), f = await factuur(); await offerte(ander);
  await doe("POST", "/api/uren", { klant, dag: NU, minuten: 60, tekst: "x" }); await doe("POST", `/api/klanten/${klant}/briefjes`, { van: NU, tot: NU });
  assert.deepEqual((await doe("GET", pagina())).erop.map((d: { id: string }) => d.id).sort(), [o.id, f.id].sort()); assert.ok(oud.id); assert.equal((await doe("GET", pagina(ander))).pagina, null);
});

test("je eigen bezoek is een voorbeeld: het telt niet en je kunt niet namens je klant antwoorden", async () => {
  const o = await offerte(); await zet([{ soort: "offerte", id: o.id }]); const url = await maak({ wachtwoord: "appeltaart" }), kop = { authorization: `Bearer ${eigenaar}` };
  const p = await bezoek(url, undefined, kop); assert.ok(p.body.includes("Zo ziet je klant het.") && p.body.includes("Jansen")); assert.equal((await bezoek(`${url}/offerte/${o.id}`, { antwoord: "ja", naam: "Rene" }, kop)).statusCode, 403); assert.equal((await bezoek(`${url}/vraag`, { naam: "Rene", tekst: "x" }, kop)).statusCode, 403); assert.equal((await doe("GET", pagina())).pagina.geopend, 0);
  assert.match((await bezoek(url, undefined, { authorization: `Bearer ${lid}` })).body, /Wachtwoord nodig/, "een ander uit de cloud is gewoon een bezoeker"); await maak({ wachtwoord: "" }); await bezoek(url); await bezoek(url); assert.equal((await doe("GET", pagina())).pagina.geopend, 2); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'delen.link'").pluck().get(), 1, "één melding per dag");
});

test("een lange lijst blijft kort, met de rest per blad", async () => {
  for (let i = 0; i < 25; i++) db.prepare("INSERT INTO urenbriefjes (id,user_id,klant_id,van,tot,minuten,inhoud,status,gemaakt) VALUES (?,1,?,'2026-01-01','2026-01-31',60,'{}','akkoord',?)").run(crypto.randomUUID(), klant, Date.now() - i);
  const l = (await doe("GET", `${pagina()}/keuze`)).items; await zet(l.map((d: { soort: string; id: string }) => ({ soort: d.soort, id: d.id }))); const url = await maak(), tel = (s: string) => s.split("uur gewerkt").length - 1;
  const p = (await bezoek(url)).body; assert.equal(tel(p), 10); assert.ok(p.includes("Alle gewerkte uren")); assert.equal(tel((await bezoek(`${url}/lijst/uren`)).body), 20); assert.equal(tel((await bezoek(`${url}/lijst/uren?blad=1`)).body), 5); assert.equal((await bezoek(`${url}/lijst/constructor`)).statusCode, 404);
});

test("verloopt de link van een pagina die gebruikt wordt, dan hoor je dat één keer; wat weg is, wordt opgeruimd", async () => {
  const o = await offerte(); await zet([{ soort: "offerte", id: o.id }]); const url = await maak(); await bezoek(url); klantpaginaRonde(); const tel = () => db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'werk.klantpagina'").pluck().get(); assert.equal(tel(), 0);
  db.prepare("UPDATE klant_paginas SET expires = ?").run(Date.now() + 2 * DAG); klantpaginaRonde(); klantpaginaRonde(); assert.equal(tel(), 1); assert.equal(db.prepare("SELECT COUNT(*) FROM klant_pagina_dingen").pluck().get(), 1); db.prepare("DELETE FROM offertes").run(); klantpaginaRonde(); assert.equal(db.prepare("SELECT COUNT(*) FROM klant_pagina_dingen").pluck().get(), 0);
});

test("gaat de klant weg, dan ook de pagina; in het Engels is alles vertaald", async () => {
  const k = (await doe("POST", "/api/klanten", { naam: "Weg" })).id, url = await maak({}, k); assert.equal((await bezoek(url)).statusCode, 200); const en = (await bezoek(url, undefined, { "accept-language": "en" })).body; for (const s of ["Ask a question", "There is nothing here for you yet", "This page works until"]) assert.ok(en.includes(s), s);
  await doe("DELETE", `/api/klanten/${k}`); assert.equal((await bezoek(url)).statusCode, 404); assert.equal(db.prepare("SELECT COUNT(*) FROM klant_paginas").pluck().get(), 0);
});
