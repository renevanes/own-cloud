import { test, expect } from "@playwright/test";

test("wegwerpadres maken, kopiëren en uitzetten", async ({ page, request }) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.goto("/#mail"); await page.reload(); await page.getByRole("button", { name: "Mappen", exact: true }).click(); await page.locator('[data-kind="wegwerp"]').click(); const dlg = page.locator("#wegwerpDlg");
  await dlg.locator("[name=doel]").fill("Tuinwinkel"); await dlg.getByRole("button", { name: "Maken" }).click(); const adres = await dlg.locator("input[readonly]").inputValue(); expect(adres).toMatch(/^tuinwinkel-/);
  await dlg.locator('[data-act="sluit"]').click(); await request.post("/__test/mail", { data: { subject: "Je bestelling", to: adres } }); await page.reload(); await page.locator("#messages li", { hasText: "Je bestelling" }).click();
  await page.locator("#reader .lees-kort").click(); await page.locator("#reader [data-wegwerp]").click(); await expect(page.locator("#melding")).toContainText("staat uit"); await page.locator("#reader .lees-kort").click(); await expect(page.locator("#reader")).toContainText("Wegwerpadres voor Tuinwinkel, staat uit");
});

for (const width of [390, 1280]) test(`nieuwsbrief afmelden, afzender blokkeren en terugdraaien (${width})`, async ({ page, request, context }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await context.route("https://tuin.test/**", (r) => r.fulfill({ body: "Je bent afgemeld" }));
  await request.post("/__test/reset"); await request.post("/__test/nieuwsbrief"); await request.post("/__test/nieuwsbrief"); await page.setViewportSize({ width, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.goto("/#mail"); await page.reload(); const lijst = page.locator("#messages li", { hasText: "Winteraanbieding" }), reader = page.locator("#reader");
  await lijst.first().click();
  const [site] = await Promise.all([page.waitForEvent("popup"), page.locator("#nieuwsRegel a").click()]); expect(site.url()).toBe("https://tuin.test/afmelden"); await site.close();
  await expect(page.locator("#nieuwsRegel")).toContainText("Je hebt je afgemeld");
  if (width < 700) await reader.locator(".lees-kort").click();
  await reader.locator('[data-nieuws="blokkeer"]').click(); await expect(page.locator("#melding")).toContainText("Tuinwinkel is geblokkeerd. 2 berichten"); await expect(lijst).toHaveCount(0);
  await page.locator("#melding button").click(); await expect(lijst).toHaveCount(2);
  if (width < 700) await page.getByRole("button", { name: "Mappen", exact: true }).click();
  await page.locator('[data-kind="nieuws"]').click(); const dlg = page.locator("#nieuwsDlg"); await expect(dlg).toContainText("2 berichten"); await dlg.locator("[data-rij]").click();
  await dlg.locator('[data-act="blokkeer"]').click(); await dlg.locator('[data-act="dicht"]').click(); await expect(dlg).toContainText("nieuws@tuin.test"); await dlg.getByRole("button", { name: "Toelaten" }).click(); await expect(dlg.locator('[data-act="dicht"]')).toHaveCount(0);
  await dlg.locator('[data-act="sluit"]').click(); await expect(dlg).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
