import { test, expect } from "@playwright/test";
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("Veiligheidscheck op de telefoon: kort, met wat beter kan, wat er gebeurde en overal uitloggen", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); const vragen: string[] = []; page.on("dialog", (d) => { vragen.push(d.message()); void d.accept(); });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.evaluate(() => { location.hash = "instellingen/veiligheid"; });
  const s = page.locator('.settings-sec[data-sec="veiligheid"]');
  await expect(s).toContainText("Zet de tweede inlogstap aan");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(900);
  await s.locator("summary", { hasText: "Wat er gebeurde" }).click(); await expect(s).toContainText("Ingelogd");
  await s.getByRole("button", { name: "Overal uitloggen" }).click();
  await expect(s.locator("[role=status]")).toHaveText("Alle andere apparaten zijn uitgelogd.");
  expect(vragen.join()).toMatch(/passkeys en goedgekeurde telefoons vervallen[\s\S]*met je wachtwoord/);
  await s.locator(".act a").first().click(); await expect(page.locator('.settings-sec[data-sec="beveiliging"]')).toBeVisible();
  expect(errors).toEqual([]);
});
