// De plaatjes van de apps bij Meer (web/features/meer.js): van elke app één of twee schermen op een telefoon, met verzonnen gegevens.
//   node scripts/appbeelden.mjs            alle apps
//   node scripts/appbeelden.mjs later-lezen chat
// Draai het na een zichtbare wijziging aan zo'n scherm. Er start een eigen proefserver; er komt niets uit een echte cloud.
// De plaatjes komen in web/beelden/apps/. De lijst staat in web/shared/appbeelden.js.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import { crc32 } from "node:zlib";
import sharp from "sharp";

process.env.TZ = "Europe/Amsterdam";
const { chromium } = createRequire(import.meta.url)("@playwright/test");
const poort = await new Promise((klaar) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => klaar(port)); }); });
const server = spawn(process.execPath, ["--import", "tsx", "test/browser/server.ts"], { env: { ...process.env, BROWSER_POORT: String(poort), EIGEN_BROWSER: process.env.EIGEN_BROWSER ?? "/usr/bin/google-chrome" }, stdio: ["ignore", "ignore", "inherit"] });
const VAST = ["/opt/pw-browsers/chromium", "/usr/local/bin/google-chrome", "/usr/bin/google-chrome"].find((p) => fs.existsSync(p));
const B = `http://127.0.0.1:${poort}`, UUR = 3_600_000, KLUIS = "paarse-olifant-fietst-42";
const KLUISDEEL = new Set(["stamgegevens", "formulieren", "id-kopie", "wachtwoorden", "authenticator", "checkin", "reisverzoek"]);
const BASIS = ["vandaag", "mail", "agenda", "fotos", "bestanden", "taken", "notities", "assistent", "contacten", "kluis"];
const ADRES = { vandaag: "#vandaag", mail: "#mail", agenda: "#agenda", fotos: "#fotos", bestanden: "#bestanden", taken: "#taken", notities: "#notities", assistent: "#assistent", contacten: "#contacten", kluis: "/kluis/", thuis: "#thuis", werk: "#werk", rooster: "#deel/rooster/plan" };
const kies = process.argv.slice(2);
const map = (id, n) => `web/beelden/apps/${id}-${n}.webp`;

const pdf = (titel) => {
  const veilig = titel.replace(/[()\\]/g, " ");
  const inhoud = `BT /F1 22 Tf 50 720 Td (${veilig}) Tj 0 -32 Td /F1 12 Tf (Voorbeeld voor de winkel van Eigen Cloud.) Tj ET`;
  const objs = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${inhoud.length} >> stream\n${inhoud}\nendstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let body = "%PDF-1.4\n"; const offsets = [0];
  for (const o of objs) { offsets.push(Buffer.byteLength(body)); body += o; }
  const xref = Buffer.byteLength(body);
  body += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body);
};

/** Een klein zip-bestand, genoeg voor een echt epub. */
function zipVan(delen) {
  const stukken = [], centraal = []; let plek = 0;
  for (const [naam, data, hoe] of delen) {
    const naamBuf = Buffer.from(naam), inhoud = Buffer.isBuffer(data) ? data : Buffer.from(data), crc = crc32(inhoud) >>> 0;
    const kop = Buffer.alloc(30); kop.writeUInt32LE(0x04034b50, 0); kop.writeUInt16LE(20, 4); kop.writeUInt16LE(hoe, 8); kop.writeUInt32LE(crc, 14); kop.writeUInt32LE(inhoud.length, 18); kop.writeUInt32LE(inhoud.length, 22); kop.writeUInt16LE(naamBuf.length, 26);
    stukken.push(kop, naamBuf, inhoud);
    const mid = Buffer.alloc(46); mid.writeUInt32LE(0x02014b50, 0); mid.writeUInt16LE(20, 4); mid.writeUInt16LE(20, 6); mid.writeUInt16LE(hoe, 10); mid.writeUInt32LE(crc, 16); mid.writeUInt32LE(inhoud.length, 20); mid.writeUInt32LE(inhoud.length, 24); mid.writeUInt16LE(naamBuf.length, 28); mid.writeUInt32LE(plek, 42);
    centraal.push(mid, naamBuf); plek += 30 + naamBuf.length + inhoud.length;
  }
  const staart = Buffer.concat(centraal), eind = Buffer.alloc(22); eind.writeUInt32LE(0x06054b50, 0); eind.writeUInt16LE(delen.length, 8); eind.writeUInt16LE(delen.length, 10); eind.writeUInt32LE(staart.length, 12); eind.writeUInt32LE(plek, 16);
  return Buffer.concat([...stukken, staart, eind]);
}
function epubVan(titel, maker) {
  const h = (n, t) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${t}</title></head><body><h2>${t}</h2><p>De boot lag stil in de haven. Anna keek naar het water en telde de meeuwen.</p><p>Niemand wist wanneer de wind zou draaien. In de verte luidde een klok.</p></body></html>`;
  return zipVan([
    ["mimetype", "application/epub+zip", 0],
    ["META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/boek.opf"/></rootfiles></container>', 0],
    ["OEBPS/boek.opf", `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>${titel}</dc:title><dc:creator>${maker}</dc:creator><dc:language>nl</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="h1" href="h1.xhtml" media-type="application/xhtml+xml"/><item id="h2" href="h2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="h1"/><itemref idref="h2"/></spine></package>`, 0],
    ["OEBPS/nav.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="h1.xhtml">Vertrek</a></li><li><a href="h2.xhtml">Onderweg</a></li></ol></nav></body></html>', 0],
    ["OEBPS/h1.xhtml", h(1, "Vertrek"), 0],
    ["OEBPS/h2.xhtml", h(2, "Onderweg"), 0],
  ]);
}
const ALINEAS = {
  "/vecht": ["Het pad langs de Vecht loopt van Utrecht naar Breukelen.", "Onderweg zie je buitenplaatsen, bruggen en weilanden.", "Neem een fiets mee: het jaagpad is vlak en rustig."],
  "/thuisbatterij": ["Een thuisbatterij bewaart stroom van je zonnepanelen.", "Let op de capaciteit, het vermogen en of hij met je omvormer praat.", "Vraag ook naar de garantie en hoe lang hij meegaat."],
  "/brood": ["Meng meel, water, gist en zout.", "Kneed tot het deeg soepel is, laat het rijzen en bak het in een hete oven.", "Laat het brood daarna even afkoelen voordat je het snijdt."],
  "/recepten": ["Soep van pompoen, brood uit de oven en een taart voor zondag.", "Elk recept past op één bladzijde, met de tijd en wat je nodig hebt."],
  "/bibliotheek": ["Openingstijden, nieuwe boeken en activiteiten voor kinderen.", "Op woensdagmiddag is er voorlezen in de kinderhoek."],
};

const PAGINAS = {
  "/vecht": ["Wandelen langs de Vecht", "Het pad langs de Vecht loopt van Utrecht naar Breukelen. Onderweg zie je buitenplaatsen, bruggen en weilanden."],
  "/thuisbatterij": ["Thuisbatterij: waar let je op?", "Een thuisbatterij bewaart stroom van je zonnepanelen. Let op de capaciteit, het vermogen en of hij met je omvormer praat."],
  "/brood": ["Zelf brood bakken, stap voor stap", "Meng meel, water, gist en zout. Kneed tot het deeg soepel is, laat het rijzen en bak het in een hete oven."],
  "/recepten": ["Onze recepten", "Soep van pompoen, brood uit de oven en een taart voor zondag."],
  "/bibliotheek": ["Bibliotheek Utrecht", "Openingstijden, nieuwe boeken en activiteiten voor kinderen."],
};
const NIEUWS = [["/nieuws/brug", "Nieuwe brug over de Vecht gaat volgende week open"], ["/nieuws/weekend", "Zonnig weekend op komst, maandag kans op regen"], ["/nieuws/museum", "Museum toont schilderijen die jaren in de kelder stonden"]];
let nieuwsExtra = false;
const voorbeeld = http.createServer((req, res) => {
  const u = req.url ?? "/";
  if (u === "/nieuws") {
    const items = nieuwsExtra ? [...NIEUWS, ["/nieuws/speeltuin", "Dorp bouwt samen een speeltuin bij de school"]] : NIEUWS;
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<html><head><title>Nieuws uit de buurt</title></head><body><h1>Nieuws uit de buurt</h1><ul>${items.map(([a, t]) => `<li><a href="${a}">${t}</a></li>`).join("")}</ul></body></html>`);
  }
  if (u.startsWith("/nieuws/")) {
    const t = [...NIEUWS, ["/nieuws/speeltuin", "Dorp bouwt samen een speeltuin bij de school"]].find(([a]) => a === u)?.[1] ?? "Bericht";
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<html><head><title>${t}</title></head><body><article><h1>${t}</h1><p>Dit bericht komt uit de voorbeeldkrant van de winkel. Er staat genoeg tekst in om te lezen.</p></article></body></html>`);
  }
  const p = PAGINAS[u];
  if (!p) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<html><head><title>${p[0]}</title></head><body><article><h1>${p[0]}</h1>${(ALINEAS[u] ?? [p[1]]).map((t) => `<p>${t}</p>`).join("")}</article></body></html>`);
});
await new Promise((klaar) => voorbeeld.listen(0, "127.0.0.1", klaar));
const POORT_SITE = voorbeeld.address().port, SITE = `http://127.0.0.1:${POORT_SITE}`, NIEUWSITE = SITE;
const dagIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const maandagVan = (d = new Date()) => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() || 7) - 1)); return dagIso(x); };

async function fotoPlaat(kleuren, naam) {
  const [lucht, grond, zon] = kleuren;
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
    <defs><linearGradient id="l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${lucht}"/><stop offset="1" stop-color="${grond}"/></linearGradient></defs>
    <rect width="800" height="600" fill="url(#l)"/>
    <circle cx="620" cy="120" r="54" fill="${zon}"/>
    <ellipse cx="180" cy="430" rx="260" ry="90" fill="${grond}" opacity=".85"/>
    <rect x="0" y="430" width="800" height="170" fill="${grond}"/>
    <text x="36" y="560" font-size="36" font-family="sans-serif" fill="#fff">${naam}</text>
  </svg>`);
  return sharp(svg).jpeg({ quality: 82 }).toBuffer();
}

async function vul() {
  const { token } = await (await fetch(`${B}/__test/reset`, { method: "POST" })).json();
  let kop = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const stuur = async (pad, body, method = "POST", headers = kop) => { const r = await fetch(B + pad, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(25_000) }); if (!r.ok) throw new Error(`${pad}: ${await r.text()}`); return r.json().catch(() => ({})); };
  const wacht = async (klaar, ms = 20_000) => { const tot = Date.now() + ms; while (Date.now() < tot) { if (await klaar()) return; await new Promise((r) => setTimeout(r, 250)); } throw new Error("duurde te lang"); };
  const probeer = async (wat, doe) => { try { return await doe(); } catch (e) { console.warn("overslaan", wat, e.message); } };
  const upload = async (pad, naam, buf, type) => {
    const fd = new FormData(); fd.append("file", new Blob([buf], { type }), naam);
    const r = await fetch(B + pad, { method: "POST", headers: { authorization: kop.authorization }, body: fd });
    if (!r.ok) throw new Error(`${pad}: ${await r.text()}`);
    return r.json();
  };
  await stuur("/__test/leeg", {});
  const dag = new Date(); dag.setHours(0, 0, 0, 0); const om = (d, uur) => +dag + (d * 24 + uur) * UUR;
  const vandaag = new Date(om(0, 12)).toISOString().slice(0, 10);
  for (const [van, subject, tekst, d, uur] of [
    ["Moneybird", "Factuur 2026-118 is betaald", "De factuur van 480 euro aan Studio Linde is vandaag betaald.", -2, 9], ["Noor Jansen", "Oud en nieuw bij ons?", "We dachten aan oliebollen vanaf acht uur. Neem jij de spelletjes mee?", -1, 20.2],
    ["Gemeente Utrecht", "Je paspoort ligt klaar", "Je kunt je nieuwe paspoort ophalen aan de balie. Neem je oude paspoort mee.", -1, 11.5], ["Bibliotheek", "Drie boeken bijna terug", "Verleng ze voor 4 januari of breng ze langs.", 0, 6.7],
    ["Timmerbedrijf De Vries", "Offerte dakkapel", "In de bijlage vind je de offerte voor de dakkapel. We kunnen in februari beginnen.", 0, 8.4], ["Sanne Bakker", "Foto's van het weekend", "Ik heb de foto's van Texel in een album gezet. Kijk maar of er iets bij zit.", 0, 9.1],
  ]) await stuur("/__test/mail", { van, subject, tekst, op: om(d, uur) });
  for (const [title, d, uur, duur, location] of [["Overleg met Sanne", 0, 11.5, 1, "Kantoor Utrecht"], ["Pakket ophalen", 0, 15.5, 0.75], ["Eten bij Noor", 0, 19, 2.5, "Hoofdstraat 12"], ["Tandarts", 1, 9, 0.5, "Praktijk Oost"], ["Kapper", 1, 15, 1], ["Hardlopen", 3, 10, 1], ["Tennis", 5, 19, 1.5, "Zuilen"]])
    await stuur("/api/events", { title, start: om(d, uur), end: om(d, uur + duur), all_day: false, ...(location ? { location } : {}) });
  for (const [titel, d] of [["Offerte nakijken", 0], ["Cadeau voor papa kopen", 0], ["Paspoort ophalen", 1], ["Fietsband plakken", 4]]) await stuur("/api/taken", { titel, datum: new Date(om(d, 12)).toISOString().slice(0, 10) });
  await stuur("/api/notities", { titel: "Boodschappen", tekst: "Melk, brood, appels, koffie" });
  await stuur("/api/notities", { titel: "Weekend Texel", tekst: "Veerboot 9:30, fietsen mee, restaurant De Robbenjager." });
  for (const c of [{ name: "Sanne Bakker", email: "sanne@voorbeeld.test" }, { name: "Noor Jansen", email: "noor@voorbeeld.test" }, { name: "Timmerbedrijf De Vries", email: "planning@devries.voorbeeld.test" }]) await stuur("/api/contacts", c);
  const extra = (await (await fetch(`${B}/api/uitbreidingen`, { headers: kop })).json()).pakketten.flatMap((p) => p.delen).map((o) => o.id);
  for (const id of extra) await stuur(`/api/uitbreidingen/${id}`, { aan: true }, "PUT");

  const fotos = [
    [["#7eb6d9", "#2f6f4e", "#f4d27a"], "Texel strand"],
    [["#f0b27a", "#3d6b4f", "#fff4c2"], "Avond in Utrecht"],
    [["#8ecae6", "#1d4e89", "#ffe08a"], "Vecht bij Breukelen"],
    [["#c9ada7", "#6b705c", "#f2e8cf"], "Bos bij Lage Vuursche"],
    [["#90be6d", "#386641", "#f9c74f"], "Tuin in maart"],
    [["#adb5bd", "#495057", "#ffd166"], "Markt op zaterdag"],
  ];
  for (const [kleuren, naam] of fotos) await probeer(`foto ${naam}`, async () => upload("/api/photos/upload", `${naam}.jpg`, await fotoPlaat(kleuren, naam), "image/jpeg"));

  const bestanden = {};
  for (const [naam, buf, type] of [
    ["Offerte dakkapel.pdf", pdf("Offerte dakkapel"), "application/pdf"],
    ["Notulen januari.pdf", pdf("Notulen januari"), "application/pdf"],
    ["Boodschappen.txt", Buffer.from("Melk\nBrood\nAppels\n"), "text/plain"],
    ["Weekend Texel.jpg", await fotoPlaat(["#7eb6d9", "#2f6f4e", "#f4d27a"], "Texel"), "image/jpeg"],
    ["De vuurtoren.epub", epubVan("De vuurtoren", "A. Schrijver"), "application/epub+zip"],
  ]) await probeer(`bestand ${naam}`, async () => { const [r] = await upload("/api/bestanden/upload", naam, buf, type); bestanden[naam] = r.id; });

  await probeer("gezin", async () => {
    await stuur("/__test/gezin", {});
    await stuur("/api/gezin/boodschappen", { tekst: "2 melk, brood, appels" });
    await stuur("/api/gezin/prikbord", { tekst: "Zaterdag naar oma, vertrek om tien uur." });
    await stuur("/api/gezin/klusjes", { naam: "Vaatwasser uitruimen" });
  });
  const sanne = await probeer("sanne", async () => (await stuur("/api/users", { name: "Sanne Bakker", localpart: "sanne", password: "sanne-password" })).user.id);
  await probeer("chat", async () => {
    if (!sanne) throw new Error("geen Sanne");
    const g = await stuur("/api/chat/gesprekken", { mens: sanne });
    await stuur(`/api/chat/${g.id}/berichten`, { tekst: "Zullen we zaterdag naar Texel?", sleutel: "voorbeeld-chat-1" });
    const login = await fetch(`${B}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: "sanne", password: "sanne-password" }) });
    if (!login.ok) throw new Error(await login.text());
    const zij = { authorization: `Bearer ${(await login.json()).token}`, "content-type": "application/json" };
    await stuur(`/api/chat/${g.id}/berichten`, { tekst: "Ja, ik neem de fietsen mee.", sleutel: "voorbeeld-chat-2" }, "POST", zij);
    await stuur("/api/chat/gesprekken", { naam: "Weekend", mensen: [sanne] });
  });
  await probeer("later-lezen", async () => {
    await stuur("/api/later-lezen/overnemen", { html: `<a href="${SITE}/recepten">Onze recepten</a><a href="${SITE}/bibliotheek">Bibliotheek Utrecht</a>` });
    for (const pad of ["/vecht", "/thuisbatterij", "/brood"]) {
      const r = await stuur("/api/later-lezen", { url: `${SITE}${pad}` });
      if (r.stand !== "klaar") throw new Error(`${pad}: ${r.stand} ${r.titel}`);
    }
    await wacht(async () => (await (await fetch(`${B}/api/later-lezen`, { headers: kop })).json()).items.every((s) => s.stand === "klaar" && !/^(Vecht|Thuisbatterij|Brood)$/.test(s.titel)));
    await stuur("/__test/later-lezen-adres", { van: SITE, naar: "https://lezen.voorbeeld.nl" });
  });
  await probeer("signalen", async () => {
    const bron = await stuur("/api/signalen/bronnen", { adres: `${NIEUWSITE}/nieuws`, naam: "Nieuws uit de buurt" });
    nieuwsExtra = true; await new Promise((r) => setTimeout(r, 31_000));
    await stuur(`/api/signalen/bronnen/${bron.id}/nu`, {});
    await wacht(async () => (await (await fetch(`${B}/api/signalen`, { headers: kop })).json()).berichten.length > 0);
  });
  await probeer("reismail", () => stuur("/__test/reismail", {}));
  await probeer("geheimlink", () => stuur("/api/security/file-links", { open: true, password: "browser-test-password" }));
  await probeer("rooster", async () => {
    const week = maandagVan(), dagen = [0, 1, 2, 3, 4].map((n) => { const d = new Date(`${week}T12:00:00`); d.setDate(d.getDate() + n); return dagIso(d); });
    await stuur("/api/rooster/plan", { rooster: 0, wie: 1, dagen, begin: 540, eind: 1020, pauze: 30, taak: "Balie", notitie: "" });
    if (sanne) await stuur("/api/rooster/plan", { rooster: 0, wie: sanne, dagen: dagen.slice(0, 3), begin: 600, eind: 900, pauze: 30, taak: "Kassa", notitie: "" });
    await stuur("/api/rooster/delen", { rooster: 0, week });
  });
  await probeer("webtaken", async () => {
    const kan = await stuur("/__test/webtaken", {});
    if (!kan.kan) throw new Error("geen browser voor webtaken");
    const taak = await stuur("/api/webtaken", { naam: "Factuur van de energieleverancier", adres: "https://www.voorbeeld.nl/facturen", waar: "server" });
    await stuur(`/api/webtaken/${taak.id}`, { stappen: [
      { doe: "open", adres: "https://www.voorbeeld.nl/facturen" },
      { doe: "klik", wat: { rol: "knop", plek: "button", nr: 0, naam: "Facturen" } },
      { doe: "download", wat: { rol: "link", plek: "a", nr: 0, naam: "Download" }, welke: "eerste" },
    ] }, "PATCH");
  });
  await probeer("wiki", async () => {
    const ruimte = (await stuur("/api/wiki/ruimtes", { naam: "Thuis", uitleg: "Afspraken en uitleg voor thuis" })).id;
    await stuur("/api/wiki/paginas", { ruimte, titel: "Vuilnis", tekst: "Groene bak op dinsdag, grijze bak op vrijdag. Glas naar de bak bij de bibliotheek." });
    await stuur("/api/wiki/paginas", { ruimte, titel: "Wifi", tekst: "Het netwerk heet Thuis-Vecht. Het wachtwoord staat in de kluis." });
    const werk = (await stuur("/api/wiki/ruimtes", { naam: "Werk" })).id;
    await stuur("/api/wiki/paginas", { ruimte: werk, titel: "Offertes", tekst: "Een offerte gaat eerst naar Sanne, daarna naar de klant." });
  });
  await probeer("mijn-auto", () => stuur("/api/mijn-auto/plekken", { lat: 52.09, lon: 5.12, notitie: "Bij de bibliotheek", tot: Date.now() + 2 * UUR }));
  await probeer("mijn-routes", () => stuur("/api/mijn-routes/routes", { naam: "Rondje Amelisweerd", soort: "fietsen", begin: Date.now() - 3 * UUR, duur: 70 * 60 * 1000, meter: 18400, punten: [[52.07, 5.15, 2, Date.now() - 3 * UUR], [52.08, 5.16, 3, Date.now() - 2 * UUR]] }));
  await probeer("pakketten", async () => {
    await stuur("/__test/pakketten", {});
    await stuur("/api/pakketten", { tekst: "3STEST123456789", vervoerder: "postnl", postcode: "3511AB", naam: "Nieuwe fietshelm" });
    await stuur("/api/pakketten", { tekst: "JVGL061234567890", vervoerder: "dhl", postcode: "3511AB", naam: "Boeken van Noor" });
  });
  await probeer("muziek", async () => {
    await stuur("/__test/muziek", {});
    await stuur("/api/muziek/sleutel", { sleutel: "voorbeeld-sleutel-12" }, "PUT");
    await stuur("/api/muziek/herken", { audio: Buffer.alloc(3000).toString("base64") });
  });
  await probeer("spotify", async () => {
    await stuur("/__test/luisteren", {});
    const { url } = await stuur("/api/spotify/koppel", { clientId: "0123456789abcdef0123456789abcdef" });
    const { pad } = await stuur("/__test/spotify", { url });
    const terug = await fetch(new URL(pad, B)); if (!terug.ok) throw new Error(await terug.text());
    await wacht(async () => ((await (await fetch(`${B}/api/spotify`, { headers: kop })).json()).lijsten ?? []).length >= 3, 20_000);
  });
  await probeer("assistent", () => stuur("/__test/assistent", {}));
  await probeer("uitschrijven", async () => {
    await stuur("/__test/spraak", {});
    const [opname] = await upload("/api/bestanden/upload", "Wifi vakantiehuis.wav", Buffer.from("RIFF"), "audio/wav");
    const g = await stuur("/api/uitschrijven", { bestand: opname.id });
    const pcm = Buffer.alloc(16_000 * 2); for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(8000, i);
    const r = await fetch(`${B}/api/uitschrijven/${g.id}/geluid?vanaf=0&klaar=1`, { method: "POST", headers: { authorization: kop.authorization, "content-type": "application/octet-stream" }, body: pcm });
    if (!r.ok) throw new Error(await r.text());
    await wacht(async () => ((await (await fetch(`${B}/api/uitschrijven`, { headers: kop })).json()).items ?? []).some((x) => x.stand === "klaar"), 20_000);
  });
  await probeer("papieren", async () => {
    if (!bestanden["Offerte dakkapel.pdf"]) throw new Error("geen pdf");
    const p = await stuur("/api/papieren", { bestand: bestanden["Offerte dakkapel.pdf"] });
    await stuur(`/api/papieren/${p.id}/goed`, { afzender: "Timmerbedrijf De Vries", soort: "contract", titel: "Offerte dakkapel", datum: vandaag, eind: null, opzeg: "", verlengt: "", bedrag: 845000, per: "", kenmerk: "2026-44", notitie: "Start in februari.", vooraf: 14 });
    if (bestanden["Notulen januari.pdf"]) {
      const q = await stuur("/api/papieren", { bestand: bestanden["Notulen januari.pdf"] });
      await stuur(`/api/papieren/${q.id}/goed`, { afzender: "VvE Hoofdstraat", soort: "wonen", titel: "Notulen januari", datum: vandaag, eind: null, opzeg: "", verlengt: "", bedrag: null, per: "", kenmerk: "", notitie: "", vooraf: null });
    }
  });
  await probeer("pdf tekenen", async () => { if (bestanden["Offerte dakkapel.pdf"]) await stuur("/api/tekenen", { bestand: bestanden["Offerte dakkapel.pdf"] }); });
  await probeer("klembord", () => stuur("/api/klembord", { tekst: "Adres van de bibliotheek: Oudegracht 167, Utrecht", uren: 24 }));
  await probeer("apparaten", async () => {
    await stuur("/api/apparaten", { naam: "Laptop werk", soort: "laptop", model: "ThinkPad T14", plek: "Kantoor", stand: "gebruik" });
    await stuur("/api/apparaten", { naam: "Gezinsprinter", soort: "printer", model: "Brother", plek: "Zolder", stand: "gebruik" });
  });
  await probeer("tickets", async () => {
    await stuur("/api/tickets", { titel: "Printer doet het niet", tekst: "De printer op zolder pakt geen papier meer.", soort: "storing" });
    await stuur("/api/tickets", { titel: "Nieuwe laptop voor Noor", tekst: "Kan er een laptop bij voor school?", soort: "vraag" });
  });
  await probeer("werk", async () => {
    const klant = await stuur("/api/klanten", { naam: "Studio Linde", soort: "bedrijf", plaats: "Utrecht", adressen: ["linde@voorbeeld.test"] });
    await stuur("/api/uren", { dag: vandaag, minuten: 150, klant: klant.id, tekst: "Offerte dakkapel nabellen" });
  });
  await probeer("onkosten", async () => {
    const o = await stuur("/api/onkosten", { soort: "zonder" });
    await stuur(`/api/onkosten/${o.id}/indienen`, { winkel: "NS", datum: vandaag, bedrag: 1840, btw: 0, meters: null, van: "", naar: "", retour: false, categorie: "reizen", omschrijving: "Trein naar Utrecht", project: "", met: "eigen" });
  });
  await probeer("vragenlijsten", () => stuur("/api/vragenlijsten", { titel: "Wie eet er zaterdag mee?", uitleg: "Voor het eten bij Noor.", vragen: [{ soort: "keuze", tekst: "Kom je eten?", opties: ["Ja", "Nee", "Misschien"], verplicht: true }] }));
  await probeer("vereniging", async () => {
    const v = await stuur("/api/vereniging", { naam: "Tennisvereniging Zuilen", bestuur: [{ wie: 1, functie: 1 }] });
    for (const [voor, achter] of [["Kim", "Bakker"], ["Noor", "Jansen"], ["Sanne", "Bakker"], ["Tim", "de Vries"]]) await stuur("/api/vereniging/leden", { v: v.id, voor, achter, plaats: "Utrecht" });
    await stuur("/api/vereniging", { v: v.id, gegevens: { iban: "NL91ABNA0417164300", tenaam: "Tennisvereniging Zuilen" } }, "PATCH");
  });
  return extra;
}

async function kluisOpen(page) {
  await page.goto(`${B}/kluis/`);
  if (await page.getByRole("button", { name: "Verder" }).count()) {
    await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Verder" }).click();
    const code = (await page.locator("#code").textContent()) ?? ""; await page.locator("[name=c]").fill(code.slice(-4)); await page.getByRole("button", { name: "Ik heb het bewaard" }).click();
  } else if (await page.getByRole("button", { name: "Openen", exact: true }).count()) {
    await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Openen", exact: true }).click();
  }
  await page.locator("#erbij").waitFor({ timeout: 20_000 });
}
async function kluisHash(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
}
async function kluisVullen(page) {
  try {
    await kluisOpen(page);
    await page.locator("#nieuw").click(); await page.locator("#n").waitFor(); await page.locator("#n").fill("Vakantie Texel"); await page.locator("#t").fill("Fietsen langs de vuurtoren, daarna vis eten in Oudeschild.");
    await page.waitForTimeout(1200); await kluisHash(page, ""); await page.locator("#erbij").waitFor(); await page.getByText("Vakantie Texel").waitFor();
    await kluisHash(page, "wachtwoorden/nieuw"); await page.locator("[name=naam]").waitFor(); await page.locator("[name=naam]").fill("Bibliotheek"); await page.locator("[name=gebruiker]").fill("sanne@voorbeeld.test"); await page.locator("[name=wachtwoord]").fill("voorbeeld-wachtwoord");
    await page.getByRole("button", { name: "Opslaan" }).click(); await page.getByText("Bibliotheek").waitFor();
    await kluisHash(page, "wachtwoorden/nieuw"); await page.locator("[name=naam]").waitFor(); await page.locator("[name=naam]").fill("Gemeente Utrecht"); await page.locator("[name=gebruiker]").fill("rene"); await page.locator("[name=wachtwoord]").fill("voorbeeld-gemeente");
    await page.locator("[data-chip='codes']").click(); await page.locator("[name=totp]").fill("JBSWY3DPEHPK3PXP");
    await page.getByRole("button", { name: "Opslaan" }).click(); await page.getByText("Gemeente Utrecht").waitFor();
    await kluisHash(page, "stamgegevens/nieuw/persoon"); await page.locator("[name=roepnaam]").waitFor(); await page.locator("[name=roepnaam]").fill("Sanne"); await page.locator("[name=voornamen]").fill("Sanne"); await page.locator("[name=naam]").fill("Bakker");
    await page.getByRole("button", { name: "Opslaan" }).click(); await page.getByRole("heading", { name: "Sanne Bakker" }).waitFor();
    await kluisHash(page, "stamgegevens/nieuw/persoon"); await page.locator("[name=roepnaam]").waitFor(); await page.locator("[name=roepnaam]").fill("Noor"); await page.locator("[name=voornamen]").fill("Noor"); await page.locator("[name=naam]").fill("Jansen");
    if (await page.locator("[name=relatie]").count()) await page.locator("[name=relatie]").selectOption("kind");
    await page.getByRole("button", { name: "Opslaan" }).click(); await page.getByRole("heading", { name: "Noor Jansen" }).waitFor();
    await kluisHash(page, "stamgegevens/nieuw/identiteit"); await page.locator("[name=document]").waitFor(); await page.locator("[name=document]").fill("NX12K34L5"); await page.locator("[name=geldig]").fill("2031-06-01");
    await page.getByRole("button", { name: "Opslaan" }).click(); await page.getByRole("heading", { name: /Paspoort/ }).waitFor();
    const paspoort = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#d9c7a3"/><rect x="40" y="40" width="180" height="220" fill="#8aa0b8"/><text x="250" y="120" font-size="36" font-family="sans-serif" fill="#243028">Paspoort</text><text x="250" y="180" font-size="28" font-family="sans-serif" fill="#243028">Sanne Bakker</text><text x="250" y="230" font-size="24" font-family="sans-serif" fill="#243028">NX12K34L5</text></svg>`)).jpeg({ quality: 82 }).toBuffer();
    const fotoPad = `/tmp/winkel-paspoort.jpg`; fs.writeFileSync(fotoPad, paspoort);
    const kiezer = page.waitForEvent("filechooser"); await page.locator("#fotobij").click(); await (await kiezer).setFiles(fotoPad);
    await page.getByText("1 foto").or(page.locator("[data-foto]")).first().waitFor({ timeout: 8000 }).catch(() => {});
  } catch (e) { console.warn("kluis vullen", e.message); }
}
async function schermKlaar(page) {
  await page.waitForTimeout(300);
  for (const t of ["Laden…", "Laden...", "Openen…"]) await page.getByText(t, { exact: true }).waitFor({ state: "hidden", timeout: 8000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(350);
}
async function voorbeeldOpScherm(page, id) {
  try {
    if (id === "veilig-openen") { await page.getByPlaceholder("Plak hier een link of een heel bericht").fill("Kijk even: https://bibliotheek-utrecht.voorbeeld-login.test/verlengen"); await page.getByRole("button", { name: "Nakijken" }).click(); await page.getByText("Geen duidelijke waarschuwing").or(page.getByText("Let op")).or(page.getByText("Niet openen")).or(page.getByText("Niets verdachts gevonden")).first().waitFor({ timeout: 8000 }); }
    if (id === "later-lezen") { await page.getByText("Wordt opgehaald").waitFor({ state: "hidden", timeout: 12_000 }).catch(() => {}); await page.getByText("Wandelen langs de Vecht").waitFor({ timeout: 8000 }); }
    if (id === "geheimlink") {
      if (await page.locator("textarea[name=tekst]").count()) {
        await page.locator("textarea[name=tekst]").fill("Wifi thuis: Zomer-in-Zeeland-42");
        await page.getByRole("button", { name: "Maak de link" }).click();
        await page.locator("#geheimlinkDlg").waitFor({ timeout: 8000 });
        await page.locator("#geheimlinkDlg [data-close]").click();
        await page.getByText("Wifi").waitFor({ timeout: 5000 }).catch(() => {});
      }
    }
    if (id === "toiletten") {
      await page.getByRole("button", { name: "Zoek in de buurt" }).click();
      await page.getByText("Bezig met zoeken").waitFor({ state: "hidden", timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
    if (id === "ereader" && await page.locator("[data-boek]").count()) { await page.locator("[data-boek]").first().click(); await page.locator(".boek-tekst").waitFor({ timeout: 8000 }).catch(() => {}); }
    if (id === "assistent") { await page.getByRole("button", { name: "Wat staat er in mijn nieuwe mail?" }).click(); await page.getByText("Dit vond ik").waitFor({ timeout: 20_000 }); }
    if (id === "uitschrijven") { await page.getByText("wifi").or(page.getByText("vakantiehuis")).first().waitFor({ timeout: 8000 }); await page.getByText("Wifi vakantiehuis").click(); await page.getByText("Wat is de code van de wifi").waitFor({ timeout: 8000 }); }
    if (id === "spotify") await page.locator("[data-lijst]").first().waitFor({ timeout: 8000 });
    if (id === "muziek") await page.getByText("Kom terug").waitFor({ timeout: 8000 });
    if (id === "pakketten") await page.getByText("onderweg").or(page.getByText("De bezorger")).first().waitFor({ timeout: 8000 });
    if (id === "signalen") await page.getByText("speeltuin").waitFor({ timeout: 8000 });
    if (id === "formulieren") {
      await page.locator("#reis").click(); await page.getByRole("heading", { name: "Reistoestemming" }).waitFor({ timeout: 8000 });
      const kind = page.locator("select[name=kind]");
      if (await kind.count()) {
        const noor = (await kind.locator("option").allTextContents()).find((t) => t.includes("Noor"));
        if (noor) await kind.selectOption({ label: noor });
        await page.getByRole("tab", { name: "Reis" }).click();
        await page.locator("[name=land]").fill("Spanje"); await page.locator("[name=plaats]").fill("Barcelona"); await page.locator("[name=accommodatie]").fill("Hotel Marina");
        await page.locator("[name=van]").fill("2027-07-10"); await page.locator("[name=tot]").fill("2027-07-24");
      }
    }
    if (id === "id-kopie") { await page.locator("[data-doc]").first().waitFor({ timeout: 8000 }); await page.locator("[data-doc]").first().click(); await page.getByText("De gegevens worden opgezocht").waitFor({ state: "hidden", timeout: 20_000 }).catch(() => {}); await page.waitForTimeout(600); }
  } catch (e) { console.warn("scherm", id, e.message); }
}

async function bewaar(page, id, n) {
  const uit = map(id, n); await sharp(await page.screenshot()).webp({ quality: 62, effort: 6 }).toFile(uit); console.log(uit, fs.statSync(uit).size);
}

let browser;
try {
  for (let i = 0; ; i++) { try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* start nog */ } if (i > 120) throw new Error("De proefserver start niet."); await new Promise((r) => setTimeout(r, 500)); }
  const extra = await vul(); fs.mkdirSync("web/beelden/apps", { recursive: true }); browser = await chromium.launch(VAST ? { executablePath: VAST } : {});
  const c = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: true, serviceWorkers: "block", locale: "nl-NL", timezoneId: "Europe/Amsterdam", colorScheme: "light", geolocation: { latitude: 52.09, longitude: 5.12 }, permissions: ["geolocation"] }), page = await c.newPage();
  const tien = new Date(); tien.setHours(10, 12, 0, 0); await page.clock.setFixedTime(tien);
  await page.goto(B); await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }));
  await page.goto(`${B}/#vandaag`); await page.reload(); await page.waitForSelector("#app:visible");
  await page.addStyleTag({ content: "#dagInrichten, #dagDoen, #healthBanner, .health-dot, [data-blok=ochtend] { display: none !important; }" });
  const alle = [...BASIS, ...extra].filter((id) => !kies.length || kies.includes(id));
  const gewoon = alle.filter((id) => id !== "kluis" && !KLUISDEEL.has(id)), kluis = alle.filter((id) => id === "kluis" || KLUISDEEL.has(id));
  for (const id of alle) for (const n of [1, 2]) try { fs.unlinkSync(map(id, n)); } catch { /* nog geen plaatje */ }
  for (const id of gewoon) try {
    const hash = ADRES[id] ?? `#deel/${id}`;
    await page.goto(`${B}/${hash}`); await schermKlaar(page); await voorbeeldOpScherm(page, id);
    await bewaar(page, id, 1);
    if (id === "later-lezen" && await page.locator("[data-pagina]").count()) { try { await page.locator("[data-pagina]").first().click(); await page.locator(".nieuws-tekst p").first().waitFor({ timeout: 8000 }); await bewaar(page, id, 2); } catch { /* geen tweede scherm */ } }
    else if (id === "vereniging") { try { await page.getByRole("tab", { name: "Leden" }).or(page.getByRole("link", { name: "Leden" })).or(page.getByRole("button", { name: "Leden" })).first().click(); await page.getByText("Kim Bakker").waitFor({ timeout: 8000 }); await bewaar(page, id, 2); } catch { /* geen tweede scherm */ } }
    else if (id === "wiki" && await page.locator("main:not([hidden])").getByRole("link", { name: /Thuis/ }).count()) { try { await page.locator("main:not([hidden])").getByRole("link", { name: /Thuis/ }).click(); await page.getByRole("link", { name: "Vuilnis" }).click(); await page.getByText("Groene bak").waitFor({ timeout: 8000 }); await bewaar(page, id, 2); } catch { /* geen tweede scherm */ } }
    else {
      const tweede = await page.evaluate(() => { const m = document.querySelector("main:not([hidden])"); if (!m) return false; const was = m.scrollTop; m.scrollTop = Math.min(m.scrollHeight, m.clientHeight); return m.scrollTop > was + 40; });
      if (tweede) { await page.waitForTimeout(250); await bewaar(page, id, 2); await page.evaluate(() => { const m = document.querySelector("main:not([hidden])"); if (m) m.scrollTop = 0; }); }
      else {
        const tab = page.locator("main:not([hidden]) :is(nav a, .ps-delen button, .ds-delen a)").nth(1);
        if (await tab.count()) { try { await tab.click({ timeout: 1500 }); await page.waitForTimeout(500); await bewaar(page, id, 2); } catch { /* geen tweede scherm */ } }
      }
    }
  } catch (e) { console.warn("beeld", id, e.message); }
  if (kluis.length) {
    await kluisVullen(page);
    for (const id of kluis) try {
      if (id === "kluis") { await kluisOpen(page); await schermKlaar(page); }
      else { await page.goto(`${B}/kluis/#${id}`); await schermKlaar(page); if (await page.getByRole("button", { name: "Openen", exact: true }).count()) { await kluisOpen(page); await page.goto(`${B}/kluis/#${id}`); await schermKlaar(page); } }
      if (id === "checkin") { try { await page.locator('[data-vraag="voel"][data-waarde="4"]').click(); await page.locator('[data-vraag="werk"][data-waarde="3"]').click(); await page.locator('[data-vraag="voel"][aria-pressed="true"]').waitFor({ timeout: 5000 }); await page.waitForTimeout(400); } catch { /* check-in blijft leeg */ } }
      await voorbeeldOpScherm(page, id);
      await bewaar(page, id, 1);
      if (id === "kluis" && await page.getByText("Vakantie Texel").count()) { await page.getByText("Vakantie Texel").click(); await page.locator("#n").waitFor({ timeout: 5000 }).catch(() => {}); await bewaar(page, id, 2); }
    } catch (e) { console.warn("beeld", id, e.message); }
  }
  const ids = fs.readdirSync("web/beelden/apps").filter((f) => f.endsWith(".webp")).map((f) => f.replace(/-\d\.webp$/, ""));
  const lijst = Object.fromEntries([...new Set(ids)].sort().map((id) => [id, fs.existsSync(map(id, 2)) ? 2 : 1]));
  fs.writeFileSync("web/shared/appbeelden.js", `/** Plaatjes van de apps bij Meer. scripts/appbeelden.mjs maakt ze. */\nexport const BEELDEN = ${JSON.stringify(lijst, null, 2)};\n/** Apps die bovenaan de winkel uitgelicht staan, zolang je ze nog niet hebt. */\nexport const UITGELICHT = ["later-lezen", "mijn-auto", "chat", "papieren", "wiki", "pdf", "wachtwoorden", "pakketten"];\nexport const beeldenVan = (id) => Array.from({ length: BEELDEN[id] ?? 0 }, (_, i) => \`/beelden/apps/\${id}-\${i + 1}.webp\`);\n`);
  console.log("lijst", Object.keys(lijst).length);
} finally { await browser?.close(); server.kill(); voorbeeld.close(); }
