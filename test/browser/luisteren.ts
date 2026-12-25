import http from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { db } from "../../src/db.js";
import { BEKEND } from "../../src/luisteren/nieuws.js";
import { bronnen } from "../../src/luisteren/podcasts.js";
import { servers } from "../../src/luisteren/radio.js";
import { spotifyAdres } from "../../src/luisteren/spotifyapi.js";
import { nepSpotify } from "../helpers/spotify.js";
import { lokaalVoorTests } from "../../src/veiligophalen.js";

/** Een nagebootste wereld om naar te luisteren: podcasts met echt geluid (een zachte toon) en de zoekdienst. */
const TOON = (() => { const n = 8000 * 90, b = Buffer.alloc(44 + n, 128); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); return b; })();
const NAMEN = ["De Ochtend van Morgen", "Tuin & Zo", "Verhalen uit de Polder", "Sterrenkijkers", "Het Grote Gesprek", "Fietsen met Wind Mee", "Keukengeheimen"];
const ZENDERS = ["Radio Polder", "Klassiek 24", "Jazz aan Zee", "Nieuwsradio", "Radio Tulp", "Dansvloer FM", "Kustradio", "Radio Noord"];

const PLAAT = await sharp({ create: { width: 800, height: 450, channels: 3, background: "#7fa7a0" } }).png().toBuffer();
const KOPPEN = ["Nieuwe brug over de rivier gaat volgende week open", "Zonnig weekend op komst, maandag kans op regen", "Museum toont schilderijen die jaren in de kelder stonden", "Trein rijdt vaker tussen de grote steden", "Dorp bouwt samen een speeltuin", "Onderzoekers vinden onbekende vlinder"];

/** Echte MP3-blokjes van 26 ms stilte, zoals een zender ze stuurt: eerst een voorraad, daarna in de maat (hier vier keer zo snel). */
const STIL = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0xc4]), Buffer.alloc(413)]);
function zendUit(res: http.ServerResponse) {
  res.writeHead(200, { "content-type": "audio/mpeg" }).write(Buffer.concat([Buffer.alloc(100, 7), ...Array(1500).fill(STIL)]));
  const t = setInterval(() => res.write(Buffer.concat(Array(38).fill(STIL))), 250); res.on("close", () => clearInterval(t));
}
export async function luisterProef(app: FastifyInstance) {
  let basis = "";
  const feed = (n: number) => `<rss><channel><title>${NAMEN[n].replace("&", "&amp;")}</title><itunes:author>Omroep Proef</itunes:author><itunes:image href="https://beeld.test/${n}.svg"/><description>Elke week een nieuw verhaal over ${NAMEN[n].replace("&", "&amp;").toLowerCase()}, met gasten die er alles van weten.</description>${Array.from({ length: 24 }, (_, i) => `<item><guid>${n}-${i}</guid><title>${["Waarom de zee zout is", "Een dag zonder klok", "De laatste vuurtorenwachter", "Hoe je beter slaapt"][i % 4]} (${24 - i})</title><pubDate>${new Date(Date.now() - (n + i * 7 + 0.2) * 864e5).toUTCString()}</pubDate><itunes:duration>90</itunes:duration><description><![CDATA[<p>In deze aflevering praten we verder over de vraag van vorige week.</p><p>00:10 Begin<br>00:40 Het gesprek</p><p>Meer op https://omroep.test/verhalen.</p>]]></description><enclosure url="${basis}/${n}-${i}.wav" type="audio/wav" length="${TOON.length}"/><podcast:chapters url="${basis}/hoofd.json" type="application/json"/></item>`).join("")}</channel></rss>`;
  const site = http.createServer((req, res) => {
    const u = req.url!, n = Number(/^\/feed\/(\d)/.exec(u)?.[1]);
    if (u.startsWith("/feed/")) return res.writeHead(200, { "content-type": "application/rss+xml" }).end(feed(n));
    if (u.startsWith("/krant/")) return res.writeHead(200, { "content-type": "application/rss+xml" }).end(`<rss><channel><title>Krant</title>${Array.from({ length: 12 }, (_, i) => `<item><guid>${u}-${i}</guid><title>${KOPPEN[(i + u.length + Number(u.slice(7))) % 6]}</title><link>${basis}/artikel/${i}</link><pubDate>${new Date(Date.now() - (i * 50 + Number(u.slice(7)) * 7 + 3) * 6e4).toUTCString()}</pubDate><description>&lt;p&gt;Het begin van het bericht, zoals de site het meestuurt.&lt;/p&gt;</description><enclosure url="https://beeld.test/${i % 7}.svg" type="image/svg+xml"/></item>`).join("")}</channel></rss>`);
    if (u.startsWith("/artikel/")) return res.writeHead(200, { "content-type": "text/html" }).end(`<html><article>${"<p>Dit is het hele verhaal, dat alleen op de site zelf staat. Er komt nog veel meer achteraan.</p>".repeat(6)}</article></html>`);
    // Een pagina om te bewaren (later lezen), met een plaatje dat je cloud zelf ophaalt.
    if (u.startsWith("/lang/")) return res.writeHead(200, { "content-type": "text/html" }).end(`<html><head><title>Verhaal ${u.slice(6)}: ${KOPPEN[Number(u.slice(6)) % 6]}</title><meta property="og:image" content="/plaat.png"></head><body><article>${"<p>Aan de rand van het dorp staat een oude molen, die elke zaterdag nog draait. De molenaar vertelt graag hoe dat werkt.</p>".repeat(60)}</article></body></html>`);
    if (u === "/plaat.png") return res.writeHead(200, { "content-type": "image/png" }).end(PLAAT);
    if (u.startsWith("/json/stations")) return res.end(JSON.stringify(ZENDERS.filter((z) => z.toLowerCase().includes((new URL(u, basis).searchParams.get("name") ?? "").toLowerCase())).map((name) => ({ name, url_resolved: `https://stroom.test/${ZENDERS.indexOf(name)}`, favicon: `https://beeld.test/${ZENDERS.indexOf(name)}.svg`, countrycode: "NL", tags: "pop,news" }))));
    if (u === "/live.mp3") return zendUit(res);
    if (u === "/hoofd.json") return res.end(JSON.stringify({ chapters: [{ startTime: 0, title: "Begin" }, { startTime: 20, title: "Reclame" }, { startTime: 40, title: "Het gesprek" }] }));
    if (u === "/lijst") return res.end(JSON.stringify({ feed: { results: NAMEN.map((_, i) => ({ id: String(i) })) } }));
    if (u.startsWith("/zoek")) return res.end(JSON.stringify({ results: NAMEN.map((naam, i) => ({ collectionId: i, feedUrl: `${basis}/feed/${i}`, collectionName: naam, artistName: "Omroep Proef", artworkUrl600: `https://beeld.test/${i}.svg`, primaryGenreName: "Samenleving" })) }));
    if (u.endsWith(".wav")) { const r = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? ""), van = Number(r?.[1] ?? 0), tot = r?.[2] ? Number(r[2]) : TOON.length - 1; return res.writeHead(r ? 206 : 200, { "content-type": "audio/wav", "content-length": tot - van + 1, ...(r ? { "content-range": `bytes ${van}-${tot}/${TOON.length}` } : {}) }).end(TOON.subarray(van, tot + 1)); }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); site.unref(); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  bronnen.zoek = bronnen.opzoek = `${basis}/zoek`; bronnen.lijst = `${basis}/lijst`;
  servers.lijst = [basis]; BEKEND.forEach((b, i) => { b.url = `${basis}/krant/${i}`; delete b.alleen; });
  const nep = await nepSpotify(); Object.assign(spotifyAdres, { api: `${nep.basis}/v1`, inlog: nep.basis });
  nep.lijsten = [["Zomeravond", 34], ["Hardlopen", 21], ["Oude hits", 12]].map(([naam, n], i) => ({ id: `Lijst${i}`, naam: String(naam), van: "ik", snap: "a", nummers: Array.from({ length: Number(n) }, (_, x) => `Lied ${x + 1}`) })); nep.bieb = { tracks: ["Mooi lied", "Nog een lied"], shows: [NAMEN[0]], artists: ["Band"] }; nep.geluisterd = ["Mooi lied"];
  // Alleen de tests van dit pakket halen iets van deze computer zelf op.
  app.post("/__test/luisteren", async () => { lokaalVoorTests(true); return { basis, spotify: nep.basis }; });
  app.post<{ Body: { url: string } }>("/__test/spotify", async (req) => ({ pad: nep.toestaan(req.body.url) }));
  app.get("/__test/podcaststand", async () => db.prepare("SELECT plek, klaar FROM podcast_stand ORDER BY gewijzigd DESC").all());
}
