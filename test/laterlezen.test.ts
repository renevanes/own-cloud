import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-later-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "later.test"; process.env.MAIL_FROM = "owner@later.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { getUser } = await import("../src/users.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { laterRonde, netteLink } = await import("../src/luisteren/laterlezen.js");
const { leesBladwijzers, maakBladwijzers } = await import("../src/luisteren/bladwijzers.js");
const { artikelUit } = await import("../src/luisteren/artikel.js");
const LANG = "Dit is een lange zin over een vuurtoren die al jaren op dezelfde plek aan zee staat. ".repeat(6).trim(), UUR = 36e5;
let app: Awaited<ReturnType<typeof buildApp>>, token: string, ander: string, site: http.Server, basis: string, status = 200, gevraagd: http.IncomingMessage[] = [];
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const bewaar = async (pad: string, extra = {}) => ok(await call("POST", "/api/later-lezen", { url: `${basis}${pad}`, ...extra }));

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); lokaalVoorTests(true);
  ander = createToken(getUser(ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id)!);
  const png = await sharp({ create: { width: 1600, height: 900, channels: 3, background: "#26706a" } }).png().toBuffer();
  site = http.createServer((req, res) => {
    gevraagd.push(req); const u = req.url!;
    if (u === "/beeld.png") return res.writeHead(200, { "content-type": "image/png" }).end(png);
    if (u === "/vals.png") return res.writeHead(200, { "content-type": "image/png" }).end('<svg xmlns="http://www.w3.org/2000/svg"><image href="file:///etc/passwd"/></svg>');
    if (u === "/stuur") return res.writeHead(302, { location: "https://10.0.0.1/geheim" }).end();
    if (u === "/pdf") return res.writeHead(200, { "content-type": "application/pdf" }).end("%PDF-1.7");
    if (u === "/weg") return res.writeHead(404, { "content-type": "text/html" }).end("<html>weg");
    if (u === "/wiebel" && status !== 200) return res.writeHead(status).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<html><head><title>De vuurtoren &amp; de zee</title><meta name="author" content="A. Schrijver"><meta property="og:description" content="Over licht."><meta property="og:image" content="${u === "/vals" ? "/vals.png" : "/beeld.png"}"></head><body><nav><p>Menu met een heleboel woorden erin om te laten zien dat het weg is.</p></nav><article><h2>Aan zee</h2><p>${LANG}</p><script>kwaad()</script><ul><li>Een punt van een lijst dat lang genoeg is om mee te tellen.</li></ul></article></body></html>`);
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  ok(await call("GET", "/api/later-lezen"), 404); ok(await call("PUT", "/api/gebruik", { onderdelen: { "later-lezen": true } }));
});
after(async () => { site.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een link netjes maken, en een pagina zonder artikel toch lezen", () => {
  assert.equal(netteLink(" site.nl/a?utm_source=x&b=1#:~:text=hoi "), "https://site.nl/a?b=1"); assert.equal(netteLink("http://site.nl:8080/x#deel"), "http://site.nl:8080/x#deel"); assert.equal(netteLink("site.nl:8080/x"), "https://site.nl:8080/x");
  for (const fout of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "https://ik:geheim@site.nl", "", "mailto:a@b.nl"]) assert.throws(() => netteLink(fout), { statusCode: 400 }, fout);
  const kaartje = "<article><h3>Ander verhaal</h3><p>Een kort kaartje naar een ander verhaal op deze site.</p></article>";
  assert.deepEqual(artikelUit(`<body><main><h1>Kop van het stuk</h1><p>${LANG}</p>${kaartje}</main>`)[1], { s: "p", t: LANG }); assert.deepEqual(artikelUit(`<body><div><p>${LANG}</p></div></body>`), [{ s: "p", t: LANG }]);
});

test("bewaren: de tekst, de schrijver en een klein plaatje, en alleen voor jezelf", async () => {
  const s = await bewaar("/vuurtoren?utm_source=app"); assert.deepEqual([s.titel, s.site, s.stand, s.al, s.gelezen], ["De vuurtoren & de zee", "127.0.0.1", "klaar", false, false]); assert.equal(s.url, `${basis}/vuurtoren`);
  assert.ok(gevraagd.every((r) => !r.headers.cookie && !r.headers.referer && r.headers["user-agent"] === "EigenCloud"));
  const h = ok(await call("GET", `/api/later-lezen/${s.id}`)); assert.deepEqual(h.tekst, [{ s: "h", t: "Aan zee" }, { s: "p", t: LANG }, { s: "li", t: "Een punt van een lijst dat lang genoeg is om mee te tellen." }]); assert.deepEqual([h.maker, h.uitleg], ["A. Schrijver", "Over licht."]);
  const b = await call("GET", s.beeld); assert.equal(b.headers["content-type"], "image/webp"); const m = await sharp(b.rawPayload).metadata(); assert.deepEqual([m.width, m.height], [800, 450]);
  assert.equal((await bewaar("/vals")).beeld, "", "iets anders dan een foto wordt niet geopend");
  for (const [w, u, x] of [["GET", `/api/later-lezen/${s.id}`], ["GET", s.beeld], ["PATCH", `/api/later-lezen/${s.id}`, { gelezen: true }], ["POST", `/api/later-lezen/${s.id}/ophalen`], ["DELETE", `/api/later-lezen/${s.id}`], ["POST", `/api/later-lezen/${s.id}/terug`]] as const) ok(await call(w, u, x, ander), 404);
  assert.deepEqual(ok(await call("GET", `/api/later-lezen/mee?ids=${s.id}`, undefined, ander)).items, []); assert.equal(ok(await call("GET", "/api/later-lezen", undefined, ander)).totaal, 0);
  assert.ok((db.prepare("SELECT grootte FROM later_lezen WHERE id = ?").pluck().get(s.id) as number) > 1000);
});

test("wat niet op te halen is blijft een link, en het eigen netwerk blijft dicht", async () => {
  for (const [pad, reden] of [["/pdf", /geen tekst/], ["/weg", /bestaat niet/]] as const) { const s = await bewaar(pad, { titel: "Eigen titel" }), h = ok(await call("GET", `/api/later-lezen/${s.id}`)); assert.deepEqual([s.stand, s.titel], ["link", "Eigen titel"]); assert.match(h.fout, reden); }
  const nas = ok(await call("POST", "/api/later-lezen", { url: "http://192.168.1.10/film", bladwijzer: true })); assert.deepEqual([nas.stand, nas.url, nas.titel], ["link", "http://192.168.1.10/film", "Film"]);
  const door = await bewaar("/stuur"), h = ok(await call("GET", `/api/later-lezen/${door.id}`)); assert.deepEqual(h.tekst, []); assert.match(h.fout, /niet via internet/);
  ok(await call("POST", "/api/later-lezen", { url: "javascript:alert(1)" }), 400);
});

test("een site die even niet antwoordt: later nog eens, en na vier keer blijft de link", async () => {
  status = 503; const s = await bewaar("/wiebel"); assert.equal(s.stand, "wacht"); const nu = Date.now(), tel = () => gevraagd.filter((r) => r.url === "/wiebel").length, stand = async () => ok(await call("GET", `/api/later-lezen/${s.id}`)).stand;
  await laterRonde(nu); assert.equal(tel(), 1, "niet te snel opnieuw"); await laterRonde(nu + 0.2 * UUR); assert.equal(tel(), 2); await laterRonde(nu + 2 * UUR); assert.equal(await stand(), "wacht"); await laterRonde(nu + 30 * UUR); assert.deepEqual([tel(), await stand()], [4, "fout"]);
  await laterRonde(nu + 90 * UUR); assert.equal(tel(), 4); status = 200; const h = ok(await call("POST", `/api/later-lezen/${s.id}/ophalen`)); assert.deepEqual([h.stand, h.fout, h.titel], ["klaar", null, "De vuurtoren & de zee"]);
  status = 404; assert.equal(ok(await call("POST", `/api/later-lezen/${s.id}/ophalen`)).tekst.length, 3, "wat bewaard is blijft, ook als de site het weghaalt"); status = 200;
});

test("lezen, bladwijzers, mappen, zoeken, weggooien en terughalen", async () => {
  const lijst = async (q: string) => ok(await call("GET", `/api/later-lezen?${q}`)), { id } = (await lijst("q=vuurtoren%20schrijver")).items.at(-1), zet = async (x: unknown) => ok(await call("PATCH", `/api/later-lezen/${id}`, x));
  assert.equal((await zet({ plek: 2 })).plek, 2); let s = await zet({ gelezen: true }); assert.deepEqual([s.gelezen, s.plek], [true, 0]); assert.ok((await lijst("lijst=gelezen")).items.some((x: any) => x.id === id));
  s = await zet({ bladwijzer: true, map: "  Zee  en land " }); assert.equal(s.map, "Zee en land"); assert.ok(!(await lijst("lijst=gelezen")).items.some((x: any) => x.id === id)); const b = await lijst("lijst=bladwijzers&map=Zee%20en%20land"); assert.deepEqual([b.totaal, b.mappen], [1, ["Zee en land"]]);
  assert.equal((await lijst("q=LAND%20dezelfde%20pl%C3%A9k")).totaal, 1); const alles = ok(await call("GET", "/api/zoeken?q=dezelfde%20plek%20land")).groepen.find((g: any) => g.soort === "later-lezen"); assert.deepEqual([alles.totaal, alles.items[0].naar], [1, `#deel/later-lezen/p${id}`]); assert.match(alles.items[0].tekst, /dezelfde plek/);
  ok(await call("DELETE", `/api/later-lezen/${id}`)); ok(await call("GET", `/api/later-lezen/${id}`), 404); assert.equal((await lijst("q=land%20dezelfde")).totaal, 0); assert.equal(ok(await call("POST", `/api/later-lezen/${id}/terug`)).map, "Zee en land");
  const weer = await bewaar("/vuurtoren"); assert.deepEqual([weer.id, weer.al, weer.gelezen, weer.bladwijzer], [id, true, false, true]); assert.equal((await lijst("lijst=lezen")).items[0].id, id);
  const w = (await bewaar("/tijdelijk")).id; ok(await call("DELETE", `/api/later-lezen/${w}`)); await laterRonde(Date.now() + 25 * UUR); ok(await call("POST", `/api/later-lezen/${w}/terug`), 404);
});

test("mee op het toestel: alleen wat je nog leest of bewaart, met de tekst erbij", async () => {
  const { stukken, perKeer } = ok(await call("GET", "/api/later-lezen/mee")); assert.ok(stukken.length > 3 && perKeer >= 10); const h = ok(await call("GET", `/api/later-lezen/mee?ids=${stukken[0][0]},999999`)).items; assert.deepEqual([h.length, h[0].gewijzigd], [1, stukken[0][1]]);
  ok(await call("PATCH", `/api/later-lezen/${stukken[0][0]}`, { gelezen: true, bladwijzer: false })); assert.ok(!ok(await call("GET", "/api/later-lezen/mee")).stukken.some((x: any) => x[0] === stukken[0][0])); ok(await call("GET", "/api/later-lezen/mee?ids=1;2"), 400);
});

test("bladwijzers uit een browser en weer terug, zonder de sites te bezoeken", async () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><H1>Bookmarks</H1><DL><p><DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3><DL><p><DT><A HREF="${basis}/een" ADD_DATE="1700000000">E&eacute;n &amp; al</A><DT><H3>Koken</H3><DL><p><DT><A HREF="https://recept.test/soep">Soep</A></DL><p><DT><A HREF="${basis}/een">Dubbel</A></DL><p><DT><A HREF="javascript:alert(1)">Knop</A><DT><A HREF="http://router.local/">Router</A></DL>`;
  assert.deepEqual(leesBladwijzers(html).map((b) => [b.titel, b.map]), [["Eén & al", ""], ["Soep", "Koken"], ["Dubbel", ""], ["Router", ""]]);
  gevraagd = []; assert.deepEqual(ok(await call("POST", "/api/later-lezen/overnemen", { html }, token)), { gevonden: 4, nieuw: 3, vol: false }); assert.equal(gevraagd.length, 0); assert.equal(ok(await call("POST", "/api/later-lezen/overnemen", { html })).nieuw, 0);
  const l = ok(await call("GET", "/api/later-lezen?lijst=bladwijzers&aantal=100")); assert.ok(l.mappen.includes("Koken")); const een = l.items.find((x: any) => x.titel === "Eén & al"); assert.deepEqual([een.datum, een.stand], [17e11, "link"]);
  const open = ok(await call("POST", `/api/later-lezen/${een.id}/ophalen`)); assert.deepEqual([open.stand, open.titel, open.tekst.length], ["klaar", "Eén & al", 3]);
  const uit = await call("GET", "/api/later-lezen/bladwijzers.html"); assert.match(uit.headers["content-disposition"] as string, /attachment/); const terug = leesBladwijzers(uit.body); assert.deepEqual(terug.find((b) => b.url === `${basis}/een`), { url: `${basis}/een`, titel: "Eén & al", map: "", datum: 17e11 }); assert.ok(terug.some((b) => b.map === "Koken"));
  assert.ok(!maakBladwijzers([{ url: 'https://a.nl/"><script>', titel: "<script>", map: "<b>", datum: 0 }]).includes("<script>")); const t0 = Date.now(); leesBladwijzers("<a href=".repeat(400_000)); assert.ok(Date.now() - t0 < 2000);
});
