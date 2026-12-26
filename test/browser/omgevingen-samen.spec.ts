import { test, expect } from "@playwright/test";

test("een groep en een gast in een omgeving", async ({ page, request }) => {
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/samen-${n}.png` }); } };
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/api/omgevingen/begin", { headers, data: {} });
  await request.post("/api/users", { headers, data: { name: "Sanne", localpart: "sanne", password: "sanne-password" } });
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#instellingen/omgevingen"); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const sec = page.locator('.settings-sec[data-sec="omgevingen"]'), d = page.locator("dialog[open]"), knop = page.locator(".bovenbalk .omg-knop"), samen = async () => { await sec.getByRole("button", { name: /Werk/ }).first().click(); await d.getByRole("button", { name: "Samen met anderen" }).click(); };
  await samen(); await expect(d).toContainText("Hier doet nog niemand mee."); await foto("leeg");
  // Een nieuwe groep komt in deze omgeving.
  await d.getByRole("button", { name: "Nieuwe groep" }).click(); await d.locator('[name="naam"]').fill("Bouwteam"); await d.locator('[name="lid"]').nth(1).check(); await d.locator("button.primary").click(); await expect(d).toHaveCount(0); await expect(knop).toHaveText("Werk");
  await page.evaluate(() => { location.hash = "instellingen/omgevingen"; }); await samen(); await expect(d).toContainText("Sanne"); await d.getByRole("button", { name: /Bouwteam/ }).click(); await expect(d.getByRole("button", { name: "Omgeving: Werk" })).toBeVisible(); await foto("groep");
  await d.getByRole("button", { name: "Omgeving: Werk" }).click(); await d.getByRole("button", { name: "Privé", exact: true }).click(); await expect(d).toHaveCount(0);
  await samen(); await expect(d).toContainText("Hier doet nog niemand mee.");
  // Een partner van buiten, met een nieuwe map.
  await d.getByRole("button", { name: "Gast uitnodigen" }).click(); await d.locator("[name=naam]").fill("Tekeningen"); await foto("gast"); await d.getByRole("button", { name: "Verder" }).click();
  await expect(d).toContainText("Je gast ziet alleen Tekeningen"); await d.locator("[name=naam]").fill("Kim"); await d.locator("[name=email]").fill("kim@bureau.test"); await d.getByRole("button", { name: "Link maken" }).click(); await d.getByRole("button", { name: "Klaar" }).click();
  await expect(d).toContainText("Gast, ziet Tekeningen"); await foto("vol"); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
