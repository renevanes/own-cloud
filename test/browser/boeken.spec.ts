import { test, expect } from "@playwright/test";

test("een boekingspagina maken, en als bezoeker een moment kiezen en afzeggen", async ({ page, request, browser }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.goto("/#agenda"); await page.reload(); const dlg = page.locator("#gezinDlg");
  await page.locator("#dayList [data-agendas]").click(); await dlg.locator("[data-boeken]").click();
  await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.getByRole("button", { name: "Aanzetten" }).click();
  await dlg.locator("[name=titel]").fill("Kennismaken"); await dlg.locator(".dagkeuze label", { hasText: "za" }).click(); await dlg.getByRole("button", { name: "Link maken" }).click();
  const url = await dlg.locator("input[readonly]").inputValue(); expect(url).toContain("/d/afspraak/");
  const ander = await browser.newContext({ viewport: { width: 390, height: 780 }, javaScriptEnabled: false }), gast = await ander.newPage(); await gast.goto(new URL(url).pathname);
  await expect(gast.locator("h1")).toHaveText("Kennismaken"); await gast.locator(".dagen a").first().click(); await gast.locator(".tijden a").first().click();
  await gast.locator("[name=naam]").fill("Jan Jansen"); await gast.locator("[name=contact]").fill("06 12345678"); await gast.getByRole("button", { name: "Afspraak maken" }).click();
  await expect(gast.locator("h1")).toHaveText("Je afspraak staat vast"); expect(await gast.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dlg.locator("[data-close]").click(); await page.locator("#dayList [data-agendas]").click(); await dlg.locator("[data-boeken]").click(); await expect(dlg.locator("[data-pagina]")).toContainText("1 afspraak");
  await gast.getByRole("button", { name: "Afzeggen" }).click(); await expect(gast.locator("h1")).toHaveText("Je afspraak is afgezegd"); await ander.close();
  await dlg.locator("[data-pagina]").click(); await dlg.locator('[data-act="aan"]').click(); await expect(dlg).toContainText("Deze pagina staat uit"); await dlg.locator('[data-act="weg"]').click(); await expect(dlg.locator("[data-boeken]")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
