import { test, expect } from "@playwright/test";
test("spotify: koppelen, de backup bekijken, een oude lijst terugzetten en een podcast overnemen", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; const { spotify } = await (await request.post("/__test/luisteren")).json();
  for (const d of ["spotify", "podcasts"]) await request.put(`/api/uitbreidingen/${d}`, { headers, data: { aan: true } });
  await page.route("https://beeld.test/*", (r) => r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path fill="#26706a" d="M0 0h9v9H0z"/></svg>' }));
  // Bij Spotify zelf: toestemming geven, en terug naar je cloud.
  await page.route(`${spotify}/authorize*`, async (r) => { const { pad } = await (await request.post("/__test/spotify", { data: { url: r.request().url() } })).json(); await r.fulfill({ status: 302, headers: { location: new URL(pad, page.url().startsWith("http") ? page.url() : "http://127.0.0.1").href } }); });
  const fouten: string[] = [], foto = (n: string) => process.env.FOTO && page.screenshot({ path: `${process.env.FOTO}/spotify-${n}.png` }); page.on("pageerror", (e) => fouten.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "deel/spotify"; }); await expect(page.locator(".sp-adres code")).toContainText("/api/spotify/terug"); await foto("koppelen");
  expect(await page.evaluate(() => { const t = document.querySelector("#tab-deel")!; return t.scrollHeight - t.clientHeight; })).toBeLessThan(60);
  await page.locator("[name=clientId]").fill("0123456789abcdef0123456789abcdef"); await page.getByRole("button", { name: "Koppelen", exact: true }).click(); await expect(page.getByRole("heading", { name: "Spotify is gekoppeld" })).toBeVisible(); await page.getByRole("link", { name: "Naar Eigen Cloud" }).click();
  await expect(page.locator("[data-lijst]")).toHaveCount(3, { timeout: 15_000 }); await expect(page.getByText("Elke dag vanzelf.")).toBeVisible(); await foto("lijsten");
  await page.locator("[data-lijst]").first().click(); await expect(page.locator(".file-list li").first()).toContainText("Zangeres, Band"); await foto("lijst"); await page.getByRole("button", { name: "Terugzetten" }).click(); await page.locator("dialog").getByRole("button", { name: "Terugzetten" }).click(); await expect(page.getByText("De lijst staat in Spotify.")).toBeVisible();
  await page.locator(".ds-terug").click(); await page.getByRole("link", { name: "Bibliotheek" }).click(); await foto("bieb"); await page.locator('[data-ga="s-shows"]').click(); await page.locator("[data-podcast]").first().click(); await expect(page.getByText("Je volgt hem nu ook in Podcasts.")).toBeVisible();
  await page.locator(".ds-terug").click(); await page.locator('[data-deel="koppeling"]').click(); await page.getByRole("button", { name: "Ontkoppelen" }).click(); await page.locator("dialog").getByRole("button", { name: "Ontkoppelen" }).click(); await expect(page.locator(".sp-form")).toBeVisible(); await page.getByRole("link", { name: "Lijsten" }).click(); await expect(page.locator("[data-lijst]")).toHaveCount(3);
  expect(fouten).toEqual([]);
});
