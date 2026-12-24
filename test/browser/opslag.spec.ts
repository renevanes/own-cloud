import { test, expect } from "@playwright/test";
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset"); await request.post("/__test/opslag");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("opslag op de telefoon: verdeling, opruimen na een vraag, dubbele weg, en een groot item weggooien en terughalen", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator('[data-tab="instellingen"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/voorkeuren"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/bewaren"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/opslaggebruik"]').click();
  const root = page.locator('.settings-sec[data-sec="opslaggebruik"]');
  await expect(root.locator('[role="meter"]')).toHaveAttribute("aria-valuenow", /\d+/); await expect(root).toContainText("De applicatie zelf");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon.png`, fullPage: true });
  await root.locator("summary", { hasText: "Wat jij bewaart" }).click(); await expect(root.locator("details[open] .opslag-delen li")).toHaveCount(3);
  await root.locator("summary", { hasText: "Opruimen" }).click();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-opruimen.png` });
  const leeg = root.locator('[data-wis="mailprullenbak"]');
  page.once("dialog", (d) => void d.dismiss()); await leeg.click(); await expect(leeg).toBeEnabled();
  page.once("dialog", (d) => void d.accept()); await leeg.click(); await expect(page.locator("#melding")).toContainText("Opgeruimd"); await expect(leeg).toHaveCount(0);

  await root.locator("summary", { hasText: "Dubbele bestanden" }).click(); await expect(root).toContainText("Blijft: Offerte.pdf");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-dubbel.png` });
  await root.getByRole("button", { name: "Alle dubbele weggooien" }).click(); await expect(root).toContainText("Je hebt geen dubbele bestanden.");

  await root.locator("summary", { hasText: "Grootste eerst" }).click(); const eerste = root.locator("[data-open]").first(); await expect(eerste).toContainText("Vakantiefilm");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-groot.png` });
  await root.locator("[data-weg]").first().click(); await expect(eerste).not.toContainText("Vakantiefilm");
  await page.locator("#melding button").click(); await expect(eerste).toContainText("Vakantiefilm");
  if (process.env.SCHERM) { await page.setViewportSize({ width: 1100, height: 900 }); await page.reload(); await expect(root.locator("[data-open]").first()).toBeVisible(); await page.screenshot({ path: `${process.env.SCHERM}/computer.png`, fullPage: true }); }
  expect(errors).toEqual([]);
});
