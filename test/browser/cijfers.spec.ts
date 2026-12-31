import { test, expect } from "@playwright/test";

test("tellen welke functies je opent, pas als je het zelf aanzet", async ({ page, request }) => {
  const errors: string[] = [], gestuurd: string[] = [], bewaard: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/api/gebruikscijfers")) gestuurd.push(r.postDataJSON().functie); });
  page.on("requestfinished", (r) => { if (r.method() === "POST" && r.url().endsWith("/api/gebruikscijfers")) bewaard.push(r.postDataJSON().functie); });
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.goto("/#taken"); await page.reload(); await expect(page.locator("#tab-taken")).toBeVisible();
  const ga = (h: string) => page.evaluate((x) => { location.hash = x; }, h), scherm = page.locator('.settings-sec[data-sec="cijfers"]');
  await ga("#instellingen/hulp"); await page.locator('a.meer-row[href="#instellingen/cijfers"]:visible').click(); await expect(scherm.locator("input")).not.toBeChecked(); await expect(scherm).toContainText("Er gaat dus niets naar buiten"); expect(gestuurd).toEqual([]);
  if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/cijfers.png` });
  await scherm.locator("input").check(); await expect(scherm).toContainText("Nog niets");
  await ga("#agenda"); await ga("#taken"); await ga("#agenda"); await expect.poll(() => gestuurd).toEqual(["agenda", "taken"]); await expect.poll(() => bewaard.length).toBe(2); // Verstuurd is nog niet geteld.
  await ga("#instellingen/cijfers"); await expect(scherm).toContainText("Agenda, Taken"); if (process.env.PLAATJES) await page.screenshot({ path: `${process.env.PLAATJES}/cijfers-aan.png` });
  await scherm.locator("input").uncheck(); await expect(scherm).not.toContainText("Geteld in"); expect(errors).toEqual([]);
});
