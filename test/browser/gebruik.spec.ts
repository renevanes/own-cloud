import { test, expect } from "@playwright/test";
test("de eigenaar kiest waarvoor de cloud is en zet een onderdeel uit; het blijft zo", async ({ page, request }) => {
  await request.post("/__test/reset"); await request.post("/__test/onderdeel"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); if (await page.locator("#loginUser").isVisible()) await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/inrichtcloud"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/gebruik"]').click();
  const root = page.locator('.settings-sec[data-sec="gebruik"]'), deel = root.locator('[data-deel="proefdeel"]');
  await expect(deel).not.toBeChecked(); await root.locator('input[value="zelfstandige"]').check(); await expect(deel).toBeChecked(); await expect(deel).toBeEnabled();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/gebruik.png` });
  await deel.uncheck(); await expect(deel).toBeEnabled(); await page.reload();
  await expect(root.locator('input[value="zelfstandige"]')).toBeChecked(); await expect(deel).not.toBeChecked();
});
