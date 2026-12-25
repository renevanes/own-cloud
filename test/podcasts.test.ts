import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-podcasts-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "pod.test"; process.env.MAIL_FROM = "owner@pod.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { getUser } = await import("../src/users.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { bronnen, podcastRonde } = await import("../src/luisteren/podcasts.js");
const UUR = 36e5, GELUID = Buffer.alloc(5000, 7);
let app: Awaited<ReturnType<typeof buildApp>>, token: string, ander: string, site: http.Server, basis: string, status = 200, gevraagd: http.IncomingMessage[] = [], items: { g: string; t: string; d: number }[] = [];
const call = (method: string, url: string, payload?: unknown, t = token, headers = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const feed = () => `<rss><channel><title>De Test</title><itunes:image href="${basis}/p.jpg"/>${items.map((i) => `<item><guid>${i.g}</guid><title>${i.t}</title><pubDate>${new Date(i.d).toUTCString()}</pubDate><description>Over ${i.t}</description><itunes:duration>10:00</itunes:duration><enclosure url="${basis}/${i.g}.mp3" type="audio/mpeg" length="5000"/><podcast:chapters url="${basis}/hoofd.json" type="application/json"/></item>`).join("")}</channel></rss>`;

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); lokaalVoorTests(true);
  ander = createToken(getUser(ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id)!);
  site = http.createServer((req, res) => {
    gevraagd.push(req); const u = req.url!;
    if (u === "/feed") return req.headers["if-none-match"] === `"v${items.length}"` && status === 200 ? res.writeHead(304).end() : res.writeHead(status, { "content-type": "application/rss+xml", etag: `"v${items.length}"` }).end(feed());
    if (u.endsWith(".mp3")) { const r = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? ""); if (!r) return res.writeHead(200, { "content-type": "audio/mpeg", "content-length": GELUID.length }).end(GELUID);
      const van = Number(r[1]), tot = r[2] ? Number(r[2]) : GELUID.length - 1; return res.writeHead(206, { "content-type": "audio/mpeg", "content-range": `bytes ${van}-${tot}/${GELUID.length}`, "content-length": tot - van + 1 }).end(GELUID.subarray(van, tot + 1)); }
    if (u === "/hoofd.json") return res.end(JSON.stringify({ chapters: [{ startTime: 0, title: "Begin" }, { startTime: 100, title: "Reclame" }, { startTime: 160, title: "Verder" }] }));
    if (u.startsWith("/zoek")) return res.end(JSON.stringify({ results: [{ feedUrl: `${basis}/feed`, collectionName: "De Test", artistName: "Maker" }, { collectionName: "Zonder feed" }] }));
    res.writeHead(200, { "content-type": "text/html" }).end("<html>geen feed");
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`; bronnen.zoek = `${basis}/zoek`;
});
after(async () => { site.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("staat uit tot je hem aanzet", async () => {
  ok(await call("GET", "/api/podcasts"), 404); ok(await call("PUT", "/api/gebruik", { onderdelen: { podcasts: true } }));
  assert.deepEqual(ok(await call("GET", "/api/podcasts")).podcasts, []); assert.equal((await app.inject({ method: "GET", url: "/api/podcasts" })).statusCode, 401);
});

test("zoeken, volgen, verdergaan waar je was, en elk zijn eigen lijst", async () => {
  const nu = Date.now(); items = [{ g: "a", t: "Een", d: nu - 60 * 24 * UUR }];
  assert.deepEqual(ok(await call("GET", "/api/podcasts/zoeken?q=test%20%26")).items.map((i: any) => [i.titel, i.gevolgd]), [["De Test", false]]); assert.match(gevraagd.at(-1)!.url!, /term=test%20%26$/);
  ok(await call("POST", "/api/podcasts", { feed: `${basis}/pagina` }), 400); assert.equal(db.prepare("SELECT COUNT(*) FROM podcasts").pluck().get(), 0, "mislukt laat niets staan");
  const { id } = ok(await call("POST", "/api/podcasts", { feed: `${basis}/feed` })); assert.equal(ok(await call("POST", "/api/podcasts", { feed: `${basis}/feed` })).id, id);
  assert.equal(ok(await call("GET", "/api/podcasts/zoeken?q=test")).items[0].gevolgd, true);
  const p = ok(await call("GET", `/api/podcasts/${id}`)); assert.deepEqual([p.podcast.titel, p.totaal, p.items[0].titel, p.items[0].duur], ["De Test", 1, "Een", 600]);
  const a = p.items[0].id, d = ok(await call("GET", `/api/podcasts/aflevering/${a}`)); assert.deepEqual([d.tekst, d.over, d.snelheid, d.daarna], ["Over Een", [{ van: 100, tot: 160, waarom: "reclame" }], 1, null]);
  ok(await call("PUT", `/api/podcasts/aflevering/${a}/stand`, { plek: 321.4, duur: 612 })); const o = ok(await call("GET", "/api/podcasts")); assert.deepEqual([o.verder[0].plek, o.verder[0].duur, o.nieuw.length], [321, 612, 0]);
  for (const u of [`/api/podcasts/${id}`, `/api/podcasts/aflevering/${a}`, `/api/podcasts/aflevering/${a}/geluid`]) ok(await call("GET", u, undefined, ander), 404);
  ok(await call("PUT", `/api/podcasts/aflevering/${a}/stand`, { plek: 1 }, ander), 404); assert.deepEqual(ok(await call("PUT", "/api/podcasts/hierna", { ids: [a] }, ander)).hierna, []);
});

test("nieuwe afleveringen komen vanzelf, met een melding als je dat wilt", async () => {
  const nu = Date.now(), { id } = db.prepare("SELECT id FROM podcasts").get() as any; ok(await call("PATCH", `/api/podcasts/${id}`, { melding: true, snelheid: 1.5, begin: 20 }));
  gevraagd = []; await podcastRonde(nu + UUR / 2); assert.equal(gevraagd.length, 0, "nog niet aan de beurt");
  await podcastRonde(nu + 4 * UUR); assert.deepEqual([gevraagd.length, gevraagd[0].headers["if-none-match"]], [1, '"v1"']);
  items.unshift({ g: "b", t: "Twee", d: nu - UUR }, { g: "c", t: "Drie", d: nu - 2 * UUR }); await podcastRonde(nu + 8 * UUR);
  const o = ok(await call("GET", "/api/podcasts")); assert.deepEqual([o.nieuw.map((x: any) => x.titel), o.podcasts[0].nieuw], [["Twee", "Drie"], 2]);
  const m = db.prepare("SELECT titel, tekst, link FROM meldingen").all() as any[]; assert.deepEqual([m.length, m[0].titel, m[0].tekst, m[0].link], [1, "De Test", "Twee", `deel/podcasts/a${o.nieuw[0].id}`]);
  // Daarna: eerst je wachtrij, dan dezelfde podcast op volgorde, en niets als je dat kiest.
  const [twee, drie] = o.nieuw, een = o.verder[0], daarna = async (i: any) => ok(await call("GET", `/api/podcasts/aflevering/${i.id}`)).daarna?.titel;
  assert.deepEqual([await daarna(een), await daarna(drie)], ["Drie", "Twee"]); ok(await call("PUT", "/api/podcasts/hierna", { ids: [twee.id, twee.id, 99999] })); assert.equal(await daarna(een), "Twee");
  assert.equal(ok(await call("GET", `/api/podcasts/aflevering/${twee.id}`)).snelheid, 1.5); assert.deepEqual(ok(await call("GET", `/api/podcasts/aflevering/${twee.id}`)).over[0], { van: 0, tot: 20, waarom: "begin" });
  ok(await call("PUT", `/api/podcasts/aflevering/${twee.id}/stand`, { klaar: true })); assert.equal(ok(await call("GET", "/api/podcasts")).hierna.length, 0); ok(await call("PUT", "/api/podcasts/keuzes", { na: "stop" })); assert.equal(await daarna(een), undefined);
  ok(await call("PUT", "/api/podcasts/keuzes", { na: "iets" }), 400);
  // Uit de feed verdwenen: weg, behalve waar je naar luisterde. Een storing laat alles staan.
  items = [{ g: "d", t: "Vier", d: nu }]; await podcastRonde(nu + 12 * UUR); assert.deepEqual(ok(await call("GET", `/api/podcasts/${id}`)).items.map((x: any) => x.titel), ["Vier", "Twee", "Een"]);
  status = 500; await podcastRonde(nu + 16 * UUR); status = 200; const p = ok(await call("GET", `/api/podcasts/${id}`)); assert.deepEqual([p.totaal, p.podcast.fout], [3, "Deze podcast is nu niet op te halen"]);
});

test("misschien gemist: gehoord of terugzetten, en alleen als je dat wilt", async () => {
  const p = ok(await call("GET", "/api/podcasts")).podcasts[0], [a, b, c] = ok(await call("GET", `/api/podcasts/${p.id}`)).items, stand = (id: number, body: unknown) => call("PUT", `/api/podcasts/aflevering/${id}/stand`, body), lijst = async () => ok(await call("GET", "/api/podcasts")).gemist.map((x: any) => [x.id, x.wakker]);
  for (const x of [a, b, c]) ok(await stand(x.id, { klaar: true, gemist: x === c ? 0 : 61.4 })); assert.equal((await lijst()).length, 3);
  ok(await call("POST", "/api/podcasts/gemist", { ids: [a.id], gehoord: true })); assert.equal(ok(await call("GET", `/api/podcasts/aflevering/${a.id}`)).klaar, true);
  ok(await call("POST", "/api/podcasts/gemist", { ids: [b.id, c.id], gehoord: false })); const B = ok(await call("GET", `/api/podcasts/aflevering/${b.id}`)); assert.deepEqual([B.klaar, B.plek], [false, 61]); assert.deepEqual(await lijst(), []);
  // Verder luisteren haalt de vraag weg, en uitgezet vragen we niets.
  ok(await stand(b.id, { klaar: true, gemist: 5 })); ok(await stand(b.id, { plek: 9, duur: 90 })); assert.deepEqual(await lijst(), []);
  ok(await call("PUT", "/api/podcasts/keuzes", { gemist: false })); ok(await stand(b.id, { klaar: true, gemist: 5 })); assert.deepEqual(await lijst(), []); ok(await call("PUT", "/api/podcasts/keuzes", { gemist: true })); for (const x of [a, b, c]) ok(await stand(x.id, {}));
});
test("geluid via je cloud, ook een stuk ervan", async () => {
  const a = db.prepare("SELECT id FROM podcast_afleveringen WHERE guid = 'a'").pluck().get();
  const heel = await call("GET", `/api/podcasts/aflevering/${a}/geluid`); assert.deepEqual([heel.statusCode, heel.headers["content-type"], heel.rawPayload.length], [200, "audio/mpeg", 5000]);
  const stuk = await call("GET", `/api/podcasts/aflevering/${a}/geluid`, undefined, token, { range: "bytes=100-199" }); assert.deepEqual([stuk.statusCode, stuk.headers["content-range"], stuk.rawPayload.length], [206, "bytes 100-199/5000", 100]);
  db.prepare("UPDATE podcast_afleveringen SET url = ? WHERE id = ?").run(`${basis}/pagina`, a); ok(await call("GET", `/api/podcasts/aflevering/${a}/geluid`), 502);
});

test("abonnementen meenemen en overnemen, en uitzetten bewaart alles", async () => {
  const opml = (await call("GET", "/api/podcasts/opml")).body; assert.match(opml, /xmlUrl="http:\/\/127/);
  assert.deepEqual(ok(await call("POST", "/api/podcasts/opml", { opml })), { gevonden: 1, nieuw: 0 }); assert.deepEqual(ok(await call("POST", "/api/podcasts/opml", { opml }, ander)), { gevonden: 1, nieuw: 1 }); ok(await call("POST", "/api/podcasts/opml", { opml: "<html>" }), 400);
  ok(await call("PUT", "/api/gebruik", { onderdelen: { podcasts: false } })); ok(await call("GET", "/api/podcasts"), 404); ok(await call("PUT", "/api/gebruik", { onderdelen: { podcasts: true } })); assert.equal(ok(await call("GET", "/api/podcasts")).podcasts.length, 1);
});
