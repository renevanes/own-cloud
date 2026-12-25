import { test, expect } from "@playwright/test";
test("nieuws: beginnen, lezen, het hele artikel, bewaren en bronnen kiezen", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/__test/luisteren");
  await request.put("/api/uitbreidingen/nieuws", { headers, data: { aan: true } });
  await page.route("https://beeld.test/*", (r) => r.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><path fill="hsl(${Number(/(\d)\.svg/.exec(r.request().url())![1]) * 47} 45% 55%)" d="M0 0h16v9H0z"/></svg>` }));
  const fouten: string[] = [], foto = (n: string) => process.env.FOTO && page.screenshot({ path: `${process.env.FOTO}/nieuws-${n}.png` }); page.on("pageerror", (e) => fouten.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "deel/nieuws"; }); await page.getByRole("button", { name: "Beginnen met NOS en NU.nl" }).click();
  await expect(page.locator("[data-bericht]").first()).toBeVisible(); await expect(page.locator("[data-bron]")).toHaveText(["Alles", "NOS Nieuws (12)", "NU.nl (12)"]); await foto("lijst");
  expect(await page.evaluate(() => { const t = document.querySelector("#tab-deel")!; return t.scrollHeight - t.clientHeight; })).toBeLessThan(60);
  await page.locator("[data-bericht]").first().click(); await expect(page.locator(".nieuws-tekst")).toContainText("Het begin van het bericht"); await page.getByRole("button", { name: "Hele artikel" }).click(); await expect(page.locator(".nieuws-tekst")).toContainText("het hele verhaal"); await foto("artikel");
  await page.getByRole("button", { name: "Bewaren" }).click(); await expect(page.getByRole("button", { name: "Bewaard" })).toBeVisible(); await page.getByRole("button", { name: "Volgende" }).click(); await expect(page.locator(".nieuws-tekst")).toContainText("Het begin van het bericht");
  await page.locator(".ds-terug").click(); await expect(page.locator("[data-bron]").first()).toBeVisible(); await expect(page.locator('[data-bron="0"]')).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Alles gelezen" }).click(); await expect(page.getByText("Je bent helemaal bij.")).toBeVisible(); await page.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(page.locator("[data-bericht]").first()).toBeVisible();
  await page.getByRole("link", { name: "Bewaard" }).click(); await expect(page.locator("[data-bericht]")).toHaveCount(1);
  await page.getByRole("link", { name: "Bronnen" }).click(); await page.locator("[data-volg]").first().click(); await expect(page.locator("[data-instel]")).toHaveCount(3); await foto("bronnen");
  await page.locator("[data-instel]").first().click(); await page.getByRole("button", { name: "Niet meer volgen" }).click(); await expect(page.locator("[data-instel]")).toHaveCount(2);
  expect(fouten).toEqual([]);
});
