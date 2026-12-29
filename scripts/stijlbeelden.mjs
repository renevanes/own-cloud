// De plaatjes op de plank Stijlen (web/features/stijlen.js): Vandaag, Mail en Agenda op een telefoon, in elke stijl, met verzonnen gegevens.
//   node scripts/stijlbeelden.mjs            alle stijlen
//   node scripts/stijlbeelden.mjs atlas      alleen deze
// Draai het na een zichtbare wijziging aan die schermen of aan een stijl. Een los pakket krijgt zijn plaatjes in stijlen/<id>/, een stijl uit de app zelf
// in web/beelden/stijlen/. Er start een eigen proefserver; er komt niets uit een echte cloud.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { createRequire } from "node:module";
import sharp from "sharp";

process.env.TZ = "Europe/Amsterdam"; // de afspraken staan op vaste uren
const eigen = ["strak", "vlak", "glas", "relief", "strip", "klassiek"], los = fs.readdirSync("stijlen", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const kies = process.argv.slice(2), alle = [...los, ...eigen].filter((id) => !kies.length || kies.includes(id));
const map = (id, scherm) => (eigen.includes(id) ? `web/beelden/stijlen/${id}-${scherm}.webp` : `stijlen/${id}/${scherm}.webp`);
/** Bij een stijl met een foto: welke er op het voorbeeld staat. Zonder is het die van de ochtend of de dag. */
const FOTO = { omslag: "avondrood", schemer: "aarde", venster: "sherburne", duotoon: "zonnester" };
const { chromium } = createRequire(import.meta.url)("@playwright/test");
const poort = await new Promise((klaar) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => klaar(port)); }); });
const server = spawn(process.execPath, ["--import", "tsx", "test/browser/server.ts"], { env: { ...process.env, BROWSER_POORT: String(poort) }, stdio: ["ignore", "ignore", "inherit"] });
const VAST = "/opt/pw-browsers/chromium"; // in een cloudsessie van Claude staat de browser daar
const B = `http://127.0.0.1:${poort}`, UUR = 3_600_000;

async function vul() {
  const { token } = await (await fetch(`${B}/__test/reset`, { method: "POST" })).json(), kop = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const stuur = async (pad, body) => { const r = await fetch(B + pad, { method: "POST", headers: kop, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${pad}: ${await r.text()}`); };
  await stuur("/__test/leeg", {});
  const dag = new Date(); dag.setHours(0, 0, 0, 0); const om = (d, uur) => +dag + (d * 24 + uur) * UUR;
  for (const [van, subject, tekst, d, uur] of [
    ["Moneybird", "Factuur 2026-118 is betaald", "De factuur van 480 euro aan Studio Linde is vandaag betaald.", -2, 9], ["Noor Jansen", "Oud en nieuw bij ons?", "We dachten aan oliebollen vanaf acht uur. Neem jij de spelletjes mee?", -1, 20.2],
    ["Gemeente Utrecht", "Je paspoort ligt klaar", "Je kunt je nieuwe paspoort ophalen aan de balie. Neem je oude paspoort mee.", -1, 11.5], ["Bibliotheek", "Drie boeken bijna terug", "Verleng ze voor 4 januari of breng ze langs.", 0, 6.7],
    ["Timmerbedrijf De Vries", "Offerte dakkapel", "In de bijlage vind je de offerte voor de dakkapel. We kunnen in februari beginnen.", 0, 8.4], ["Sanne Bakker", "Foto's van het weekend", "Ik heb de foto's van Texel in een album gezet. Kijk maar of er iets bij zit.", 0, 9.1],
  ]) await stuur("/__test/mail", { van, subject, tekst, op: om(d, uur) });
  for (const [title, d, uur, duur, location] of [["Overleg met Sanne", 0, 11.5, 1, "Kantoor Utrecht"], ["Pakket ophalen", 0, 15.5, 0.75], ["Eten bij Noor", 0, 19, 2.5, "Hoofdstraat 12"], ["Tandarts", 1, 9, 0.5, "Praktijk Oost"], ["Kapper", 1, 15, 1], ["Hardlopen", 3, 10, 1], ["Tennis", 5, 19, 1.5, "Zuilen"], ["Lunch met Pieter", -3, 12, 1], ["Verjaardag Eva", -6, 15, 3], ["Teamdag", -11, 9, 8]])
    await stuur("/api/events", { title, start: om(d, uur), end: om(d, uur + duur), all_day: false, ...(location ? { location } : {}) });
  for (const [titel, d] of [["Offerte nakijken", 0], ["Cadeau voor papa kopen", 0], ["Paspoort ophalen", 1], ["Fietsband plakken", 4]]) await stuur("/api/taken", { titel, datum: new Date(om(d, 12)).toISOString().slice(0, 10) });
}

let browser;
try {
  for (let i = 0; ; i++) { try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* start nog */ } if (i > 120) throw new Error("De proefserver start niet."); await new Promise((r) => setTimeout(r, 500)); }
  await vul(); fs.mkdirSync("web/beelden/stijlen", { recursive: true }); browser = await chromium.launch(fs.existsSync(VAST) ? { executablePath: VAST } : {});
  const c = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: true, serviceWorkers: "block", locale: "nl-NL", timezoneId: "Europe/Amsterdam", colorScheme: "light" }), page = await c.newPage();
  const tien = new Date(); tien.setHours(10, 12, 0, 0); await page.clock.setFixedTime(tien);
  await page.goto(B); await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }));
  for (const id of alle) {
    await page.evaluate((keuze) => fetch("/api/settings/thema", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(keuze) }), { skin: id, foto: FOTO[id] ?? null });
    await page.goto(`${B}/#vandaag`); await page.reload(); await page.waitForSelector("#app:visible");
    // Wat een lege proefcloud te melden heeft, hoort niet op een voorbeeld.
    await page.addStyleTag({ content: "#dagInrichten, #dagDoen, #healthBanner, #aiZweef, .health-dot, [data-blok=ochtend] { display: none !important; }" });
    for (const scherm of ["vandaag", "mail", "agenda"]) {
      await page.evaluate((h) => { location.hash = h; }, scherm); await page.waitForTimeout(1200); await page.evaluate(() => document.fonts.ready);
      const uit = map(id, scherm); await sharp(await page.screenshot()).webp({ quality: 64, effort: 6 }).toFile(uit); console.log(uit, fs.statSync(uit).size);
    }
  }
} finally { await browser?.close(); server.kill(); }
