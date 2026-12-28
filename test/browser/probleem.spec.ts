/** "Probleem kopiëren": naast een foutmelding, bij Gezondheid, en het scherm bij Hulp. Het rapport zelf staat in test/problemen.test.ts. */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { vertaalBestand } from "../../src/taal/index.js";
import { kluisplek } from "../helpers/kluisplek.js";
import { naar, openOp } from "./toestel.js";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 }, permissions: ["clipboard-read", "clipboard-write"] });
test.beforeEach(async ({ request }) => { await request.post("/__test/reset"); });
const klembord = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
const STORING = "Er ging iets mis aan onze kant. Probeer het later opnieuw.";
async function bewaarContact(page: Page, naam = "Bram Vermeer") { const nieuw = page.locator("#tab-contacten").getByRole("button", { name: "Nieuw", exact: true }); if (!(await page.locator("#contactForm").isVisible())) await nieuw.click(); await page.locator("#contactForm input[name=name]").fill(naam); await page.locator("#contactForm button.primary").click(); }

test("naast de foutmelding staat de knop, en in het rapport staat waarom het misging", async ({ page, request }) => {
  const { kenmerk } = await (await request.post("/__test/probleem")).json();
  await openOp(page, "contacten"); await page.route("**/api/contacts", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 500, json: { error: STORING, kenmerk } }) : r.fallback()));
  await bewaarContact(page);
  await expect(page.locator("#contactMessage")).toHaveText(STORING);
  const knop = page.getByRole("button", { name: "Probleem kopiëren" }); await expect(knop).toHaveCount(1); await knop.scrollIntoViewIfNeeded(); await foto(page, "naast-melding");
  await knop.click(); await expect(page.locator("#melding")).toContainText("Gekopieerd. Plak het in je gesprek met Claude"); await foto(page, "gekopieerd");
  const t = await klembord(page);
  for (const deel of [`(kenmerk ${kenmerk})`, `Foutmelding: ${STORING}`, "Scherm: #contacten", "Verzoek: POST /api/contacts, antwoord 500", "Oorzaak: Error: SQLITE_FULL", "Cloud: versie ", "Wie: de eigenaar"]) expect(t).toContain(deel);
  expect(t).not.toContain("outside.test");

  await page.locator("#melding").getByRole("button", { name: "Bekijken" }).click();
  const root = page.locator('.settings-sec[data-sec="probleem"]'); await expect(root.locator("select option:checked")).toContainText(STORING);
  await root.locator("summary").click(); await expect(root.locator("pre")).toContainText("SQLITE_FULL");
  await foto(page, "bekijken");
  // De melding weg, dan ook de knop.
  await page.unroute("**/api/contacts"); await naar(page, "contacten"); await bewaarContact(page); await expect(page.locator(".probleem-knop")).toHaveCount(0);
});

test("een gewone weigering krijgt de knop pas als hij terugkomt", async ({ page }) => {
  await openOp(page, "contacten"); await page.route("**/api/contacts", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 400, json: { error: "Vul een geldig nummer in" } }) : r.fallback()));
  await bewaarContact(page); await expect(page.locator("#contactMessage")).toHaveText("Vul een geldig nummer in");
  await page.waitForTimeout(300); await expect(page.locator(".probleem-knop")).toHaveCount(0);
  await bewaarContact(page); await expect(page.locator(".probleem-knop")).toHaveCount(1);
});

test("een fout in een scherm na een tik staat onderin, met de knop", async ({ page }) => {
  await openOp(page, "contacten");
  await page.evaluate(() => { const b = document.createElement("button"); b.id = "stuk"; b.textContent = "Stuk"; b.style.cssText = "position:fixed;top:0;left:0;z-index:99"; b.onclick = () => { (undefined as any).map(); }; document.body.append(b); });
  await page.locator("#stuk").click();
  const m = page.locator("#melding"); await expect(m).toContainText("Er ging iets mis in dit scherm."); await foto(page, "melding-onderin");
  await m.getByRole("button", { name: "Probleem kopiëren" }).click(); await expect(m).toContainText("Gekopieerd.");
  const t = await klembord(page); expect(t).toContain("TypeError: Cannot read properties of undefined"); expect(t).toContain("Plek in de code:");
});

test("de app is op je toestel één bestand, en het rapport noemt toch het losse bestand met de regel", async ({ page }) => {
  await openOp(page, "contacten");
  await page.evaluate(async () => {
    const zin = "Dit album is er niet meer.", code = (await (await fetch("/app.js")).text()).split("\n"), regel = code.findIndex((r) => r.includes(zin)), waar = `${regel + 1}:${code[regel].indexOf(zin) + 1}`;
    const b = document.createElement("button"); b.id = "stuk"; b.textContent = "Stuk"; b.style.cssText = "position:fixed;top:0;left:0;z-index:99"; document.body.append(b);
    b.onclick = () => { const e = new TypeError("proef in een scherm"); e.stack = `TypeError: proef in een scherm\n    at switchTab (${location.origin}/app.js:${waar})`; throw e; };
  });
  const gevraagd = page.waitForResponse((r) => r.url().includes("/api/probleem/plek")); await page.locator("#stuk").click(); expect((await gevraagd).status()).toBe(200);
  const m = page.locator("#melding"); await m.getByRole("button", { name: "Probleem kopiëren" }).click(); await expect(m).toContainText("Gekopieerd.");
  expect(await klembord(page)).toMatch(/at switchTab \(\/schermen\/tabs\.js:\d+\)/);
});

test("Probleem doorgeven bij Hulp: een kort scherm, met je eigen woorden erbij", async ({ page }) => {
  await openOp(page, "instellingen/hulp"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/probleem"]').click();
  const root = page.locator('.settings-sec[data-sec="probleem"]'); await expect(root.locator("select")).toHaveCount(0);
  await root.locator("textarea").fill("Ik tik op een foto en hij opent niet"); await foto(page, "scherm");
  await root.getByRole("button", { name: "Kopiëren", exact: true }).click(); await expect(root.getByRole("status")).toHaveText("Gekopieerd. Je kunt het nu plakken.");
  const t = await klembord(page); expect(t).toContain("In mijn woorden: Ik tik op een foto en hij opent niet"); expect(t).toMatch(/Laatste schermen: #instellingen\/probleem, #instellingen\/hulp/);
});

test("Gezondheid: met één tik alle punten die aandacht vragen", async ({ page }) => {
  const punt = (id: string, status: string) => ({ id, group: "Mail", status, title: `Titel ${id}`, detail: `Uitleg ${id}` });
  await page.route("**/api/health*", (r) => r.fulfill({ json: { checks: [punt("een", "fail"), punt("twee", "warn"), punt("drie", "ok")], checkedAt: Date.now(), summary: { fail: 1, warn: 1, ok: 1 } } }));
  await openOp(page, "instellingen/gezondheid"); await page.getByRole("button", { name: "Problemen kopiëren" }).click(); await expect(page.locator("#melding")).toContainText("Gekopieerd."); await foto(page, "gezondheid");
  const t = await klembord(page); expect(t).toContain("- Probleem, Titel een: Uitleg een [een]"); expect(t).toContain("- Waarschuwing, Titel twee"); expect(t).not.toContain("Titel drie");
});

test("in de app gaat het via Android, met wat de telefoon ervan weet", async ({ page }) => {
  await page.addInitScript(() => { const w = window as any; w.gaf = []; w.EigenPhone = { info: () => JSON.stringify({ version: "1.300", device: "Fairphone 5", android: "16", sync: { error: "HTTP 502" } }), foutlog: () => "CRASH NullPointerException", kopieer: (t: string) => { w.gaf.push(t); return true; }, deel: (t: string) => w.gaf.push(`deel ${t}`) }; });
  await openOp(page, "instellingen/probleem"); const root = page.locator('.settings-sec[data-sec="probleem"]');
  await root.getByRole("button", { name: "Kopiëren", exact: true }).click(); await root.getByRole("button", { name: "Delen" }).click();
  const [kopie, deel] = await page.evaluate(() => (window as any).gaf), zonderTijd = (t: string) => t.replace(/Gemaakt: .*/, "Gemaakt:"); expect(zonderTijd(deel)).toBe(zonderTijd(`deel ${kopie}`)); // tussen de twee tikken kan een seconde verspringen
  for (const x of ["App: versie 1.300, Fairphone 5, Android 16", "- Ophalen: HTTP 502", "- Foutlogboek: CRASH NullPointerException"]) expect(kopie).toContain(x);
});

test("ligt je cloud eruit, dan zegt het startscherm van de app waarom", async ({ page }) => {
  const ORIGIN = "https://appassets.androidplatform.net";
  await page.route(`${ORIGIN}/**`, (r) => { const pad = new URL(r.request().url()).pathname, f = [`android/app/src/main/www${pad}`, `web-console${pad}`, `web${pad}`].find((x) => existsSync(x)); return !f ? r.fulfill({ status: 404 }) : /\.(js|html)$/.test(f) ? r.fulfill({ contentType: f.endsWith("html") ? "text/html" : "text/javascript", body: vertaalBestand("nl", f, readFileSync(f, "utf8")) }) : r.fulfill({ path: f }); });
  await page.addInitScript(() => { const w = window as any, niets = () => {}; w.EigenPhone = { ...Object.fromEntries(["connect", "retry", "openOnPhone", "forget"].map((n) => [n, niets])), clouds: () => "[]", foutlog: () => "", info: () => JSON.stringify({ cloud: "https://cloud.voorbeeld.nl", version: "1.300", device: "Fairphone 5", android: "16" }),
    bereikbaar: () => dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "bereikbaar", ok: false, internet: true, waarom: "HTTP 502", sinds: Date.now() - 6e5 } })), kopieer: (t: string) => { w.gaf = t; return true; } }; });
  await page.goto(`${ORIGIN}/start.html#offline`); await page.evaluate(() => (window as any).EigenPhone.bereikbaar());
  await foto(page, "startscherm"); await page.locator("#doorgeven").click(); await expect(page.locator("#doorgeven")).toHaveText("Gekopieerd, plak het bij Claude");
  const t = await page.evaluate(() => (window as any).gaf); for (const x of ["Je cloud is niet bereikbaar", "Adres: https://cloud.voorbeeld.nl", "Waarom: HTTP 502", "Internet op de telefoon: ja"]) expect(t).toContain(x);
});

test("Beheer: bij een weigering, bij een test die niet lukt en als het starten blijft steken", async ({ page }) => {
  const map = kluisplek();
  Object.assign(process.env, { EIGEN_CONSOLE_LOCAL: "1", ...Object.fromEntries(["EIGEN_DESEC_URL", "EIGEN_DIENST_URL", "EIGEN_AANBIEDERS_URL", "EIGEN_GITHUB_API", "EIGEN_DOH_URLS"].map((k) => [k, "http://127.0.0.1:1"])) });
  const { buildConsole } = await import("../../src/console/server.js"), app = await buildConsole();
  try {
    await app.listen({ port: 0, host: "127.0.0.1" }); const url = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    await page.goto(url);
    await page.evaluate(async () => { const r = await fetch("/api/setup/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ domain: "voorbeeld.test", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: "a@elders.example", passphrase: "vier losse woorden hier" }) }); if (!r.ok) throw new Error(await r.text()); });
    const knop = page.locator(".probleem-knop"), kopie = async () => { await knop.click(); await expect(knop).toHaveText("Gekopieerd, plak het bij Claude"); return klembord(page); };
    // Een test bij de opslag: het antwoord zelf is goed, een stap niet. De sleutel die je invulde gaat niet mee.
    let antwoord: object = { status: 200, json: { ok: false, steps: [{ label: "Verbinding", ok: true }, { label: "Schrijven", ok: false, detail: "AccessDenied voor SCWABCDEFGH123456789" }] } };
    await page.route("**/api/stores", (r) => (r.request().method() === "POST" ? r.fulfill(antwoord) : r.fallback()));
    await page.goto(`${url}/#opslag`); await page.reload();
    const koppel = async () => { for (const n of ["accessKey", "secretKey"]) { const v = page.locator(`#f [name=${n}]`); if (await v.isVisible()) await v.fill("heel-geheim-123456"); } await page.getByRole("button", { name: "Koppelen en testen" }).click(); };
    await koppel(); await expect(page.locator("#res li")).toHaveCount(2); await expect(page.locator("#res + .probleem-knop")).toHaveCount(1); await foto(page, "beheer");
    let t = await kopie(); for (const x of ["Foutmelding: Schrijven", "Gelukt: Verbinding", "Mislukt: Schrijven, AccessDenied voor [geheim]", "Waar: Beheer op de computer", "Scherm: #opslag"]) expect(t).toContain(x); expect(t).not.toContain("heel-geheim");
    antwoord = { status: 400, json: { error: "De aanbieder kent deze sleutel niet" } };
    await koppel(); await expect(page.locator("#f .msg")).toHaveText("De aanbieder kent deze sleutel niet"); await expect(knop).toHaveCount(1); expect(await kopie()).toContain("Verzoek: POST /api/stores, antwoord 400");
    // Het overzicht, als het starten blijft steken.
    await page.route("**/api/state", async (r) => r.fulfill({ json: { ...await (await r.fetch()).json(), done: true, step: "klaar" } }));
    await page.route("**/api/status", (r) => r.fulfill({ json: { state: "new", launch: { done: false, steps: [{ id: "a", label: "Server aanmaken", state: "done" }, { id: "b", label: "Installeren", state: "fail", detail: "geen antwoord na 15 minuten" }, { id: "c", label: "Klaar", state: "wait" }] } } }));
    await page.goto(`${url}/#`); await page.reload(); await expect(page.locator("ol.progress")).toBeVisible(); await foto(page, "beheer-starten");
    t = await kopie(); expect(t).toContain("Mislukt: Installeren, geen antwoord na 15 minuten"); expect(t).not.toContain("Klaar");
  } finally { await app.close(); rmSync(map, { recursive: true, force: true }); }
});
