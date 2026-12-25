import { test, expect } from "@playwright/test";

test("samen op één project: collega schrijft, jij keurt goed of geeft terug", async ({ page, browser, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, foto = async (p: typeof page, n: string) => { if (process.env.KIJK) { await p.waitForTimeout(300); await p.screenshot({ path: `${process.env.KIJK}/us-${n}.png` }); } };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); const maak = async (url: string, data: object) => (await (await request.post(url, { headers, data })).json());
  const sanneNaam = `sanne${Date.now() % 1e6}`; await maak("/api/users", { name: "Sanne", localpart: sanneNaam, password: "browser-test-password", invite: false });
  const klant = (await maak("/api/klanten", { naam: "Bakker <b>Bart</b>", tarief: 9000 })).id; await maak(`/api/klanten/${klant}/projecten`, { naam: "Website" });
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto(`/#werk/klant/${klant}`); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await page.locator('[data-blok="projecten"]').click(); await page.locator("[data-project]").click(); const dlg = page.locator("#werkDlg"); await foto(page, "project"); await dlg.locator("[data-team]").click();
  await dlg.locator(".werk-team li", { hasText: "Sanne" }).locator("[name=lid]").check(); await dlg.getByLabel("Uurtarief van Sanne").fill("70"); await foto(page, "team"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden();

  const haar = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); haar.on("pageerror", (e) => fouten.push(e.message)); await haar.goto("/#werk/uren");
  await haar.locator("#loginUser").fill(sanneNaam); await haar.locator("#password").fill("browser-test-password"); await haar.locator("#loginForm button.primary").click();
  const hd = haar.locator("#werkDlg"); for (const [duur, tekst] of [["1:30", "Ontwerp"], ["0:30", "Overleg"]]) { await haar.locator("#werkNieuw").click(); await hd.locator("[name=duur]").fill(duur); await hd.locator("[name=klant]").selectOption({ label: "Bakker <b>Bart</b>, Website" }); await expect(hd.locator("[name=declarabel]")).toBeHidden(); await hd.locator("[name=tekst]").fill(tekst); await hd.locator("button.primary").click(); await expect(hd).toBeHidden(); }
  await expect(haar.locator(".werk-uren")).toContainText("Wacht op akkoord"); await foto(haar, "haar");

  await page.evaluate(() => { location.hash = "werk"; }); await page.locator('[data-doe="samen"]').click(); await expect(dlg).toContainText("Sanne"); await expect(dlg.locator("button.primary")).toHaveText(/Akkoord, 2:00 uur/); await foto(page, "nakijken");
  await dlg.locator("[data-terug]", { hasText: "Overleg" }).click(); await dlg.locator("[name=reden]").fill("Was een kwartier"); await dlg.locator("button.primary").click(); await expect(dlg.locator("button.primary")).toHaveText(/Akkoord, 1:30 uur/); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await expect(page.locator('[data-doe="samen"]')).toHaveCount(0);
  await page.locator('[data-deel="uren"]').click(); await expect(page.locator(".werk-uren")).toContainText("Van Sanne"); await foto(page, "mijn");

  await haar.reload(); await haar.locator(".werk-uren [data-uur]", { hasText: "Overleg" }).click(); await expect(hd.locator(".note")).toContainText("Was een kwartier"); await foto(haar, "terug"); await hd.locator("[name=duur]").fill("0:15"); await hd.locator("button.primary").click(); await expect(hd).toBeHidden();
  await haar.locator(".werk-uren [data-uur]", { hasText: "Ontwerp" }).click(); await expect(hd).toContainText("liggen daarom vast"); await hd.locator("[data-close]").click();
  await haar.locator('[data-doe="weekstaat"]').click(); await expect(hd.locator(".weekstaat input:disabled")).toHaveCount(1); await expect(hd.locator(".weekstaat")).toContainText("Website"); await foto(haar, "week");
  for (const p of [page, haar]) expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
