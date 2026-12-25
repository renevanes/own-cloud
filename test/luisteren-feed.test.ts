import { test } from "node:test";
import assert from "node:assert/strict";
import { datum, duur, feedsOpPagina, leesFeed, leesOpml, maakOpml } from "../src/luisteren/feed.js";
import { isReclame, leesHoofdstukken, overslaan } from "../src/luisteren/reclame.js";
import { blokken, lees, platteTekst, tekens } from "../src/luisteren/tekst.js";

const A = "https://feed.example/rss", rss = (binnen: string) => `<?xml version="1.0"?><rss version="2.0"><channel>${binnen}</channel></rss>`;
const GELUID = '<enclosure url="https://x.example/a.mp3"/>';

test("een podcastfeed: namen, tekst, duur, datum en geluid", () => {
  const f = leesFeed(rss(`<title>De Test Podcast</title><itunes:author>Rene &amp; Co</itunes:author><link>https://example.org/</link><image><url>https://example.org/klein.jpg</url><title>x</title><link>https://fout.example/</link></image>
    <itunes:image href="https://example.org/groot.jpg"/><description><![CDATA[<p>Elke week een gesprek.</p><p>Met &amp; zonder gasten &ndash; altijd leuk.</p>]]></description>
    <item><title><![CDATA[Aflevering 2: Over <HTML>]]></title><guid isPermaLink="false">ep-2</guid><pubDate>Tue, 07 Oct 2025 06:00:00 +0200</pubDate><description>Kort</description>
      <content:encoded><![CDATA[<p>Een veel langere beschrijving</p><ul><li>een</li><li>twee</li></ul><script>slecht()</script>]]></content:encoded>
      <enclosure url="https://cdn.example.org/ep2.mp3" length="12345678" type="audio/mpeg"/><itunes:duration>1:02:03</itunes:duration><itunes:image href="https://example.org/ep2.jpg"/><podcast:chapters url="/ep2.json" type="application/json+chapters"/></item>
    <item><title>Zonder geluid</title></item>
    <item><title>Aflevering 1</title><enclosure url="http://cdn.example.org/ep1.mp3" type="audio/mpeg"/><itunes:duration>3723</itunes:duration><pubDate>Mon, 6 Oct 2025 10:00:00 GMT</pubDate></item>
    <item><title>Aflevering 0</title><media:content url="https://cdn.example.org/ep0.mp3" type="audio/mpeg"/><itunes:duration>45:30</itunes:duration><pubDate>2025-10-01T10:00:00Z</pubDate></item>`), A, 100);
  assert.deepEqual([f.titel, f.maker, f.beeld, f.link], ["De Test Podcast", "Rene & Co", "https://example.org/groot.jpg", "https://example.org/"]);
  assert.equal(f.tekst, "Elke week een gesprek.\n\nMet & zonder gasten – altijd leuk.");
  const [e2, e1, e0] = f.stukken.filter((s) => s.geluid);
  assert.deepEqual([e2.titel, e2.guid, e2.geluid, e2.grootte, e2.type, e2.duur, e2.beeld, e2.hoofdstukken], ["Aflevering 2: Over <HTML>", "ep-2", "https://cdn.example.org/ep2.mp3", 12345678, "audio/mpeg", 3723, "https://example.org/ep2.jpg", "https://feed.example/ep2.json"]);
  assert.equal(platteTekst(e2.html, 1000), "Een veel langere beschrijving\n• een\n• twee"); assert.equal(e2.datum, Date.UTC(2025, 9, 7, 4));
  assert.deepEqual([e1.guid, e1.duur, e1.datum], ["https://cdn.example.org/ep1.mp3", 3723, Date.UTC(2025, 9, 6, 10)]); assert.deepEqual([e0.geluid, e0.duur], ["https://cdn.example.org/ep0.mp3", 2730]);
});

test("tekens, tekensets en vreemde feeds", () => {
  const f = leesFeed(rss(`<title>Caf&amp;eacute; Weekend</title><item><title>Oekra&amp;iuml;ense slagkracht | Ol&amp;eacute;</title><description>met &amp;#233;&amp;#xE9;n stap &amp;onbekend; blijft</description>${GELUID}</item>`), A, 10);
  assert.deepEqual([f.titel, f.stukken[0].titel, platteTekst(f.stukken[0].html, 200)], ["Café Weekend", "Oekraïense slagkracht | Olé", "met één stap &onbekend; blijft"]);
  assert.equal(tekens("AT&T"), "AT&T"); assert.equal(tekens("Tom &Jerry"), "Tom &Jerry");
  const latijn = Buffer.from('<?xml version="1.0" encoding="iso-8859-1"?><t>Café</t>', "latin1"); assert.match(lees(latijn, "text/xml"), /Café/);
  assert.match(lees(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<t>Bóm</t>", "utf16le")]), ""), /Bóm/);
  // Eigen entiteiten worden nooit uitgevouwen.
  assert.equal(leesFeed(`<!DOCTYPE rss [<!ENTITY a "aaaa">]>${rss(`<title>&a;</title><item>${GELUID}</item>`)}`, A, 5).titel, "&a;");
  assert.throws(() => leesFeed("<html><body>hoi</body></html>", A, 10), /geen feed/);
  // Een kapotte of vijandige feed mag niet blijven hangen.
  for (const x of [rss("<item>".repeat(50_000)), rss(`<item><title>${"<![CDATA[".repeat(50_000)}`), rss(`<item><description>${"<p ".repeat(100_000)}</description></item>`)]) { const t = Date.now(); leesFeed(x, A, 50); blokken(x); assert.ok(Date.now() - t < 1500, `${Date.now() - t} ms`); }
});

test("Atom van een nieuwssite, met plaatje en tekst als blokken", () => {
  const f = leesFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Site</title><entry><id>1</id><title>Bericht</title><link rel="alternate" href="/a"/><updated>2026-01-02T03:04:05Z</updated><author><name>Jan</name></author>
    <content type="html">&lt;h2&gt;Kop&lt;/h2&gt;&lt;p&gt;Tekst &amp;amp; meer&lt;/p&gt;&lt;img src="/p.jpg"&gt;&lt;blockquote&gt;&lt;p&gt;Citaat&lt;/p&gt;&lt;/blockquote&gt;</content></entry></feed>`, A, 10), s = f.stukken[0];
  assert.deepEqual([f.titel, s.titel, s.link, s.maker, s.beeld, s.geluid], ["Site", "Bericht", "https://feed.example/a", "Jan", "https://feed.example/p.jpg", ""]);
  assert.deepEqual(blokken(s.html), [{ s: "h", t: "Kop" }, { s: "p", t: "Tekst & meer" }, { s: "q", t: "Citaat" }]);
});

test("duur, datums, feeds op een pagina en lijsten met abonnementen", () => {
  assert.deepEqual(["45:30", "1:02:03", "x", ""].map(duur), [2730, 3723, 0, 0]); assert.equal(datum("Wo, 7 okt 2025 10:00:00 +0200"), Date.UTC(2025, 9, 7, 8)); assert.equal(datum("onzin"), 0);
  assert.deepEqual(feedsOpPagina('<link rel="alternate" type="application/rss+xml" title="Nieuws" href="/rss"><link rel="alternate" type="application/rss+xml" title="Comments" href="/c">', "https://site.example/x"), ["https://site.example/rss"]);
  const lijst = [{ titel: 'A & "B" <c>', feed: "https://a.example/f?x=1&y=2" }]; assert.deepEqual(leesOpml(maakOpml("Podcasts", lijst)), lijst); assert.throws(() => leesOpml("<html>"));
});

test("reclame aan de titel van een hoofdstuk", () => {
  for (const t of ["Reclame", "Advertentie", "Reclameblok 2", "Sponsor: Bol", "Gesponsorde inhoud", "Ad", "Ads", "ad break", "Ad 2", "Midroll", "Pre-roll", "Advertisement", "Onze sponsors", "COMMERCIAL", "Promo", "Een woord van onze sponsor", "Brought to you by Acme", "Commerciële onderbreking", "Sponsor - Coolblue en meer", "Reclame (2)", "Thanks to our sponsors", "Ads: Squarespace", "Reclame — Albert Heijn"]) assert.ok(isReclame(t), t);
  for (const t of ["Ad Melkert over de PvdA", "Adverbia in het Nederlands", "Inleiding", "Bad Bunny", "Ads in de krant van toen", "", "Commercial real estate in 2026", "De toekomst van advertising", "Sponsoring in de sport", "Reclame in de jaren 80", "Gesprek met de reclamecodecommissie", "Een advertentie in de krant", "Promotie van het team", "Sponsor-deal Ajax besproken", "Ad (Melkert) over de PvdA", "Promo - nieuwe single van Goldband", "Waarom wij geen sponsor", "Ads van vroeger"]) assert.ok(!isReclame(t), `geen reclame: ${t}`);
});

test("welke stukken je overslaat", () => {
  const h = leesHoofdstukken(JSON.stringify({ chapters: [{ startTime: 0, title: "Intro" }, { startTime: 60.5, title: "Reclame" }, { startTime: 120, title: "Sponsor" }, { startTime: 180, title: "Het gesprek" }, { startTime: 1500, endTime: 1560, title: "Advertentie" }, { startTime: 1560, title: "Afsluiting" }, { startTime: 1700, title: "Ads" }] }));
  const k = { reclame: true, begin: 0, eind: 0 }, van = (d: number, x = k, hs = h) => overslaan(hs, d, x).map((s) => [s.van, s.tot]);
  assert.deepEqual(van(1800), [[60.5, 180], [1500, 1560], [1700, 1800]]); assert.equal(van(0).length, 2, "lengte onbekend: het laatste hoofdstuk niet");
  assert.deepEqual(van(1800, { reclame: false, begin: 30, eind: 45 }), [[0, 30], [1755, 1800]]); assert.deepEqual(van(50, { reclame: true, begin: 30, eind: 45 }, []), [], "korte aflevering blijft heel");
  assert.deepEqual(van(900, k, leesHoofdstukken('{"chapters":[{"startTime":0,"title":"Advertorial"}]}')), [], "vooral reclame: niets overslaan");
  assert.deepEqual(van(600, k, leesHoofdstukken('{"chapters":[{"startTime":300,"title":"Verder"},{"startTime":100,"title":"Reclame"},{"startTime":130,"title":"plaatje","toc":false},{"startTime":-5,"title":"Ad"},{"title":"Ads"}]}')), [[100, 300]]);
  assert.deepEqual(leesHoofdstukken("geen json"), []); assert.deepEqual(leesHoofdstukken("{}"), []);
});
