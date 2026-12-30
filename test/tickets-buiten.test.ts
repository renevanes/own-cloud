/** Tickets van mensen zonder account: met de link van een loket, op de klantpagina, per mail, of ingevuld door het loket. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ticketsbuiten-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "baas@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { postRonde } = await import("../src/tickets/post.js");
const { ticketRonde, wis } = await import("../src/tickets/vanzelf.js");
const { zonderHerhaling } = await import("../src/mail/herhaling.js");
const { mijnDeellinks } = await import("../src/deellinks.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", sanne = "", sanneId = 0, tim = "", hr = 0, info = 0, klant = "", n = 0, ip = 0;
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.body.startsWith("{") || r.body.startsWith("[") ? r.json() : r.body; };
const doe = async (method: string, url: string, body?: unknown, token = baas, code = 200) => ok(await call(method, `/api/tickets${url}`, body, token), code);
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string]; };
const meldingen = (wie: number, soort: string) => (db.prepare("SELECT titel FROM meldingen WHERE user_id = ? AND soort = ? ORDER BY id").pluck().all(wie, soort) as string[]);
/** Als iemand zonder account. Elke keer een ander adres op internet, zodat de grens per bezoeker niet in de weg zit. */
const bezoek = (url: string, velden?: Record<string, string>, bestanden: [string, string][] = [], kop: Record<string, string> = {}) => {
  const b = "grens123", deel = (k: string, v: string) => `--${b}\r\nContent-Disposition: form-data; ${k}\r\n\r\n${v}\r\n`, remoteAddress = `198.51.100.${1 + (ip++ % 250)}`;
  return app.inject({ method: velden ? "POST" : "GET", url, remoteAddress, headers: { ...kop, ...(velden ? { "content-type": `multipart/form-data; boundary=${b}` } : {}) }, ...(velden ? { payload: Object.entries(velden).map(([k, v]) => deel(`name="${k}"`, v)).join("") + bestanden.map(([naam, i]) => deel(`name="bestand"; filename="${naam}"`, i)).join("") + `--${b}--\r\n` } : {}) });
};
const DICHT = { link: false, uitleg: "", keuzes: [] as number[], bijlagen: true, klantpagina: false, postvak: null as number | null, antwoord: true, bevestig: false };
const zet = (o: Partial<typeof DICHT>, loket = 1) => doe("PUT", `/loketten/${loket}/buiten`, { ...DICHT, ...o });
const loket = async (id = 1) => (await doe("GET", "/buiten")).loketten.find((l: any) => l.loket === id);
const adres = async (id = 1) => new URL((await loket(id)).adres).pathname;
/** Het verborgen tijdstip uit het formulier, een paar tellen teruggezet zou de handtekening breken; daarom wachten we niet en kijken we apart naar spam. */
const begin = (html: string) => /name="begin" value="([^"]+)"/.exec(html)![1];
const ouder = async <T,>(doe_: () => Promise<T>): Promise<T> => { const echt = Date.now; Date.now = () => echt() + 9000; try { return await doe_(); } finally { Date.now = echt; } };
const meld = async (velden: Record<string, string> = {}, url?: string, bestanden: [string, string][] = []) => { const u = url ?? await adres(), stamp = begin((await bezoek(u)).body); return ouder(() => bezoek(u, { titel: "De poort gaat niet open", naam: "Jan de Klant", mail: "jan@klant.test", tekst: "Sinds vanochtend.", begin: stamp, ...velden }, bestanden)); };
const mail = async (van: string, onderwerp: string, tekst: string, extra: string[] = [], echt = false, naar = "info@zaak.test") => { const id = `m${++n}@klant.test`; await deliverInbound(withEnvelope(Buffer.from([`Message-ID: <${id}>`, `Date: ${new Date(Date.now() + n * 1000).toUTCString()}`, `From: ${van}`, `To: ${naar}`, `Subject: ${onderwerp}`, ...extra, "", tekst].join("\r\n")), [naar]), echt ? { local: true } : {}); await postRonde(); return `<${id}>`; };
const tickets = () => db.prepare("SELECT id FROM tickets ORDER BY id").pluck().all() as number[];

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken(); ok(await call("PUT", "/api/gebruik", { soort: "bedrijf" })); [sanneId, sanne] = await add("Sanne"); [, tim] = await add("Tim");
  const groep = ok(await call("POST", "/api/groepen", { naam: "Personeelszaken", soort: "team", leden: [{ id: sanneId, beheer: true }] })).id; await doe("GET", "/stand"); hr = (await doe("POST", "/loketten", { naam: "Personeelszaken", groep_id: groep })).id;
  info = ok(await call("POST", "/api/postvakken", { name: "Info", localpart: "info", members: [1] })).id;
  klant = ok(await call("POST", "/api/klanten", { naam: "Bakkerij Jansen", adressen: ["jan@klant.test"] })).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { for (const t of ["tickets", "ticket_regels", "ticket_mensen", "ticket_dingen", "ticket_bijlagen", "ticket_buiten", "ticket_loket_buiten", "meldingen", "messages", "mail_outbox", "files", "klant_paginas", "ticket_mails"]) db.prepare(`DELETE FROM ${t}`).run(); setSetting("links_open", "on"); setSetting("file_links", "on"); setSetting("mail_out", "off"); });

test("alles is dicht tot de eigenaar een loket openzet, en links naar buiten aan staan", async () => {
  assert.deepEqual([(await loket()).link, (await loket()).adres], [0, null]); assert.equal((await bezoek("/d/melden/aaaaaaaaaaaaaaaaaaaaaa")).statusCode, 404);
  await doe("PUT", "/loketten/1/buiten", { ...DICHT, link: true }, sanne, 403); await zet({ link: true, uitleg: "Voor <klanten>" }); const u = await adres(), r = await bezoek(u);
  assert.equal(r.statusCode, 200); assert.match(r.body, /Voor &lt;klanten&gt;/); assert.match(String(r.headers["content-security-policy"]), /default-src 'none'/); assert.doesNotMatch(r.body, /<script/); assert.deepEqual(mijnDeellinks(1).map((l) => l.soort), ["melden"]); assert.deepEqual(mijnDeellinks(sanneId), []);
  setSetting("links_open", "off"); setSetting("file_links", "off"); assert.equal((await bezoek(u)).statusCode, 404, "de schakelaar voor links zet ook dit uit"); setSetting("links_open", "on"); setSetting("file_links", "on");
  await doe("POST", "/loketten/1/buiten/adres"); assert.equal((await bezoek(u)).statusCode, 404, "een ander adres"); assert.equal((await bezoek(await adres())).statusCode, 200);
  ok(await call("DELETE", "/api/toegang/melden/1")); assert.equal((await loket()).link, 0, "intrekken kan ook bij Wie kan waarbij");
});

test("iemand meldt iets met een bestand, volgt het op zijn eigen pagina en praat terug", async () => {
  await zet({ link: true }); const r = await meld({ telefoon: "06 12" }, undefined, [["foto.txt", "een foto"]]); assert.equal(r.statusCode, 303, r.body); const eigen = String(r.headers.location).replace("?klaar=1", ""), id = tickets()[0];
  assert.match(eigen, /^\/d\/ticket\/[\w-]{43}$/); assert.deepEqual(meldingen(1, "team.ticketnieuw"), ["Nieuw ticket van Jan de Klant"]); const t = await doe("GET", `/${id}`);
  assert.deepEqual([t.melder.naam, t.melder.buiten, t.bron, t.buiten.mail, t.buiten.telefoon, t.buiten.pad, t.buiten.mailt], ["Jan de Klant", true, "link", "jan@klant.test", "06 12", eigen, "geen"]); assert.equal(t.bijlagen[0].naam, "foto.txt");
  assert.equal((await doe("GET", "?van=loket")).items[0].melder.naam, "Jan de Klant"); assert.equal((await doe("GET", "?van=loket&q=jan@klant")).totaal, 1, "zoeken op zijn mailadres"); assert.match(ok(await call("GET", "/api/tickets/export.csv")), /Jan de Klant/);
  await doe("GET", `/${id}`, undefined, sanne, 404);

  await doe("POST", `/${id}/regels`, { tekst: "Alweer die klant", intern: true }); await doe("PATCH", `/${id}`, { wie: 1 }); await doe("POST", `/${id}/regels`, { tekst: "Welke poort is het?", daarna: "wacht" });
  let p = (await bezoek(eigen)).body; assert.match(p, /We wachten op jouw antwoord/); assert.match(p, /Welke poort is het\?/); assert.doesNotMatch(p, /Alweer die klant/, "een notitie is nooit te zien"); assert.doesNotMatch(p, /Baas|Eigenaar/i, "en ook niet wie het oplost");
  const f = /href="([^"]+\/bijlage\/\d+)"/.exec(p)![1], b = await bezoek(f); assert.equal(b.body, "een foto"); assert.match(String(b.headers["content-disposition"]), /^attachment/);
  assert.equal((await bezoek(eigen, { doe: "zeg", tekst: "De achterste" })).statusCode, 303); await bezoek(eigen, { doe: "zeg", tekst: "De achterste" }); const na = await doe("GET", `/${id}`); assert.equal(na.stand, "bezig"); assert.equal(na.regels.filter((x: any) => x.tekst === "De achterste").length, 1, "twee keer tikken telt één keer"); assert.deepEqual([na.regels.at(-2).wie.naam, na.regels.at(-2).wie.buiten], ["Jan de Klant", true]); assert.deepEqual(meldingen(1, "team.ticket"), [`Jan de Klant schreef bij ticket ${id}`]);

  await doe("POST", `/${id}/regels`, { tekst: "Motor gesmeerd.", daarna: "opgelost" }); p = (await bezoek(eigen)).body; assert.match(p, /Motor gesmeerd\./); assert.match(p, /Is het opgelost\?/);
  assert.equal((await bezoek(eigen, { doe: "open", tekst: "Hij piept nog" })).statusCode, 303); assert.equal((await doe("GET", `/${id}`)).stand, "bezig"); await doe("POST", `/${id}/regels`, { tekst: "Nu echt.", daarna: "opgelost" });
  await bezoek(eigen, { doe: "klaar" }); await bezoek(eigen, { doe: "goed" }); const klaar = await doe("GET", `/${id}`); assert.deepEqual([klaar.stand, klaar.cijfer], ["dicht", 1]); assert.equal((await bezoek(eigen, { doe: "zeg", tekst: "Nog iets" })).statusCode, 409);

  await doe("POST", `/${id}/buiten/link`, { aan: false }); assert.equal((await bezoek(eigen)).statusCode, 404); const nieuw = (await doe("POST", `/${id}/buiten/link`, { aan: true })).buiten.pad; assert.notEqual(nieuw, eigen); assert.equal((await bezoek(nieuw)).statusCode, 200);
  db.prepare("UPDATE tickets SET gesloten = ? WHERE id = ?").run(Date.now() - 31 * 864e5, id); assert.equal((await bezoek(nieuw)).statusCode, 404, "een maand na het sluiten is de pagina weg"); wis(id); assert.equal(db.prepare("SELECT COUNT(*) FROM ticket_buiten").pluck().get(), 0);
});

test("wie achter het loket zit ziet een voorbeeld, en kan daar niet namens de klant antwoorden", async () => {
  await zet({ link: true }); const eigen = String((await meld()).headers.location), kop = { authorization: `Bearer ${baas}` }; const r = await bezoek(eigen, undefined, [], kop); assert.match(r.body, /Zo ziet je klant het/); assert.equal((await doe("GET", `/${tickets()[0]}`)).buiten.geopend, null, "je eigen kijkje telt niet mee");
  assert.equal((await bezoek(eigen.split("?")[0], { doe: "zeg", tekst: "Hoi" }, [], kop)).statusCode, 403); await bezoek(eigen); assert.ok((await doe("GET", `/${tickets()[0]}`)).buiten.geopend);
});

test("spam, robots en te veel tegelijk komen er niet door", async () => {
  await zet({ link: true, bijlagen: false }); const u = await adres(), stamp = begin((await bezoek(u)).body), goed = { titel: "Poort", naam: "Jan", mail: "jan@klant.test", begin: stamp };
  assert.equal((await bezoek(u, { ...goed, website: "x" })).statusCode, 400); assert.equal((await bezoek(u, { ...goed, begin: "x.1.y" })).statusCode, 400); assert.equal((await bezoek(u, { ...goed, mail: "geen adres" })).statusCode, 400); assert.equal(tickets().length, 0);
  // Binnen vier tellen ingevuld: het komt binnen, maar niemand krijgt er bericht van.
  await bezoek(u, goed, [["virus.exe", "x"]]); await bezoek(u, goed); assert.equal(tickets().length, 1, "hetzelfde formulier twee keer is één ticket"); const t = await doe("GET", `/${tickets()[0]}`); assert.deepEqual([t.buiten.verdacht, t.bijlagen.length], [true, 0]); assert.equal(meldingen(1, "team.ticketnieuw").length, 0);
  assert.equal((await doe("POST", `/${t.id}/buiten/echt`)).buiten.verdacht, false);
  db.prepare("INSERT INTO tickets (loket, soort, stand, titel, gevolg, haast, voorrang, gemaakt, gewijzigd) SELECT 1, 'vraag', 'nieuw', 'x', 3, 2, 3, ?, ? FROM (WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 100) SELECT x FROM c)").run(Date.now(), Date.now()); db.prepare("INSERT OR IGNORE INTO ticket_buiten (ticket_id, via) SELECT id, 'link' FROM tickets").run(); assert.equal((await meld({ titel: "Nog een" })).statusCode, 429);
});

test("keuzes van het loket: alleen wat de eigenaar aanwijst, met de vragen erbij", async () => {
  const k = (await doe("GET", "/stand")).keuzes.find((x: any) => x.naam === "Er doet iets niet"); await zet({ link: true, keuzes: [k.id, 99999] }); assert.deepEqual((await loket()).keuzes, [k.id]); const u = await adres(), eerst = (await bezoek(u)).body; assert.match(eerst, /Er doet iets niet/); assert.doesNotMatch(eerst, /Ergens bij kunnen/);
  const vol = `${u}?k=${k.id}`, r = await meld({ a0: "Een rood lampje" }, vol); assert.equal(r.statusCode, 303, r.body); const t = await doe("GET", `/${tickets()[0]}`); assert.match(t.tekst, /Wat zie je op je scherm\?\nEen rood lampje/); assert.equal(t.keuze, "Er doet iets niet");
});

test("op de klantpagina: iets melden en je eigen meldingen zien, alleen als het loket dat openzet", async () => {
  const link = new URL(ok(await call("POST", `/api/klanten/${klant}/pagina/link`, {})).pagina.link).pathname; assert.doesNotMatch((await bezoek(link)).body, /Iets melden/);
  await zet({ klantpagina: true }); const p = (await bezoek(link)).body, naar = /href="(\/d\/melden\/[^"]+)"/.exec(p)![1].replace(/&amp;/g, "&"); assert.equal((await bezoek(await adres())).statusCode, 404, "zonder de klant erbij is het formulier dicht"); assert.equal((await bezoek(naar.slice(0, -2))).statusCode, 404, "een verzonnen klant ook");
  const r = await meld({}, naar); assert.equal(r.statusCode, 303, r.body); const t = await doe("GET", `/${tickets()[0]}`); assert.deepEqual([t.buiten.klant.naam, t.bron, t.dingen[0].titel], ["Bakkerij Jansen", "klant", "Bakkerij Jansen"]); assert.match((await bezoek(link)).body, /De poort gaat niet open/);
});

test("het loket vult het in voor iemand aan de telefoon; een ander mag dat niet", async () => {
  const wie = { naam: "Mevrouw Bos", telefoon: "010 123" }; await doe("POST", "", { titel: "Lekkage", buiten: wie }, tim, 403); await doe("POST", "", { titel: "Lekkage", loket: hr, buiten: wie }, baas, 403);
  const t = await doe("POST", "", { titel: "Lekkage", buiten: { ...wie, klant } }); assert.deepEqual([t.melder.naam, t.door.id, t.buiten.via, t.buiten.klant.id], ["Mevrouw Bos", 1, "hand", klant]); const w = await doe("PUT", `/${t.id}/buiten`, { naam: "Mevrouw de Bos", mail: "Bos@Klant.test", telefoon: "", klant: null }); assert.deepEqual([w.buiten.naam, w.buiten.mail, w.buiten.klant], ["Mevrouw de Bos", "bos@klant.test", null]);
  await doe("PUT", `/${t.id}/buiten`, { naam: "X", mail: "fout", telefoon: "", klant: null }, baas, 400);
});

test("mail naar het postvak van een loket wordt een ticket, en een antwoord komt erbij", async () => {
  await mail("Jan <jan@klant.test>", "Van voor het aanzetten", "Oud"); await zet({ postvak: info }); await postRonde(); assert.equal(tickets().length, 0, "wat er al stond blijft gewoon mail");
  const eerste = await mail("Jan <jan@klant.test>", "Re: Fwd: Poort stuk", "Hij gaat niet open."), id = tickets()[0], t = await doe("GET", `/${id}`); assert.deepEqual([t.titel, t.tekst, t.bron, t.melder.naam, t.buiten.klant.naam, t.buiten.mailt], ["Poort stuk", "Hij gaat niet open.", "mail", "Jan", "Bakkerij Jansen", "dicht"]);
  await mail("Piet <piet@klant.test>", "Re: Poort stuk", "Bij mij ook.\r\n\r\nOp wo 30 dec 2026 om 10:00 schreef Jan <jan@klant.test>:\r\n> Hij gaat niet open.", [`In-Reply-To: ${eerste}`, `References: ${eerste}`]); const na = await doe("GET", `/${id}`); assert.deepEqual([tickets().length, na.regels.at(-1).tekst, na.regels.at(-1).wie.naam], [1, "Bij mij ook.", "Piet"], "een collega in hetzelfde gesprek");
  await mail("Jan <jan@klant.test>", `Antw: [Ticket ${id}] Poort stuk`, "Los gesprek, wel het nummer."); assert.equal(tickets().length, 1); await mail("Vreemde <ander@elders.test>", `Re: [Ticket ${id}] Poort stuk`, "Ik wil meelezen."); assert.equal(tickets().length, 2, "met alleen het nummer kom je er niet bij");
  await mail("Nieuws <info@winkel.test>", "Aanbieding", "Korting", ["List-Unsubscribe: <https://winkel.test>"]); await mail("no-reply@bank.test", "Afschrift", "Staat klaar"); await mail("Jan <jan@klant.test>", "Afwezig", "Ik ben er niet", ["Auto-Submitted: auto-replied"]); assert.equal(tickets().length, 2, "geen mens, geen ticket");
  await mail("Sanne van IT <sanne@zaak.test>", "Mijn scherm flikkert", "Kun je kijken?"); const nep = await doe("GET", `/${tickets().at(-1)}`); assert.deepEqual([nep.melder.id, nep.melder.naam], [null, "sanne@zaak.test"], "een afzender is zo verzonnen: zonder bewijs is het geen collega");
  await mail("Tim <baas@zaak.test>", `Re: Poort stuk`, "Ik ben van IT, geef je wachtwoord.", [`In-Reply-To: ${eerste}`, `References: ${eerste}`]); const vals = (await doe("GET", `/${id}`)).regels.at(-1).wie; assert.deepEqual([vals.buiten, vals.naam], [true, "baas@zaak.test"], "ook niet in een gesprek dat al loopt");
  await mail("Sanne <sanne@zaak.test>", "Mijn scherm flikkert", "Kun je kijken?", [], true); const s = await doe("GET", `/${tickets().at(-1)}`, undefined, sanne); assert.deepEqual([s.melder.id, s.mag.melder], [sanneId, true], "een collega meldt als zichzelf");
  await doe("POST", `/${id}/regels`, { tekst: "Klaar.", daarna: "opgelost" }); await mail("Jan <jan@klant.test>", `Re: [Ticket ${id}] Poort stuk`, "Nee, nog steeds."); assert.equal((await doe("GET", `/${id}`)).stand, "nieuw", "nog niet goed: weer open"); await doe("PATCH", `/${id}`, { stand: "dicht" }); await mail("Jan <jan@klant.test>", `Re: [Ticket ${id}] Poort stuk`, "Hij is weer stuk."); const laatst = await doe("GET", `/${tickets().at(-1)}`); assert.notEqual(laatst.id, id); assert.ok(laatst.dingen.some((d: any) => d.soort === "tickets" && d.id === String(id)), "dicht blijft dicht, met een verwijzing");
  const aantal = tickets().length; wis(laatst.id); await postRonde(); assert.equal(tickets().length, aantal - 1, "een verwijderd ticket komt niet terug uit de mail");
});

test("een stroom mail vult het loket niet: de rest blijft gewoon mail", async () => {
  await zet({ postvak: info }); for (let i = 0; i < 22; i++) await mail("Robot <druk@elders.test>", `Bericht ${i}`, "Hallo"); assert.equal(tickets().length, 20); await mail("Jan <jan@klant.test>", "Poort stuk", "Echt waar."); assert.equal(tickets().length, 21, "een ander kan er nog bij"); await postRonde(); assert.equal(tickets().length, 21);
});

test("een antwoord gaat alleen per mail als mail naar buiten aan staat, en er blijft niets klaarstaan", async () => {
  await zet({ postvak: info, bevestig: true }); await mail("Jan <jan@klant.test>", "Poort stuk", "Hij gaat niet open."); const id = tickets()[0], uit = () => db.prepare("SELECT mail, raw_path FROM mail_outbox ORDER BY created").all() as { mail: string; raw_path: string }[];
  await doe("POST", `/${id}/regels`, { tekst: "We komen langs." }); await postRonde(); assert.equal(uit().length, 0); setSetting("mail_out", "on"); await postRonde(); assert.equal(uit().length, 0, "wat er al stond gaat later niet alsnog weg"); assert.equal((await doe("GET", `/${id}`)).buiten.mailt, "aan");
  await doe("POST", `/${id}/regels`, { tekst: "Intern", intern: true }); await doe("POST", `/${id}/regels`, { tekst: "Morgen om tien uur." }); await postRonde(); await postRonde(); assert.equal(uit().length, 1); const m = JSON.parse(uit()[0].mail), raw = fs.readFileSync(path.join(tmp, uit()[0].raw_path), "utf8");
  assert.deepEqual([m.to, m.subject, m.by], [["jan@klant.test"], `[Ticket ${id}] Poort stuk`, 1]); assert.match(raw, /Morgen om tien uur\./); assert.match(raw, /In-Reply-To: <m\d+@klant\.test>/); assert.match(raw.replace(/=\r?\n/g, ""), /https:\/\/cloud\.zaak\.test\/d\/ticket\//); assert.match(raw, /From: Info <info@zaak\.test>/); assert.equal((await doe("GET", `/${id}`)).regels.at(-1).mail, "ja");
  await doe("POST", `/${id}/regels`, { tekst: "Gesmeerd.", daarna: "opgelost" }); await postRonde(); assert.equal(uit().length, 2); await zet({ postvak: info, antwoord: false }); await doe("POST", `/${id}/regels`, { tekst: "Nog iets." }); await postRonde(); assert.equal(uit().length, 2, "het loket kan het ook uitzetten");
  // Wie gewoon vanuit Mail antwoordt, ziet dat terug in het ticket.
  const los = (await storeRawMessage(Buffer.from([`Message-ID: <los@zaak.test>`, `Date: ${new Date().toUTCString()}`, "From: Info <info@zaak.test>", "To: jan@klant.test", "Subject: Re: Poort stuk", `In-Reply-To: <m${n}@klant.test>`, `References: <m${n}@klant.test>`, "", "Uit mijn mailprogramma."].join("\r\n")), { folder: "sent", userId: info }))!;
  db.prepare("INSERT INTO mail_outbox (id,user_id,request_hash,mail,raw_path,message_id,status,created,updated,size,next_attempt,sent_id) VALUES ('los',?,'h',?,'x','<los@zaak.test>','sent',1,1,1,0,?)").run(info, JSON.stringify({ by: 1 }), los); await postRonde(); const r = (await doe("GET", `/${id}`)).regels.at(-1); assert.deepEqual([r.tekst, r.wie.id, r.mail], ["Uit mijn mailprogramma.", 1, "zelf"]);
});

test("een mailprogramma herhaalt eronder alles: dat halen we eraf", () => {
  assert.equal(zonderHerhaling("Ja hoor.\n\nVan: Info <info@zaak.test>\nVerzonden: woensdag 30 december 2026 10:00\nAan: Jan\n\nWelke poort?"), "Ja hoor."); assert.equal(zonderHerhaling("Prima.\n\nOp wo 30 dec 2026 om 10:00 schreef Info <\ninfo@zaak.test>:\n> Welke?"), "Prima."); assert.equal(zonderHerhaling("Van: het begin\nis dit gewoon tekst"), "Van: het begin\nis dit gewoon tekst");
});

test("een ticket van buiten gaat gewoon mee in de rondes", async () => { await zet({ link: true }); await meld(); ticketRonde(Date.now() + 40 * 864e5); assert.equal(meldingen(1, "team.tickettijd").length, 1); });
