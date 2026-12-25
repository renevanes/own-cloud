import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-nieuws-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "nieuws.test"; process.env.MAIL_FROM = "owner@nieuws.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { getUser } = await import("../src/users.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { nieuwsRonde, schoon } = await import("../src/luisteren/nieuws.js");
const { artikelUit, uitSitemap } = await import("../src/luisteren/artikel.js");
const UUR = 36e5, LANG = "Dit is een lange zin die in het echte artikel staat en die de feed niet geeft. ".repeat(6).trim();
let app: Awaited<ReturnType<typeof buildApp>>, token: string, ander: string, site: http.Server, basis: string, status = 200, gevraagd: http.IncomingMessage[] = [], items: { g: string; t: string; d: number; pad?: string }[] = [];
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); lokaalVoorTests(true);
  ander = createToken(getUser(ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id)!);
  site = http.createServer((req, res) => {
    gevraagd.push(req); const u = req.url!, html = (s: string) => res.writeHead(200, { "content-type": "text/html" }).end(s);
    if (u === "/feed") return req.headers["if-none-match"] === `"v${items.length}"` && status === 200 ? res.writeHead(304).end() : res.writeHead(status, { "content-type": "application/rss+xml", etag: `"v${items.length}"` }).end(`<rss><channel><title>De Proefkrant</title>${items.map((i) => `<item><guid>${i.g}</guid><title>${i.t}</title><link>${basis}/${i.pad ?? "nieuws"}/${i.g}?utm_source=rss&amp;a=1</link><pubDate>${new Date(i.d).toUTCString()}</pubDate><description><![CDATA[<p>Begin van ${i.t}<script>alert(1)</script></p>]]></description></item>`).join("")}</channel></rss>`);
    if (u === "/") return html(`<html><head><link rel="alternate" type="application/rss+xml" href="/feed"></head><body>Welkom`);
    if (u.startsWith("/nieuws/kort")) return html("<html><article><p>Alleen voor abonnees.</p></article>");
    if (u.startsWith("/nieuws/")) return html(`<html><nav><p>${"Menu ".repeat(50)}</p></nav><article><h2>Een tussenkop</h2><p>${LANG}</p><p>Deel</p></article>`);
    if (u === "/sitemap.xml") return res.writeHead(200, { "content-type": "application/xml" }).end(`<urlset><url><loc>${basis}/artikel/x</loc><lastmod>2026-12-20</lastmod></url><url><loc>${basis}/over</loc></url></urlset>`);
    if (u === "/artikel/x") return html('<html><head><meta property="og:title" content="Uit de sitemap"><meta property="og:description" content="Waar het over gaat."></head>');
    html("<html>geen feed");
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(async () => { site.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("artikel uit een pagina: eigen gegevens van de site eerst, anders het artikel zelf", () => {
  assert.deepEqual(artikelUit(`<script type="application/ld+json">{"@graph":[{"articleBody":"Eerste alinea.\\nTweede &amp; laatste."}]}</script><p>Menu</p>`), [{ s: "p", t: "Eerste alinea." }, { s: "p", t: "Tweede & laatste." }]);
  assert.deepEqual(artikelUit("<main><p>Dit is een gewone zin.</p><p>Delen</p></main>"), [{ s: "p", t: "Dit is een gewone zin." }]);
  assert.deepEqual(artikelUit('<script type="application/ld+json">{kapot</script>'), []); assert.deepEqual(uitSitemap("<urlset><url><loc>javascript:alert(1)</loc></url></urlset>"), []);
  assert.equal(schoon("https://a.nl/x?utm_source=rss&id=2#deel"), "https://a.nl/x?id=2#deel");
});

test("volgen via het gewone webadres, lezen, en elk zijn eigen krant", async () => {
  ok(await call("GET", "/api/nieuws"), 404); ok(await call("PUT", "/api/gebruik", { onderdelen: { nieuws: true } }));
  const nu = Date.now(); items = [{ g: "a", t: "Eerste", d: nu - UUR }, { g: "kort", t: "Betaald", d: nu - 2 * UUR }, { g: "s", t: "Sport", d: nu - 3 * UUR, pad: "sport" }];
  ok(await call("POST", "/api/nieuws/bronnen", { url: `${basis}/leeg` }), 400); assert.equal(db.prepare("SELECT COUNT(*) FROM nieuws_bronnen").pluck().get(), 0, "mislukt laat niets staan");
  ok(await call("POST", "/api/nieuws/bronnen", { url: "file:///etc/passwd" }), 400);
  const { id } = ok(await call("POST", "/api/nieuws/bronnen", { url: basis })); let l = ok(await call("GET", "/api/nieuws"));
  assert.deepEqual([l.totaal, l.bronnen[0].naam, l.bronnen[0].url, l.bronnen[0].nieuw, l.items.map((b: any) => b.titel)], [3, "De Proefkrant", `${basis}/feed`, 3, ["Eerste", "Betaald", "Sport"]]); assert.equal(l.items[0].begin, "Begin van Eerste");
  ok(await call("POST", "/api/nieuws/bronnen", { url: basis }), 400);
  const a = l.items[0].id, k = l.items[1].id, b = ok(await call("GET", `/api/nieuws/${a}`)); assert.equal(b.link, `${basis}/nieuws/a?a=1`);
  assert.deepEqual(ok(await call("POST", `/api/nieuws/${a}/heel`)).tekst, [{ s: "h", t: "Een tussenkop" }, { s: "p", t: LANG }]); ok(await call("POST", `/api/nieuws/${k}/heel`), 400);
  ok(await call("PATCH", `/api/nieuws/${a}`, { gelezen: true, bewaard: true })); assert.equal(ok(await call("GET", "/api/nieuws")).totaal, 2); assert.equal(ok(await call("GET", "/api/nieuws?lijst=alles&q=lange%20zin")).totaal, 1); assert.equal(ok(await call("GET", "/api/nieuws?lijst=bewaard")).items[0].id, a);
  for (const [m, u, x] of [["GET", `/api/nieuws/${a}`], ["PATCH", `/api/nieuws/${a}`, { gelezen: false }], ["POST", `/api/nieuws/${a}/heel`], ["DELETE", `/api/nieuws/bronnen/${id}`]] as const) ok(await call(m, u, x, ander), 404);
  assert.equal(ok(await call("GET", "/api/nieuws", undefined, ander)).totaal, 0);
});

test("ronde: alleen als het tijd is, een storing laat alles staan, en gelezen blijft gelezen", async () => {
  const nu = Date.now(); gevraagd = []; await nieuwsRonde(nu + 60_000); assert.equal(gevraagd.length, 0);
  await nieuwsRonde(nu + UUR); assert.deepEqual([gevraagd.length, gevraagd[0].headers["if-none-match"]], [1, '"v3"']);
  items = [{ g: "n", t: "Nieuwer", d: nu }, ...items]; await nieuwsRonde(nu + 2 * UUR); let l = ok(await call("GET", "/api/nieuws?lijst=alles")); assert.deepEqual([l.totaal, l.items[1].gelezen], [4, true]);
  assert.equal(ok(await call("GET", `/api/nieuws/${l.items[1].id}`)).heel, true, "de hele tekst blijft staan");
  status = 500; items.push({ g: "x", t: "X", d: nu }); await nieuwsRonde(nu + 3 * UUR); l = ok(await call("GET", "/api/nieuws?lijst=alles")); assert.equal(l.totaal, 4); assert.ok(l.bronnen[0].fout); status = 200;
  const r = ok(await call("POST", "/api/nieuws/gelezen", { tot: nu - 1.5 * UUR })); assert.equal(r.aantal, 2); assert.equal(ok(await call("GET", "/api/nieuws")).totaal, 1); assert.equal(ok(await call("POST", "/api/nieuws/ongelezen", { op: r.op })).aantal, 2);
});

test("een deel van een site, een site zonder feed, lijsten overnemen en stoppen", async () => {
  const { id } = db.prepare("SELECT id FROM nieuws_bronnen").get() as any, sleutel = basis.replace("http://", "");
  assert.match((await call("GET", "/api/nieuws/opml")).body, new RegExp(`xmlUrl="${basis}/feed"`));
  ok(await call("DELETE", `/api/nieuws/bronnen/${id}`)); assert.deepEqual(ok(await call("GET", "/api/nieuws?lijst=alles")).items.map((b: any) => b.titel), ["Eerste"], "wat bewaard is blijft");
  ok(await call("POST", "/api/nieuws/bronnen", { url: `${basis}/feed`, alleen: `${sleutel}/sport/` })); assert.deepEqual(ok(await call("GET", "/api/nieuws")).items.map((b: any) => b.titel), ["Sport"]);
  ok(await call("POST", "/api/nieuws/bronnen", { url: `${basis}/sitemap.xml`, naam: "Zonder feed", alleen: `${sleutel}/artikel/` })); const z = ok(await call("GET", "/api/nieuws?q=sitemap")).items; assert.deepEqual([z.length, z[0].begin, z[0].bron], [1, "Waar het over gaat.", "Zonder feed"]);
  assert.deepEqual(ok(await call("POST", "/api/nieuws/opml", { opml: `<opml><body><outline text="Al" xmlUrl="${basis}/feed"/><outline text="Nieuw" xmlUrl="${basis}/feed?2"/><outline text="Fout" xmlUrl="file:///x"/></body></opml>` }, ander)).nieuw, 2);
  assert.equal(ok(await call("GET", "/api/nieuws/bronnen")).bekend.length, 12);
});
