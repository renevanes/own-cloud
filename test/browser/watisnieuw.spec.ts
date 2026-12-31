/** Na een update: de korte lijst bovenaan Instellingen (web/features/watisnieuw.js). Een tik opent Wat is er nieuw, Weg haalt hem weg. */
import { test, expect, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { naarRust } from "./toestel.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const KAART = "[data-wn-kort]", ZIN = "Bij Profiel zie je wat je zelf anders koos.";
const log = (versies: { versie: string; regels: string[] }[]) => versies.map((v) => ({ ...v, datum: "2026-12-31" }));

async function open(page: Page, s: { lijst?: { versie: string; regels: string[] }[]; versie?: string; gezien?: { cloud: string | null; app: string | null }; app?: { versie: string; log: { versie: string; regels: string[] }[] } } = {}) {
  const versie = s.versie ?? "1.390", lijst = s.lijst ?? log([{ versie: "1.390", regels: [ZIN, "Foto's openen sneller."] }, { versie: "1.389", regels: ["Kleine verbeteringen en reparaties."] }]);
  await page.request.post("/__test/reset"); await page.addInitScript(volgLaden);
  if (s.gezien) await page.addInitScript((g) => { localStorage.setItem("watnieuw.gezien", JSON.stringify(g)); }, s.gezien);
  if (s.app) await page.addInitScript((a) => { (window as any).EigenPhone = { info: () => JSON.stringify({ version: a.versie, backgroundLogin: true, updates: { on: true, status: {} }, notify: { all: false }, backup: {}, calendar: {} }), versies: () => JSON.stringify({ app: a.log.map((v) => ({ version: v.versie, date: "2026-12-31", changes: v.regels })), straks: null }) }; }, s.app);
  for (const pad of ["login/info", "me"]) await page.route(`**/api/${pad}`, async (r) => { const a = await r.fetch(); return r.fulfill({ response: a, json: { ...await a.json(), version: versie } }); });
  await page.route("**/api/watnieuw*", (r) => r.fulfill({ json: { cloud: versie, aantal: lijst.length, meer: false, lijst } }));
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
  await kaart.locator("a").click(); await expect(page).toHaveURL(/#instellingen\/watnieuw$/); await expect(page.locator('section[data-sec="watnieuw"]')).toBeVisible();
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
