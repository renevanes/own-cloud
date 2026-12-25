import { test, expect } from "@playwright/test";

test("klanten uit een lijst van Excel: eerst kijken, dan toevoegen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); await request.post("/api/klanten", { headers, data: { naam: "Bakker Bart" } }); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/kl-${n}.png` }); } };
  await page.goto("/#werk/klanten"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await page.locator('[data-doe="klantlijst"]').click(); await foto("lijst"); const dlg = page.locator("#werkDlg"), kies = dlg.locator("[name=lijst]"), knop = dlg.locator("button.primary");
  await kies.setInputFiles({ name: "klanten.xlsx", mimeType: "", buffer: Buffer.from("PK") }); await knop.click(); await expect(dlg.locator(".error")).toContainText("eerst als csv");
  // Zoals Excel hem bewaart: geen utf-8.
  await kies.setInputFiles({ name: "klanten.csv", mimeType: "text/csv", buffer: Buffer.from("Naam;Plaats;Saldo\r\nCafé <b>Zoë</b>;Utrecht;5\r\nBakker Bart;Zeist;1\r\nTweede;Ede;1\r\n;Leeg;1\r\n", "latin1") }); await knop.click();
  await expect(dlg).toContainText("2 klanten erbij"); await expect(dlg).toContainText("Café <b>Zoë</b>"); await expect(dlg).toContainText("Eén klant heb je al"); await expect(dlg).toContainText("Saldo"); await foto("bekijk");
  expect((await (await request.get("/api/klanten", { headers })).json()).items).toHaveLength(1); await knop.click(); await expect(dlg).toBeHidden(); await expect(page.locator("#klantLijst > li")).toHaveCount(3); await foto("klaar");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
