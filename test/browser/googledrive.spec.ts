import { test, expect } from "@playwright/test";

test("Google Drive bijhouden: koppelen, mappen en filters kiezen, en zien wat er binnen is", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/reset"); const { geheim } = await (await request.post("/__test/drive")).json(); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/gd-${n}.png` }); } };
  await page.goto("/#instellingen/googledrive"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="googledrive"]'), dlg = page.locator("#gdriveDlg"), kop = page.locator("#koppelDlg");
  await foto("leeg"); await scherm.locator("[data-koppel]").click(); await dlg.locator("[data-app]").click(); await expect(kop.locator(".howto li")).toHaveCount(5); await expect(kop.locator("[name=_gedeeld]")).toHaveCount(0); await foto("stappen");
  await kop.locator("[name=id]").fill("client-1"); await kop.locator("[name=geheim]").fill(geheim); await kop.locator("button.primary").click();
  const { url } = await (await request.post("/__test/drive-ja", { data: { adres: await kop.locator("a.google-knop").getAttribute("href") } })).json(), code = /<h2>([\d ]+)<\/h2>/.exec(await (await request.get(url)).text())![1];
  await kop.locator("[name=code]").fill(code); await kop.locator("button.primary").click(); await expect(kop).toBeHidden(); await expect(page).toHaveURL(/#instellingen\/googledrive$/);
  await expect(scherm).toContainText("Er komen 4 bestanden mee", { timeout: 15_000 }); await foto("klaar-om-te-beginnen");
  // Alles, behalve de map Tuin in Huis.
  await scherm.locator("[data-mappen]").click(); await dlg.locator("[data-in]", { hasText: "Huis" }).click(); await expect(dlg.locator("h2")).toHaveText("Huis"); await dlg.locator('[aria-label="Tuin"]').uncheck(); await dlg.locator('[data-act="terug"]').click();
  await expect(dlg.locator("li", { hasText: "Huis" })).toContainText("Deels gekozen"); await foto("mappen"); await dlg.locator("[data-klaar]").click(); await expect(dlg).toBeHidden(); await expect(scherm.locator("[data-mappen]")).toContainText("Alles, behalve 1 map");
  await scherm.locator("[data-filters]").click(); await foto("filters"); await dlg.locator('[value="fotos"]').uncheck(); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await expect(scherm).toContainText("Er komen 2 bestanden mee", { timeout: 15_000 });
  await scherm.locator("[data-aan]").click(); await expect(scherm).toContainText("2 bestanden binnen. Voor", { timeout: 15_000 }); await foto("binnen");
  await scherm.locator("[data-letop]").click(); await dlg.locator('[data-wat="soort"]').click(); await expect(dlg).toContainText("Vragen"); await foto("niet-mee"); await page.keyboard.press("Escape");
  await request.post("/__test/drive-zet", { data: { id: "nieuw", name: "Nieuw.txt", data: "vers" } }); await scherm.locator("[data-nu]").click(); await expect(scherm).toContainText("3 bestanden binnen. Voor", { timeout: 15_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await scherm.locator('a[href^="#bestanden/"]').click(); await expect(page.getByText("Nieuw.txt")).toBeVisible(); await page.getByText("Huis", { exact: true }).click(); await expect(page.getByText("Hypotheek.txt")).toBeVisible(); await expect(page.getByText("Tuin", { exact: true })).toHaveCount(0);
  expect(fouten).toEqual([]);
});

test("Google Drive koppelen door mappen te delen met het leesadres, op de telefoon", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/reset"); await request.post("/__test/drive"); await page.setViewportSize({ width: 390, height: 780 });
  await page.addInitScript(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => { (window as unknown as { geplakt: string }).geplakt = t; } } }); });
  await page.goto("/#instellingen/googledrive"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="googledrive"]'), dlg = page.locator("#gdriveDlg"), foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/gs-${n}.png` }); } };
  await scherm.locator("[data-koppel]").click(); await expect(dlg.locator(".howto li")).toHaveCount(4); await foto("maken"); await dlg.locator("[name=wie]").fill("ik@voorbeeld.test");
  await dlg.locator("[name=bestand]").setInputFiles({ name: "iets.json", mimeType: "application/json", buffer: Buffer.from("geen json") }); await dlg.locator("button.primary").click(); await expect(dlg.locator(".error")).toContainText("geen sleutelbestand");
  const { sleutel } = await (await request.post("/__test/drive-deel", { data: { id: "brief" } })).json();
  await dlg.locator("[name=bestand]").setInputFiles({ name: "sleutel.json", mimeType: "application/json", buffer: Buffer.from(sleutel) }); await dlg.locator("button.primary").click();
  await expect(dlg).toContainText("lezer@proef.iam.gserviceaccount.com"); await foto("adres"); await dlg.locator("[data-kopieer]").click(); await expect(dlg.locator("[data-kopieer]")).toHaveText("Gekopieerd"); expect(await page.evaluate(() => (window as unknown as { geplakt: string }).geplakt)).toBe("lezer@proef.iam.gserviceaccount.com");
  await dlg.locator('[data-act="sluit"]').click(); await expect(scherm).toContainText("Er komt 1 bestand mee", { timeout: 15_000 });
  await request.post("/__test/drive-deel", { data: { id: "huis" } }); await scherm.locator("[data-nu]").click(); await expect(scherm).toContainText("Er komen 3 bestanden mee", { timeout: 15_000 }); await foto("klaar");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
