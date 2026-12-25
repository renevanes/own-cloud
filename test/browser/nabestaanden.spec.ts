import { test, expect, type Page } from "@playwright/test";

const errors: string[] = [], past = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
test.beforeEach(async ({ request, page }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => void d.accept());
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(async () => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); });
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

test("iemand kiezen, het blad krijgen, en stoppen als er te vroeg om toegang wordt gevraagd", async ({ page, browser }) => {
  const scherm = page.locator('[data-sec="nabestaanden"].settings-sec'), dlg = page.locator("#nabestaandeDlg");
  await page.evaluate(() => { location.hash = "#instellingen/nabestaanden"; }); await scherm.locator("[data-nieuw]").click();
  await dlg.locator("[name=naam]").fill("Tim"); await dlg.getByLabel("Mail", { exact: true }).check(); expect(await past(page)).toBe(true); await dlg.locator("button.primary").click();
  const code = (await dlg.locator(".nabestaande-code").textContent())!; expect(code).toMatch(/^(\w{4}-){4}\w{4}$/); expect(await dlg.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true); await dlg.locator("[data-close]").click(); await expect(scherm).toContainText("Tim");

  const tim = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await tim.goto("/d/nabestaanden");
  await tim.locator("[name=code]").fill(code.toLowerCase()); await tim.locator("button").click(); await expect(tim.locator("h1")).toContainText("De gegevens van"); expect(await past(tim)).toBe(true);
  await tim.locator("button").click(); await expect(tim.locator("h1")).toHaveText("Je vraag is binnen");

  await page.evaluate(() => { location.hash = "#vandaag"; }); await page.evaluate(() => { location.hash = "#instellingen/nabestaanden"; });
  await expect(scherm.locator(".nabestaande-vraag")).toContainText("Tim vraagt toegang"); await scherm.locator("[data-stop]").click(); await expect(scherm.locator(".nabestaande-vraag")).toHaveCount(0);
  await tim.reload(); await expect(tim.locator("h1")).toContainText("De gegevens van"); await tim.context().close();
  await scherm.locator("[data-wie]").click(); await dlg.locator("a.meer-row").click(); await expect(page.locator(".voorbeeld")).toContainText("Zo ziet Tim het straks"); await expect(page.locator("h1")).toContainText("De gegevens van"); expect(await past(page)).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/voorbeeld.png` });
  await page.locator(".voorbeeld a").click(); await expect(scherm.locator("[data-wie]")).toBeVisible();
  await scherm.locator("[data-wie]").click(); await dlg.locator("[data-weg]").click(); await expect(scherm.locator("[data-wie]")).toHaveCount(0);
});
