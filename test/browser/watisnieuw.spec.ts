/** Na een update: de korte lijst bovenaan Instellingen (web/features/watisnieuw.js). Een tik opent Wat is er nieuw, Weg haalt hem weg. */
import { test, expect, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { naarRust } from "./toestel.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const KAART = "[data-wn-kort]", ZIN = "Bij Profiel zie je wat je zelf anders koos.", MERK = ".wn-wijs";
type Zin = { versie: string; regels: string[]; plek?: (string | null)[] };
const log = (versies: Zin[]) => versies.map((v) => ({ ...v, datum: "2026-12-31" }));

async function open(page: Page, s: { lijst?: Zin[]; versie?: string; gezien?: { cloud: string | null; app: string | null }; merken?: { cloud: string | null; app: string | null }; lid?: boolean; app?: { versie: string; log: Zin[] } } = {}) {
  const versie = s.versie ?? "1.390", lijst = s.lijst ?? log([{ versie: "1.390", regels: [ZIN, "Foto's openen sneller."] }, { versie: "1.389", regels: ["Kleine verbeteringen en reparaties."] }]);
  await page.request.post("/__test/reset"); await page.addInitScript(volgLaden);
  if (s.gezien) await page.addInitScript((g) => { localStorage.setItem("watnieuw.gezien", JSON.stringify(g)); }, s.gezien);
  if (s.merken) await page.addInitScript((g) => { localStorage.setItem("watnieuw.merken", JSON.stringify(g)); }, s.merken);
  if (s.app) await page.addInitScript((a) => { (window as any).EigenPhone = { info: () => JSON.stringify({ version: a.versie, backgroundLogin: true, updates: { on: true, status: {} }, notify: { all: false }, backup: {}, calendar: {} }), versies: () => JSON.stringify({ app: a.log.map((v) => ({ version: v.versie, date: "2026-12-31", changes: v.regels, ...(v.plek ? { plek: v.plek } : {}) })), straks: null }) }; }, s.app);
  for (const pad of ["login/info", "me"]) await page.route(`**/api/${pad}`, async (r) => { const a = await r.fetch(), json = await a.json(); if (s.lid && pad === "me" && json.user) json.user = { ...json.user, owner: false }; return r.fulfill({ response: a, json: { ...json, version: versie } }); });
  await page.route("**/api/watnieuw*", (r) => r.request().method() === "GET" ? r.fulfill({ json: { cloud: versie, aantal: lijst.length, meer: false, lijst } }) : r.continue());
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await naarRust(page, "#instellingen");
  return page.locator(KAART);
}

test("de eerste keer op dit apparaat: geen lijst, alles is nieuw", async ({ page }) => {
  const kaart = await open(page);
  await expect(kaart).toHaveCount(0); await expect(page.locator("#beginList")).toBeVisible();
});

test("na een update van je cloud: korte lijst, een tik opent Wat is er nieuw", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null } });
  await expect(kaart).toBeVisible(); await expect(kaart).toContainText("Wat is nieuw in je cloud, versie 1.390"); await expect(kaart).toContainText(ZIN);
  await expect(kaart).not.toContainText("Kleine verbeteringen");
  expect(await page.locator("[data-sec=begin]").evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)))).toEqual([]);
  await kaart.locator("a.wn-kort-tik").click(); await expect(page).toHaveURL(/#instellingen\/watnieuw$/); await expect(page.locator('section[data-sec="watnieuw"]')).toBeVisible();
  await naarRust(page, "#instellingen"); await expect(page.locator(KAART)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Weg: de lijst blijft weg", async ({ page }) => {
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null } });
  await expect(kaart).toBeVisible(); await kaart.getByRole("button", { name: "Weg" }).click(); await expect(page.locator(KAART)).toHaveCount(0);
  await naarRust(page, "#vandaag"); await naarRust(page, "#instellingen"); await expect(page.locator(KAART)).toHaveCount(0);
});

test("alleen reparaties: geen korte lijst", async ({ page }) => {
  await open(page, { gezien: { cloud: "1.389", app: null }, lijst: log([{ versie: "1.390", regels: ["Kleine verbeteringen en reparaties."] }]) });
  await expect(page.locator(KAART)).toHaveCount(0);
});

test("de app is nieuwer dan je cloud: de lijst zegt dat het om de app gaat", async ({ page }) => {
  await open(page, { versie: "1.390", gezien: { cloud: "1.390", app: "1.390" }, app: { versie: "1.391", log: log([{ versie: "1.391", regels: ["De app bewaart je laatste zoekopdracht."] }, { versie: "1.390", regels: [ZIN] }]) } });
  const kaart = page.locator(KAART);
  await expect(kaart).toContainText("Wat is nieuw in de app, versie 1.391"); await expect(kaart).toContainText("De app bewaart je laatste zoekopdracht.");
});

const PROFIEL = log([{ versie: "1.390", regels: [ZIN, "Foto's openen sneller."], plek: ["#instellingen/profiel", null] }, { versie: "1.389", regels: ["Kleine verbeteringen en reparaties."] }]);
const nieuwBij = (page: Page, naam: string) => page.locator(".settings-sec:not([hidden]) .meer-row", { hasText: naam }).locator(MERK);

test("een zin met een plek: knop erheen, en nieuw langs de hele weg", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null }, lijst: PROFIEL });
  await expect(kaart).toBeVisible(); await expect(kaart.getByRole("link", { name: "Naar Profiel" })).toBeVisible();
  await expect(kaart.getByRole("link", { name: "Naar Profiel" })).toHaveCount(1);
  await expect(nieuwBij(page, "Mijn cloud")).toHaveText("nieuw");
  await expect(page.locator("#beginList").getByText("nieuw", { exact: true })).toHaveCount(1);
  await naarRust(page, "#instellingen/mijncloud"); await expect(nieuwBij(page, "Servers en aanbieders")).toHaveText("nieuw");
  await naarRust(page, "#instellingen/plekken"); await expect(nieuwBij(page, "Profiel")).toHaveText("nieuw");
  await naarRust(page, "#instellingen"); await kaart.getByRole("link", { name: "Naar Profiel" }).click();
  await expect(page).toHaveURL(/#instellingen\/profiel$/); await expect(page.locator('section[data-sec="profiel"]')).toBeVisible();
  await naarRust(page, "#instellingen"); await expect(page.locator(KAART)).toHaveCount(0); await expect(nieuwBij(page, "Mijn cloud")).toHaveText("nieuw");
  expect(errors).toEqual([]);
});

test("Weg haalt de lijst weg, het merk blijft", async ({ page }) => {
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null }, lijst: PROFIEL });
  await expect(kaart).toBeVisible(); await kaart.getByRole("button", { name: "Weg" }).click(); await expect(page.locator(KAART)).toHaveCount(0);
  await expect(nieuwBij(page, "Mijn cloud")).toHaveText("nieuw");
  await naarRust(page, "#vandaag"); await naarRust(page, "#instellingen"); await expect(page.locator(KAART)).toHaveCount(0); await expect(nieuwBij(page, "Mijn cloud")).toHaveText("nieuw");
});

test("een zin zonder plek, en een oude versie zonder plek, krijgen geen merk", async ({ page }) => {
  await open(page, { gezien: { cloud: "1.388", app: null }, lijst: log([{ versie: "1.390", regels: [ZIN, "Foto's openen sneller."] }, { versie: "1.389", regels: ["Iets van vroeger."] }]) });
  await expect(page.locator(KAART)).toBeVisible(); await expect(page.locator(KAART).getByRole("link", { name: /^Naar / })).toHaveCount(0);
  await expect(page.locator(`#beginList ${MERK}`)).toHaveCount(0);
});

test("iemand anders in de cloud krijgt geen merk en geen knop naar Profiel", async ({ page }) => {
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null }, lijst: PROFIEL, lid: true });
  await expect(kaart).toBeVisible(); await expect(kaart).toContainText(ZIN);
  await expect(kaart.getByRole("link", { name: "Naar Profiel" })).toHaveCount(0);
  await expect(page.locator("#beginList").getByText("Mijn cloud")).toHaveCount(0);
  await expect(page.locator(`#beginList ${MERK}`)).toHaveCount(0);
});

test("een nieuwe keuze bij Mail wijst Mail aan, voor wie Mail gebruikt", async ({ page }) => {
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null }, lijst: log([{ versie: "1.390", regels: ["Bij Mail kun je een bericht later versturen."], plek: ["#mail"] }]) });
  await expect(kaart.getByRole("link", { name: "Naar Mail" })).toBeVisible();
  await expect(page.locator('.tabs [data-tab="mail"] .wn-wijs')).toHaveText("nieuw");
  await kaart.getByRole("link", { name: "Naar Mail" }).click(); await expect(page).toHaveURL(/#mail$/);
});

const DAG = 24 * 60 * 60 * 1000;
const metKwam = (kwam: number, datum = "2026-01-01") => [{ versie: "1.390", datum, kwam, regels: [ZIN, "Foto's openen sneller."], plek: ["#instellingen/profiel", null] }, { versie: "1.389", datum, regels: ["Kleine verbeteringen en reparaties."] }];

test("na twee weken, gerekend vanaf toen jouw cloud de versie kreeg, is het merk weg", async ({ page }) => {
  await open(page, { gezien: { cloud: "1.388", app: null }, merken: { cloud: "1.388", app: null }, lijst: metKwam(Date.now() - 15 * DAG) });
  await expect(page.locator(KAART)).toHaveCount(0);
  await expect(page.locator(`#beginList ${MERK}`)).toHaveCount(0);
});

test("een versie die lang geleden uitkwam, maar die jouw cloud gisteren kreeg, wijst nog", async ({ page }) => {
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null }, lijst: metKwam(Date.now() - DAG, "2026-01-01") });
  await expect(kaart).toBeVisible();
  await expect(nieuwBij(page, "Mijn cloud")).toHaveText("nieuw");
});

test("Niet meer wijzen haalt de merken weg, de geschiedenis blijft", async ({ page }) => {
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null }, lijst: PROFIEL });
  await expect(kaart).toBeVisible(); await kaart.getByRole("button", { name: "Niet meer wijzen" }).click();
  await expect(page.locator(KAART)).toHaveCount(0); await expect(page.locator(`#beginList ${MERK}`)).toHaveCount(0);
  await naarRust(page, "#instellingen/watnieuw"); await expect(page.locator('section[data-sec="watnieuw"]')).toContainText("Versie 1.390");
  await expect(page.locator('section[data-sec="watnieuw"] [data-wn="wijzen"]')).not.toBeChecked();
});

test("Nieuwe dingen aanwijzen: uit haalt de merken weg, weer aan brengt ze terug", async ({ page }) => {
  await open(page, { gezien: { cloud: "1.388", app: null }, merken: { cloud: "1.388", app: null }, lijst: PROFIEL });
  await expect(nieuwBij(page, "Mijn cloud")).toHaveText("nieuw");
  await naarRust(page, "#instellingen/watnieuw");
  const keuze = page.locator('section[data-sec="watnieuw"] [data-wn="wijzen"]');
  await expect(keuze).toBeChecked();
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/watnieuw/wijzen") && r.request().method() === "PUT"), keuze.uncheck()]);
  await naarRust(page, "#instellingen"); await expect(page.locator(`#beginList ${MERK}`)).toHaveCount(0);
  await naarRust(page, "#instellingen/watnieuw");
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/watnieuw/wijzen") && r.request().method() === "PUT"), keuze.check()]);
  await naarRust(page, "#instellingen"); await expect(nieuwBij(page, "Mijn cloud")).toHaveText("nieuw");
});

test("Weg: later staat de korte lijst weer bovenaan Wat is er nieuw", async ({ page }) => {
  const kaart = await open(page, { gezien: { cloud: "1.388", app: null }, lijst: PROFIEL });
  await expect(kaart).toBeVisible(); await kaart.getByRole("button", { name: "Weg" }).click(); await expect(page.locator(KAART)).toHaveCount(0);
  await naarRust(page, "#instellingen/watnieuw");
  const opnieuw = page.locator('section[data-sec="watnieuw"] [data-wn-opnieuw]');
  await expect(opnieuw).toContainText(ZIN); await expect(opnieuw.getByRole("link", { name: "Naar Profiel" })).toBeVisible();
  await naarRust(page, "#instellingen"); await expect(page.locator(".versie-voet [data-wn-versie]")).toHaveText("Wat is nieuw");
});
