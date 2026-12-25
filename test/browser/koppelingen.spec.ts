import { test, expect } from "@playwright/test";

test("een videodienst koppelen, wijzigen en weghalen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.goto("/#instellingen/voorkeuren"); await page.reload();
  await page.locator('a.meer-row[href="#instellingen/koppelingen"]:visible').click();
  const scherm = page.locator('.settings-sec[data-sec="koppelingen"]'), dlg = page.locator("#koppelDlg");
  await expect(scherm).toContainText("nog niets gekoppeld"); await scherm.locator("[data-nieuw]").click();
  await dlg.locator('[data-dienst="vaste-link"]').click(); await dlg.locator("[name=adres]").fill("https://10.0.0.1/kamer"); await dlg.locator("button.primary").click();
  await expect(dlg.locator(".error")).toContainText("niet via internet");
  await dlg.locator("[name=adres]").fill("https://zoom.us/j/123"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden();
  await expect(scherm.locator("[data-open]")).toContainText("Je eigen vaste link"); await scherm.locator("[data-open]").click();
  await dlg.locator("[name=_naam]").fill("Mijn Zoom"); await dlg.locator("button.primary").click(); await expect(scherm.locator("[data-open]")).toContainText("Mijn Zoom");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/koppelingen.png` });
  await scherm.locator("[data-open]").click(); if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/koppeling.png` });
  await dlg.locator('[data-act="weg"]').click(); await expect(scherm).toContainText("nog niets gekoppeld");
  expect(errors).toEqual([]);
});
