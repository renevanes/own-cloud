/** Foto's zoeken op wat erop staat: aanzetten onder het zoekveld, zoeken bij Foto's en in de zoekbalk, en weer uitzetten. */
import { test, expect, type Page } from "@playwright/test";

const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
test("telefoon: aanzetten, zoeken op wat je ziet, en uitzetten", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await request.post("/__test/faces"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "#fotos"; });
  const fotos = page.locator("#photoGrid img"), regel = page.locator("#fotoZoekregel"); await expect(fotos).toHaveCount(3); await expect(regel).toBeHidden();
  await page.locator("#photoTextSearch").fill("ruimtevaarder"); await expect(fotos).toHaveCount(0);
  await expect(regel).toContainText("wat er op je foto's staat"); await foto(page, "fotozoek-uit");
  await regel.getByRole("button", { name: "Aanzetten" }).click(); await expect(regel.getByRole("button")).toHaveCount(0);
  await request.post("/__test/drain-inhoud");
  await page.locator("#photoTextSearch").fill("een ruimtevaarder"); await expect(fotos).toHaveCount(3); await foto(page, "fotozoek-aan");
  await page.locator("#photoTextSearch").fill("olifant"); await expect(fotos).toHaveCount(0);
  await page.evaluate(() => { location.hash = "#zoeken"; }); await page.locator("#zoekQ").fill("astronaut"); await expect(page.locator(".zoek-foto")).toHaveCount(3);
  await page.evaluate(() => { location.hash = "#instellingen/fotozoeken"; });
  const scherm = page.locator('[data-sec="fotozoeken"].settings-sec'); await expect(scherm.getByRole("status")).toHaveText("Al je foto's zijn bekeken."); await foto(page, "fotozoek-scherm");
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThan(5);
  await scherm.getByRole("button", { name: "Uitzetten" }).click(); await expect(scherm.getByRole("button", { name: "Aanzetten" })).toBeVisible();
  expect(errors).toEqual([]);
});
