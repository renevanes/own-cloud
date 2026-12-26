import http from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { spotifyAdres } from "../../src/luisteren/spotifyapi.js";
import { nepSpotify } from "../helpers/spotify.js";
import { lokaalVoorTests } from "../../src/veiligophalen.js";

const PLAAT = await sharp({ create: { width: 800, height: 450, channels: 3, background: "#7fa7a0" } }).png().toBuffer();
const KOPPEN = ["Nieuwe brug over de rivier gaat volgende week open", "Zonnig weekend op komst, maandag kans op regen", "Museum toont schilderijen die jaren in de kelder stonden", "Trein rijdt vaker tussen de grote steden", "Dorp bouwt samen een speeltuin", "Onderzoekers vinden onbekende vlinder"];

/** Een nagebootste website om pagina's van te bewaren, en een nagebootste Spotify. */
export async function luisterProef(app: FastifyInstance) {
  let basis = "";
  const site = http.createServer((req, res) => {
    const u = req.url!;
    // Een pagina om te bewaren (later lezen), met een plaatje dat je cloud zelf ophaalt.
    if (u.startsWith("/lang/")) return res.writeHead(200, { "content-type": "text/html" }).end(`<html><head><title>Verhaal ${u.slice(6)}: ${KOPPEN[Number(u.slice(6)) % 6]}</title><meta property="og:image" content="/plaat.png"></head><body><article>${"<p>Aan de rand van het dorp staat een oude molen, die elke zaterdag nog draait. De molenaar vertelt graag hoe dat werkt.</p>".repeat(60)}</article></body></html>`);
    if (u === "/plaat.png") return res.writeHead(200, { "content-type": "image/png" }).end(PLAAT);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); site.unref(); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  const nep = await nepSpotify(); Object.assign(spotifyAdres, { api: `${nep.basis}/v1`, inlog: nep.basis });
  nep.lijsten = [["Zomeravond", 34], ["Hardlopen", 21], ["Oude hits", 12]].map(([naam, n], i) => ({ id: `Lijst${i}`, naam: String(naam), van: "ik", snap: "a", nummers: Array.from({ length: Number(n) }, (_, x) => `Lied ${x + 1}`) })); nep.bieb = { tracks: ["Mooi lied", "Nog een lied"], shows: ["De Ochtend van Morgen"], artists: ["Band"] }; nep.geluisterd = ["Mooi lied"];
  // Alleen de tests van dit pakket halen iets van deze computer zelf op.
  app.post("/__test/luisteren", async () => { lokaalVoorTests(true); return { basis, spotify: nep.basis }; });
  app.post<{ Body: { url: string } }>("/__test/spotify", async (req) => ({ pad: nep.toestaan(req.body.url) }));
}
