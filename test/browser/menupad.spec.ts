/** Kwam je via zoeken op een scherm, dan staat erboven waar het in het menu zit, en kun je daar verder (web/features/terug.js). */
import { test, expect, type Page } from "@playwright/test";

const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => { expect(fouten).toEqual([]); });
const scherm = (page: Page, sec: string) => page.locator(`.settings-sec[data-sec="${sec}"]`);
async function zoekEnOpen(page: Page, q: string, naar: string) {
  await page.evaluate(() => { location.hash = "#zoeken"; }); await page.locator("#zoekQ").fill(q);
  await page.locator("#zoekLijst [data-soort=instellingen]", { hasText: naar }).first().click();
}

for (const [naam, maat, terug] of [["telefoon", { width: 360, height: 740 }, "#kopTerug"], ["computer", { width: 1280, height: 800 }, "#secBack"]] as const) test(`${naam}: na zoeken terug naar de resultaten, of verder in het menu`, async ({ page }) => {
  await page.setViewportSize(maat); const pad = page.locator("#menuPad");
  await zoekEnOpen(page, "gebruikers", "Gebruikers"); await expect(scherm(page, "gebruikers")).toBeVisible();
  await expect(pad.locator("a")).toHaveText(["Meer", "Mijn cloud", "Mensen"]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/menupad-${naam}.png` });
  // De pijl gaat nog steeds naar je zoekresultaten.
  await page.locator(terug).click(); await expect(page.locator("#zoekQ")).toHaveValue("gebruikers"); await expect(page.locator("#zoekLijst")).toBeVisible();
  // Via het pad kom je in het menu, en van daar loopt de pijl gewoon omhoog.
  await zoekEnOpen(page, "gebruikers", "Gebruikers"); await pad.getByText("Mensen").click();
  await expect(scherm(page, "mensen")).toBeVisible(); await expect(pad).toBeHidden();
  await page.locator(terug).click(); await expect(scherm(page, "mijncloud")).toBeVisible(); await expect(pad).toBeHidden();
  await page.locator(terug).click(); await expect(scherm(page, "meer")).toBeVisible();
  // Helemaal bovenaan brengt de terugveeg je alsnog bij wat je zocht.
  await page.evaluate(() => (window as any).__eigenBack()); await expect(page.locator("#zoekQ")).toHaveValue("gebruikers"); await expect(page.locator("#tab-zoeken")).toBeVisible();
});

test("door het menu zelf staat er geen pad: daar is de pijl genoeg", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 }); await page.locator('[data-tab="instellingen"]').click();
  for (const sec of ["mijncloud", "mensen", "gebruikers"]) { await page.locator(`.settings-sec:not([hidden]) a[href="#instellingen/${sec}"]`).click(); await expect(scherm(page, sec)).toBeVisible(); await expect(page.locator("#menuPad")).toBeHidden(); }
});

test("ook bij Waar draait je cloud, en achter een tandwiel begint het pad bij het onderdeel", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 }); const naar = (h: string) => page.evaluate((x) => { location.hash = x; }, h), pad = page.locator("#menuPad a");
  await naar("zoeken"); await naar("nodes"); await expect(page.locator("#tab-nodes")).toBeVisible();
  await expect(pad).toHaveText(["Meer", "Mijn cloud", "Servers en aanbieders"]); await expect(pad.first()).toBeInViewport();
  await pad.last().click(); await expect(scherm(page, "plekken")).toBeVisible();
  await naar("zoeken"); await naar("instellingen/postvakken"); await expect(pad).toHaveText(["Mail", "Instellingen van Mail"]);
  await pad.first().click(); await expect(page.locator("#tab-mail")).toBeVisible();
});
