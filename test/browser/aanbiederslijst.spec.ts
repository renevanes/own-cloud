import { test, expect } from "@playwright/test";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 }, deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

test("veel aanbieders op de telefoon: zoeken op naam, land of plek, en bladeren", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  let los = () => {};
  await page.route("**/api/cluster/clouds", async (r) => {
    const j = await (await r.fetch()).json(); Object.assign(j.clouds.find((c: { id: string }) => c.id === "scaleway"), { rollen: [{ soort: "hoofd", plek: "Amsterdam" }] });
    await r.fulfill({ json: { ...j, enabled: true, wijzigen: true } });
  });
  // De controle van de sleutels komt pas als wij het zeggen: het scherm tekent zich dan opnieuw.
  await page.route("**/api/cluster/clouds/*/controle", async (r) => { await new Promise<void>((ok) => { los = ok; }); await r.fulfill({ json: { at: 1, controles: [] } }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/clouds");
  const root = page.locator('.settings-sec[data-sec="clouds"]'), rijen = root.locator("details[open] [data-cloud]").filter({ visible: true }), dlg = page.locator("dialog[open]"), zoek = root.locator("details[open] input[type=search]");
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400), await page.screenshot({ path: `${process.env.SCHERM}/al-${naam}.png` }); };
  await root.locator("summary", { hasText: "Nog niet ingesteld" }).click();
  await expect(rijen).toHaveCount(7); await shot("eerste"); expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThan(1.3);
  const eerste = await rijen.first().getAttribute("data-cloud"); await root.locator("details[open]").getByRole("button", { name: "Volgende" }).click();
  await expect(root.locator("details[open] .zoekbladen")).toContainText(/2 van \d/); expect(await rijen.first().getAttribute("data-cloud")).not.toBe(eerste);

  await zoek.fill("zurich"); await expect(rijen.filter({ hasText: "cloudscale.ch" })).toHaveCount(1); await expect(rijen.filter({ hasText: "TransIP" })).toHaveCount(0); // zonder streepjes op de u
  await zoek.fill("zweden"); await expect(rijen.filter({ hasText: "Safespring" })).toHaveCount(1); await expect(rijen.filter({ hasText: "TransIP" })).toHaveCount(0); await shot("zweden");
  los(); await page.waitForTimeout(200); // opnieuw getekend: wat je typte en waar je stond blijft
  await expect(zoek).toBeFocused(); await expect(zoek).toHaveValue("zweden"); await page.keyboard.type(" elastx"); await expect(rijen).toHaveCount(1);

  // Alleen opslag: geen formulier voor een sleutel, wel de weg ernaartoe.
  await zoek.fill("stackit"); await rijen.click(); await expect(dlg).toContainText("Tik hierboven op Opslag koppelen"); await expect(dlg.locator("form")).toHaveCount(0); await expect(dlg.locator("[data-opslag]")).toBeVisible(); await shot("stackit");
  await dlg.locator("[data-dicht]").click(); await zoek.fill("cyso"); await rijen.click(); await expect(dlg.locator("form input[name=appId]")).toBeVisible(); await shot("cyso");
  expect(await dlg.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThan(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); expect(errors).toEqual([]);
});
