import { test, expect } from "@playwright/test";

test("klaarzetten: kiezen, zien wat er komt en neerzetten", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }));
  await page.goto("/#instellingen/inrichtcloud"); await page.reload(); await page.locator('a[href="#instellingen/klaarzetten"]:visible').click();
  const sec = page.locator('.settings-sec[data-sec="klaarzetten"]'); await sec.locator('[data-set="kantoor"]').click(); await expect(sec).toContainText("Offertes, Contracten");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/sets.png` });
  await sec.locator('[value="agendas"]').uncheck(); await sec.locator("button.primary").click(); await expect(sec).toContainText("Het staat klaar");
  await sec.locator('a[href="#bestanden"]').click(); await expect(page.locator("#fileList")).toContainText("Kantoor");
  await page.goto("/#instellingen/klaarzetten"); await sec.locator('[data-set="kantoor"]').click(); await expect(sec.locator('[value="mappen"]')).toBeDisabled(); await expect(sec.locator('[value="agendas"]')).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
