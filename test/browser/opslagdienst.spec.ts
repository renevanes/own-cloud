import { test, expect } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";

test("Andere opslag: Nextcloud koppelen, een map uitzetten en ophalen; daarna staat hij klaar voor de agenda, en andersom", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await request.post("/__test/reset"); const { adres } = await (await request.post("/__test/nextcloud")).json(); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/op-${n}.png` }); } };
  await page.goto("/#instellingen/opslagdienst"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="opslagdienst"]'), dlg = page.locator("#opslagdienstDlg"), kop = page.locator("#koppelDlg"), agenda = page.locator('.settings-sec[data-sec="bijhouden"]');
  await foto("leeg"); await scherm.locator("[data-koppel]").click(); await expect(dlg.locator("[data-dienst]")).toHaveCount(9); await expect(dlg.locator("[data-erbij]")).toHaveCount(0); await foto("diensten");
  await dlg.locator('[data-dienst="opslag-stack"]').click(); await expect(kop.locator("[name=adres]")).toHaveAttribute("placeholder", /stackstorage/); await foto("stack"); await page.keyboard.press("Escape");
  await scherm.locator("[data-koppel]").click(); await dlg.locator('[data-dienst="dav-nextcloud"]').click();
  await kop.locator("[name=adres]").fill(adres); await kop.locator("button.primary").click(); await expect(kop.locator("a.btn")).toBeVisible(); await foto("inloggen"); await request.post("/__test/nextcloud-ja"); await expect(kop).toBeHidden({ timeout: 15_000 }); await expect(page).toHaveURL(/#instellingen\/opslagdienst$/);
  await expect(scherm).toContainText("Er komen 2 bestanden mee", { timeout: 15_000 }); await expect(scherm.locator("h3")).toHaveText("Nextcloud, ik@voorbeeld.test"); await foto("gevonden");
  await scherm.locator("[data-mappen]").click(); await expect(dlg.locator("[data-kies]")).toHaveCount(2); await dlg.locator('[aria-label="Project"]').uncheck(); await foto("mappen"); await dlg.locator("[data-klaar]").click(); await expect(dlg).toBeHidden(); await expect(scherm).toContainText("Er komt 1 bestand mee", { timeout: 15_000 });
  await scherm.locator("[data-aan]").click(); await expect(scherm).toContainText("1 bestand binnen. Voor", { timeout: 15_000 }); await expect(scherm).not.toContainText("We kijken"); await foto("binnen");
  await scherm.locator("[data-letop]").click(); await dlg.locator('[data-wat="soort"]').click(); await expect(dlg).toContainText("Kluis"); await page.keyboard.press("Escape");
  // Dezelfde aanmelding, voor de agenda.
  await scherm.locator('a[href="#instellingen/bijhouden"]').click(); await expect(agenda).toContainText("Gevonden: 1 agenda, 1 adresboek.", { timeout: 15_000 }); await expect(agenda.locator('a[href="#instellingen/opslagdienst"]')).toBeVisible();
  // Een tweede Nextcloud, gekoppeld bij de agenda, staat hier klaar.
  const { adres: twee } = await (await request.post("/__test/nextcloud")).json(); await agenda.locator("[data-koppel]").click(); await page.locator("#bijhoudenDlg [data-dienst=dav-nextcloud]").click(); await kop.locator("[name=adres]").fill(twee); await kop.locator("summary", { hasText: "app-wachtwoord" }).click(); await kop.locator("[name=gebruiker]").fill("ik@voorbeeld.test"); await kop.locator("[name=wachtwoord]").fill("app-1234"); await kop.locator("button.primary").click(); await expect(kop).toBeHidden(); await expect(agenda.locator("h3")).toHaveCount(2, { timeout: 15_000 });
  // Het scherm van daarnet staat er nog terwijl de app de nieuwe stand ophaalt. Wie dan meteen tikt, krijgt toch de lijst van nu.
  await page.context().route("**/api/gdrive?*", async (r) => { await new Promise((k) => setTimeout(k, 1500)); await r.continue(); });
  await vensterDicht(page); await page.goto("/#instellingen/opslagdienst"); await scherm.locator("[data-koppel]").click(); await expect(dlg.locator("[data-erbij]")).toHaveCount(1); await page.context().unrouteAll({ behavior: "wait" }); await foto("al-gekoppeld"); await dlg.locator("[data-erbij]").click(); await expect(scherm.locator("h3")).toHaveCount(2, { timeout: 15_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
