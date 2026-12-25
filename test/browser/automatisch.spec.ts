import { test, expect } from "@playwright/test";

test("een regel maken uit een voorbeeld, zelf samenstellen, uitzetten en weghalen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await request.post("/__test/bijlagen");
  const plaatje = (naam: string) => (process.env.PLAATJES ? page.screenshot({ path: `${process.env.PLAATJES}/${naam}.png` }) : null);
  await page.goto("/#instellingen/voorkeuren"); await page.reload(); await page.locator('a.meer-row[href="#instellingen/automatisch"]:visible').click();
  const scherm = page.locator('.settings-sec[data-sec="automatisch"]'), dlg = page.locator("#automatischDlg"), breed = () => page.evaluate(() => { const d = document.querySelector("#automatischDlg")!; return d.scrollWidth <= d.clientWidth && document.documentElement.scrollWidth <= innerWidth; });
  await expect(scherm).toContainText("nog geen regels"); await scherm.locator("[data-nieuw]").click(); await expect(dlg.locator("[data-v]")).toHaveCount(9); await plaatje("voorbeelden"); expect(await breed()).toBe(true);

  await dlg.locator("[data-v]").first().click(); await expect(dlg.locator("[name=subject]")).toHaveValue("factuur"); await expect(dlg.locator("[data-dan]")).toHaveCount(2); await plaatje("factuur"); expect(await breed()).toBe(true);
  await dlg.locator("[name=subject]").fill("Stukken"); await dlg.locator("[data-proef]").click(); await expect(dlg.locator("[data-uitkomst]")).toContainText("Stukken");
  await dlg.locator("button.primary").click(); await expect(scherm.locator("[data-open]")).toContainText("Onderwerp bevat “Stukken” en met een bijlage"); await expect(dlg).toBeHidden();

  await scherm.locator("[data-nieuw]").click(); await dlg.locator("[data-zelf]").click(); await dlg.locator("[name=soort]").selectOption("tijd"); await dlg.locator("[name=elke]").selectOption("week");
  await expect(dlg.locator('[name=wat] option[value="bijlagen"]')).toHaveCount(0); await dlg.locator("[name=dag]").selectOption("5"); await dlg.locator("[name=om]").fill("16:30");
  await dlg.locator("[data-dan] [name=titel]").fill("Week afsluiten"); await dlg.locator("[data-plus]").click(); await expect(dlg.locator("[data-dan]")).toHaveCount(2); await dlg.locator("[data-min]").last().click(); await expect(dlg.locator("[data-min]")).toBeHidden();
  await dlg.locator("button.primary").click(); await expect(scherm.locator("[data-open]")).toHaveCount(2); await expect(scherm).toContainText("Week afsluiten"); await expect(scherm).toContainText("Elke week, 16:30"); await plaatje("lijst");

  const tweede = scherm.locator("[data-open]").nth(1); await tweede.click(); await expect(dlg).toContainText("deed nog niets"); await plaatje("regel"); await dlg.locator("[data-aan]").uncheck(); await expect(tweede).toContainText("Staat uit");
  await dlg.locator("[data-wijzig]").click(); await expect(dlg.locator("[name=dag]")).toHaveValue("5"); await dlg.locator("[data-terug]").click(); await dlg.locator("[data-weg]").click(); await expect(scherm.locator("[data-open]")).toHaveCount(1);

  // Vanuit de mailregels kom je hier ook.
  await page.goto("/#mail"); await page.goto("/#instellingen/mailkeuzes"); await page.locator("a.meer-row:visible", { hasText: "Mailregels" }).click(); await page.locator('a[href="#instellingen/automatisch"]', { hasText: "Meer dan sorteren" }).click();
  await expect(scherm).toBeVisible(); await expect(page.locator("dialog[open]")).toHaveCount(0); expect(errors).toEqual([]);
});
