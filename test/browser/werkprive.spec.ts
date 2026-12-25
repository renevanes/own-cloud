import { test, expect } from "@playwright/test";

test("een agenda privé zetten en alleen werk laten zien", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); await request.post("/api/calendars", { headers, data: { name: "Thuis", color: "#10b981" } }); await request.post("/api/calendars", { headers, data: { name: "Zaak", color: "#3b82f6" } });
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#agenda"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await page.getByRole("button", { name: "Agenda's", exact: true }).click(); const d = page.locator("dialog[open]");
  await expect(d.locator("[data-deel]")).toHaveCount(0); await d.getByRole("button", { name: "Meer over Thuis" }).click(); await d.getByRole("button", { name: "Privé, niet in Werk" }).click();
  await d.locator("[data-deel=werk]").click(); const thuis = d.locator("li", { hasText: "Thuis" }).locator("input"); await expect(thuis).not.toBeChecked(); await expect(d.locator("input:checked")).not.toHaveCount(0);
  if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/p.png` }); }
  await d.locator("[data-deel=prive]").click(); await expect(thuis).toBeChecked(); await expect(d.locator("input:checked")).toHaveCount(1); await d.locator("[data-deel=alles]").click(); await expect(d.locator("input:not(:checked)")).toHaveCount(0); expect(fouten).toEqual([]);
});
