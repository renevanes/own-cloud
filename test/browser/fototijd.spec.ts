/** Tijd van foto's: zien wat er is rechtgezet, de oude tijden terugzetten en weer rechtzetten. */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";

const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
test("telefoon: wat er is rechtgezet, terug en weer goed", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await request.post("/__test/fototijd"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "#instellingen/fototijd"; });
  const scherm = page.locator('[data-sec="fototijd"].settings-sec'); await expect(scherm).toContainText("Bij 3 foto's stond de tijd verkeerd"); await expect(scherm).toContainText("Eerst 3 jul 2026, 14:00, goed is 12:00");
  await expect(scherm).toContainText("de tijd in Amsterdam"); await foto(page, "fototijd"); expect(await schermen(page)).toBeLessThan(1.01);
  await scherm.getByRole("button", { name: "Oude tijden terugzetten" }).click(); await expect(scherm).toContainText("hebben weer hun oude tijd");
  await page.evaluate(() => { location.hash = "#fotos"; }); await page.locator("#photoGrid img").first().click(); await expect(page.locator("#photoAnnotations, .foto-over").first()).toContainText("14:00"); await page.goBack();
  await page.evaluate(() => { location.hash = "#instellingen/fototijd"; }); await scherm.getByRole("button", { name: "Weer rechtzetten" }).click(); await expect(scherm).toContainText("Die zijn rechtgezet");
  expect(errors).toEqual([]);
});
