import { test, expect } from "@playwright/test";

test("een seintje instellen voor een ander programma, en weer weghalen", async ({ page, request, baseURL }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await request.post("/__test/reset"); await request.post("/__test/lokaal", { data: { aan: true } }); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.goto("/#instellingen/verbinden"); await page.reload(); await page.locator('a.meer-row[href="#instellingen/seintjes"]:visible').click();
  const scherm = page.locator('.settings-sec[data-sec="seintjes"]'), dlg = page.locator("#seintjeDlg"), haak = `${new URL(baseURL!).origin.replace("localhost", "127.0.0.1")}/__test/haak`;
  await expect(scherm).toContainText("nog geen seintjes"); await scherm.locator("[data-nieuw]").click();
  await dlg.locator("[name=naam]").fill("Kassa"); await dlg.locator("[name=adres]").fill(haak); await dlg.locator("button.primary").click(); await expect(dlg.locator(".error")).toContainText("Kies waarvoor");
  await dlg.locator('[value="task"]').check(); await dlg.locator('[value="contact"]').check();
  if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/seintje.png` });
  await dlg.locator("button.primary").click(); expect(await dlg.locator("input[readonly]").inputValue()).toMatch(/^whsec_/);
  await dlg.locator('[data-act="sluit"]').click(); await expect(scherm.locator("[data-open]")).toContainText("Taken, Contacten");
  if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/seintjes.png` });
  await scherm.locator("[data-open]").click(); await expect(dlg).toContainText("Laatst gelukt"); await dlg.locator('[data-act="weg"]').click(); await expect(scherm).toContainText("nog geen seintjes");
  await request.post("/__test/lokaal", { data: { aan: false } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
