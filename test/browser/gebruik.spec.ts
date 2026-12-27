import { test, expect } from "@playwright/test";
test("de eigenaar kiest waarvoor de cloud is en zet een app uit bij Meer; het blijft zo", async ({ page, request }) => {
  await request.post("/__test/reset"); await request.post("/__test/onderdeel"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); if (await page.locator("#loginUser").isVisible()) await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/inrichtcloud"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/gebruik"]').click();
  const root = page.locator('.settings-sec[data-sec="gebruik"]'), aan = root.locator("p", { hasText: "Nu staat aan" });
  await root.locator('input[value="zelfstandige"]').check(); await expect(aan).toContainText("Proefdeel");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/gebruik.png` });
  await root.locator('a[href="#meer"]').click(); await page.locator("#meerZoek").fill("proefdeel"); await page.locator('#meerList a[href="#meer/proefdeel"]').click(); await page.locator("#meerApp [data-weg]").click(); await expect(page.locator("#meerApp [data-erbij]")).toBeVisible();
  await page.goto("/#instellingen/gebruik"); await page.reload(); await expect(root.locator('input[value="zelfstandige"]')).toBeChecked(); await expect(root).toContainText("Apps kiezen bij Meer"); await expect(root).not.toContainText("Proefdeel");
});
