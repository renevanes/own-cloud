/** Bij een inbraak (web/features/inbraak.js): eerst staat er wat je dan doet; begon je cloud opnieuw, dan staat er wat je zelf nog vervangt. */
import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 740 } });
/** Meten klapt alles open; daarna begint het scherm weer opnieuw. */
const beeld = async (page: Page, naam: string) => { if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/${naam}.png` }); expect(await page.evaluate(meet), naam).toEqual([]); await page.reload(); };

test("van het plan naar een lijst die leeg raakt", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.addInitScript(volgLaden);
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` }, root = page.locator('.settings-sec[data-sec="inbraak"]');
  await request.post("/api/users", { headers, data: { name: "Sanne", localpart: "sanne", password: "sanne-password" } });
  const login = async () => { await page.goto("/"); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#loginForm")).toBeHidden(); };
  await login(); await page.goto("/#instellingen/inbraak"); await expect(root.locator("ol li")).toHaveCount(3); await beeld(page, "inbraak-plan");

  // De cloud begint opnieuw: ook deze browser moet er weer in.
  expect((await request.post("/__test/inbraak")).ok()).toBe(true); await login();
  await page.goto("/#instellingen/doen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/inbraak"]').first().click();
  const open = root.locator("[data-open] > details"); await expect(open).toHaveCount(4); const eerst = 4; await beeld(page, "inbraak-lijst");
  await open.filter({ hasText: "kan nog niet inloggen" }).locator("summary").click(); await expect(root.locator('a[href="#instellingen/gebruikers"]')).toBeVisible(); if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/inbraak-punt.png` });
  await root.locator('a[href="#instellingen/gebruikers"]').click(); await expect(page.locator('.settings-sec[data-sec="gebruikers"]')).toBeVisible(); await page.goBack();

  // Afvinken, en je vergissen.
  await open.filter({ hasText: "oude sleutels" }).locator("summary").click(); await root.getByRole("button", { name: "Dit is gedaan" }).click(); await expect(open).toHaveCount(eerst - 1);
  await beeld(page, "inbraak-gedaan"); await root.locator('[data-fold="gedaan"] > summary').click(); await root.getByRole("button", { name: "Toch nog niet" }).click(); await expect(open).toHaveCount(eerst);
  // Sanne koos een nieuw wachtwoord: dat ziet de cloud zelf.
  expect((await request.post("/__test/inbraak?mensen=1")).ok()).toBe(true); await page.reload(); await expect(open).toHaveCount(eerst - 1);
  for (let n = eerst - 1; n > 0; n--) { await open.first().locator("summary").click(); await root.getByRole("button", { name: "Dit is gedaan" }).click(); await expect(open).toHaveCount(n - 1); }
  await beeld(page, "inbraak-klaar"); await root.getByRole("button", { name: "Lijst afsluiten" }).click(); await expect(root.locator("ol li")).toHaveCount(3); expect(errors).toEqual([]);
});
