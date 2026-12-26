import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";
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

test("Veiligheidscheck zegt welk apparaat er nieuw inlogde, en Dat was ik haalt het weg", async ({ page, playwright }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const ander = await playwright.request.newContext({ baseURL: ADRES, userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0" });
  expect((await ander.post("/api/login", { data: { password: "browser-test-password" } })).ok()).toBe(true); await ander.dispose();
  await page.evaluate(() => { location.hash = "instellingen/veiligheid"; });
  const p = page.locator('.settings-sec[data-sec="veiligheid"] .checks > li', { hasText: "een nieuw" });
  await expect(p).toContainText("Firefox op Linux · adres");
  if (process.env.FOTO) await page.screenshot({ path: process.env.FOTO });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await p.getByRole("button", { name: "Dat was ik" }).click();
  await expect(p).toHaveCount(0); await expect(page.locator('.settings-sec[data-sec="veiligheid"] [role=status]')).toContainText("Genoteerd");
});
