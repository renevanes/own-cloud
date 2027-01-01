// De plaatjes van de apps bij Meer (web/features/meer.js): van elke app één of twee schermen op een telefoon, met verzonnen gegevens.
//   node scripts/appbeelden.mjs            alle apps
//   node scripts/appbeelden.mjs later-lezen chat
// Draai het na een zichtbare wijziging aan zo'n scherm. Er start een eigen proefserver; er komt niets uit een echte cloud.
// De plaatjes komen in web/beelden/apps/. De lijst staat in web/shared/appbeelden.js.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { createRequire } from "node:module";
import sharp from "sharp";

process.env.TZ = "Europe/Amsterdam";
const { chromium } = createRequire(import.meta.url)("@playwright/test");
const poort = await new Promise((klaar) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => klaar(port)); }); });
const server = spawn(process.execPath, ["--import", "tsx", "test/browser/server.ts"], { env: { ...process.env, BROWSER_POORT: String(poort) }, stdio: ["ignore", "ignore", "inherit"] });
const VAST = "/opt/pw-browsers/chromium";
const B = `http://127.0.0.1:${poort}`, UUR = 3_600_000, KLUIS = "paarse-olifant-fietst-42";
const KLUISDEEL = new Set(["stamgegevens", "formulieren", "id-kopie", "wachtwoorden", "authenticator", "checkin", "reisverzoek"]);
const BASIS = ["vandaag", "mail", "agenda", "fotos", "bestanden", "taken", "notities", "assistent", "contacten", "kluis"];
const ADRES = { vandaag: "#vandaag", mail: "#mail", agenda: "#agenda", fotos: "#fotos", bestanden: "#bestanden", taken: "#taken", notities: "#notities", assistent: "#assistent", contacten: "#contacten", kluis: "/kluis/", thuis: "#thuis", werk: "#werk" };
const kies = process.argv.slice(2);
const map = (id, n) => `web/beelden/apps/${id}-${n}.webp`;

async function vul() {
  const { token } = await (await fetch(`${B}/__test/reset`, { method: "POST" })).json(), kop = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const stuur = async (pad, body, method = "POST") => { const r = await fetch(B + pad, { method, headers: kop, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${pad}: ${await r.text()}`); return r; };
  await stuur("/__test/leeg", {});
  const dag = new Date(); dag.setHours(0, 0, 0, 0); const om = (d, uur) => +dag + (d * 24 + uur) * UUR;
  for (const [van, subject, tekst, d, uur] of [
    ["Moneybird", "Factuur 2026-118 is betaald", "De factuur van 480 euro aan Studio Linde is vandaag betaald.", -2, 9], ["Noor Jansen", "Oud en nieuw bij ons?", "We dachten aan oliebollen vanaf acht uur. Neem jij de spelletjes mee?", -1, 20.2],
    ["Gemeente Utrecht", "Je paspoort ligt klaar", "Je kunt je nieuwe paspoort ophalen aan de balie. Neem je oude paspoort mee.", -1, 11.5], ["Bibliotheek", "Drie boeken bijna terug", "Verleng ze voor 4 januari of breng ze langs.", 0, 6.7],
    ["Timmerbedrijf De Vries", "Offerte dakkapel", "In de bijlage vind je de offerte voor de dakkapel. We kunnen in februari beginnen.", 0, 8.4], ["Sanne Bakker", "Foto's van het weekend", "Ik heb de foto's van Texel in een album gezet. Kijk maar of er iets bij zit.", 0, 9.1],
  ]) await stuur("/__test/mail", { van, subject, tekst, op: om(d, uur) });
  for (const [title, d, uur, duur, location] of [["Overleg met Sanne", 0, 11.5, 1, "Kantoor Utrecht"], ["Pakket ophalen", 0, 15.5, 0.75], ["Eten bij Noor", 0, 19, 2.5, "Hoofdstraat 12"], ["Tandarts", 1, 9, 0.5, "Praktijk Oost"], ["Kapper", 1, 15, 1], ["Hardlopen", 3, 10, 1], ["Tennis", 5, 19, 1.5, "Zuilen"]])
    await stuur("/api/events", { title, start: om(d, uur), end: om(d, uur + duur), all_day: false, ...(location ? { location } : {}) });
  for (const [titel, d] of [["Offerte nakijken", 0], ["Cadeau voor papa kopen", 0], ["Paspoort ophalen", 1], ["Fietsband plakken", 4]]) await stuur("/api/taken", { titel, datum: new Date(om(d, 12)).toISOString().slice(0, 10) });
  await stuur("/api/notities", { titel: "Boodschappen", tekst: "Melk, brood, appels" });
  await stuur("/api/contacts", { name: "Sanne Bakker", email: "sanne@voorbeeld.test" });
  const extra = (await (await fetch(`${B}/api/uitbreidingen`, { headers: kop })).json()).pakketten.flatMap((p) => p.delen).map((o) => o.id);
  for (const id of extra) await stuur(`/api/uitbreidingen/${id}`, { aan: true }, "PUT");
  try { await stuur("/api/mijn-auto/plekken", { lat: 52.09, lon: 5.12, notitie: "Bij de bibliotheek", tot: Date.now() + 2 * UUR }); } catch { /* de app hoeft niet altijd te lukken */ }
  try { await stuur("/api/later-lezen", { url: "https://voorbeeld.test/artikel", titel: "Wandelen langs de Vecht" }); } catch { /* idem */ }
  try { await stuur("/api/wiki/ruimtes", { naam: "Thuis" }); } catch { /* idem */ }
  try { await stuur("/api/chat/gesprekken", { naam: "Weekend", leden: [] }); } catch { /* idem */ }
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
async function schermKlaar(page) {
  await page.waitForTimeout(300);
  for (const t of ["Laden…", "Laden...", "Openen…"]) await page.getByText(t, { exact: true }).waitFor({ state: "hidden", timeout: 8000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(350);
}

async function bewaar(page, id, n) {
  const uit = map(id, n); await sharp(await page.screenshot()).webp({ quality: 62, effort: 6 }).toFile(uit); console.log(uit, fs.statSync(uit).size);
}

let browser;
try {
  for (let i = 0; ; i++) { try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* start nog */ } if (i > 120) throw new Error("De proefserver start niet."); await new Promise((r) => setTimeout(r, 500)); }
  const extra = await vul(); fs.mkdirSync("web/beelden/apps", { recursive: true }); browser = await chromium.launch(fs.existsSync(VAST) ? { executablePath: VAST } : {});
  const c = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: true, serviceWorkers: "block", locale: "nl-NL", timezoneId: "Europe/Amsterdam", colorScheme: "light" }), page = await c.newPage();
  const tien = new Date(); tien.setHours(10, 12, 0, 0); await page.clock.setFixedTime(tien);
  await page.goto(B); await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }));
  await page.goto(`${B}/#vandaag`); await page.reload(); await page.waitForSelector("#app:visible");
  await page.addStyleTag({ content: "#dagInrichten, #dagDoen, #healthBanner, .health-dot, [data-blok=ochtend] { display: none !important; }" });
  const alle = [...BASIS, ...extra].filter((id) => !kies.length || kies.includes(id));
  const gewoon = alle.filter((id) => id !== "kluis" && !KLUISDEEL.has(id)), kluis = alle.filter((id) => id === "kluis" || KLUISDEEL.has(id));
  for (const id of alle) for (const n of [1, 2]) try { fs.unlinkSync(map(id, n)); } catch { /* nog geen plaatje */ }
  for (const id of gewoon) {
    const hash = ADRES[id] ?? `#deel/${id}`;
    await page.goto(`${B}/${hash}`); await schermKlaar(page);
    await bewaar(page, id, 1);
    const tweede = await page.evaluate(() => { const m = document.querySelector("main:not([hidden])"); if (!m) return false; const was = m.scrollTop; m.scrollTop = Math.min(m.scrollHeight, m.clientHeight); return m.scrollTop > was + 40; });
    if (tweede) { await page.waitForTimeout(250); await bewaar(page, id, 2); await page.evaluate(() => { const m = document.querySelector("main:not([hidden])"); if (m) m.scrollTop = 0; }); }
    else {
      const tab = page.locator("main:not([hidden]) :is(nav a, .ps-delen button, .ds-delen a)").nth(1);
      if (await tab.count()) { try { await tab.click({ timeout: 1500 }); await page.waitForTimeout(500); await bewaar(page, id, 2); } catch { /* geen tweede scherm */ } }
    }
  }
  if (kluis.length) {
    await kluisOpen(page);
    for (const id of kluis) {
      if (id === "kluis") { await kluisOpen(page); await schermKlaar(page); }
      else { await page.goto(`${B}/kluis/#${id}`); await schermKlaar(page); if (await page.getByRole("button", { name: "Openen", exact: true }).count()) { await kluisOpen(page); await page.goto(`${B}/kluis/#${id}`); await schermKlaar(page); } }
      await bewaar(page, id, 1);
      const tweede = page.locator("#erbij").first();
      if (await tweede.count()) { try { await tweede.click({ timeout: 1200 }); await page.waitForTimeout(400); await bewaar(page, id, 2); await page.keyboard.press("Escape"); } catch { /* geen tweede scherm */ } }
    }
  }
  const ids = fs.readdirSync("web/beelden/apps").filter((f) => f.endsWith(".webp")).map((f) => f.replace(/-\d\.webp$/, ""));
  const lijst = Object.fromEntries([...new Set(ids)].sort().map((id) => [id, fs.existsSync(map(id, 2)) ? 2 : 1]));
  fs.writeFileSync("web/shared/appbeelden.js", `/** Plaatjes van de apps bij Meer. scripts/appbeelden.mjs maakt ze. */\nexport const BEELDEN = ${JSON.stringify(lijst, null, 2)};\n/** Apps die bovenaan de winkel uitgelicht staan, zolang je ze nog niet hebt. */\nexport const UITGELICHT = ["later-lezen", "mijn-auto", "chat", "papieren", "wiki", "pdf", "wachtwoorden", "pakketten"];\nexport const beeldenVan = (id) => Array.from({ length: BEELDEN[id] ?? 0 }, (_, i) => \`/beelden/apps/\${id}-\${i + 1}.webp\`);\n`);
  console.log("lijst", Object.keys(lijst).length);
} finally { await browser?.close(); server.kill(); }
