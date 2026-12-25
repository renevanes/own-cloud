import { test, expect } from "@playwright/test";

test("een sleutel maken, gebruiken en intrekken", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.goto("/#instellingen/verbinden"); await page.reload();
  await page.locator('a.meer-row[href="#instellingen/sleutels"]:visible').click();
  const scherm = page.locator('.settings-sec[data-sec="sleutels"]'), dlg = page.locator("#sleutelDlg");
  await expect(scherm).toContainText("nog geen sleutels"); await scherm.locator("[data-nieuw]").click();
  await dlg.locator("[name=naam]").fill("Kassa"); await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.locator("button.primary").click();
  await expect(dlg.locator(".error")).toContainText("Kies waar");
  await dlg.locator('[data-recht="tasks"]').selectOption("tasks:write");
  if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/sleutel-maken.png` });
  await dlg.locator("button.primary").click();
  const sleutel = await dlg.locator("input[readonly]").inputValue(); expect(sleutel).toMatch(/^ec_/);
  if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/sleutel-klaar.png` });
  const kop = { authorization: `Bearer ${sleutel}` };
  expect((await request.post("/api/v1/tasks", { headers: kop, data: { title: "Van de kassa" } })).status()).toBe(201);
  expect((await request.get("/api/v1/messages", { headers: kop })).status()).toBe(403);
  await dlg.locator('[data-act="sluit"]').click(); await expect(dlg.locator("input")).toHaveCount(0);
  if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/sleutels.png` });
  await scherm.locator("[data-open]").click(); await expect(dlg).toContainText("Taken maken"); await dlg.locator('[data-act="weg"]').click();
  await expect(scherm).toContainText("nog geen sleutels"); expect((await request.get("/api/v1/tasks", { headers: kop })).status()).toBe(401);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
