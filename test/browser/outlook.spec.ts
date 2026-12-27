import { test, expect } from "@playwright/test";

test("Outlook bijhouden: aanmelden, kiezen wat er meekomt, en daarna OneDrive met dezelfde app", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await request.post("/__test/reset"); await request.post("/__test/onedrive"); const { geheim } = await (await request.post("/__test/outlook")).json(); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/ol-${n}.png` }); } };
  await page.goto("/#instellingen/bijhouden"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="bijhouden"]'), dlg = page.locator("#bijhoudenDlg"), kop = page.locator("#koppelDlg"), drive = page.locator('.settings-sec[data-sec="onedrive"]');
  const toestemming = async () => {
    const { url } = await (await request.post("/__test/onedrive-ja", { data: { adres: await kop.locator("a.btn").getAttribute("href") } })).json(), code = /<h2>([\d ]+)<\/h2>/.exec(await (await request.get(url)).text())![1];
    await kop.locator("[name=code]").fill(code); await kop.locator("button.primary").click(); await expect(kop).toBeHidden();
  };
  await scherm.locator("[data-koppel]").click(); await foto("diensten"); await dlg.locator("[data-dienst=outlook]").click(); await expect(kop.locator(".howto li")).toHaveCount(5); await foto("stappen");
  await kop.locator("[name=id]").fill("app-1"); await kop.locator("[name=geheim]").fill(geheim); await kop.locator("button.primary").click(); await toestemming();
  await expect(scherm).toContainText("Gevonden: 2 agenda's, 1 adresboek, 1 takenlijst.", { timeout: 15_000 }); await expect(scherm.locator("h3")).toHaveText("Outlook, ik@outlook.test"); await scherm.locator("[data-kies]").first().click(); await expect(dlg.locator("[name=plek]:checked")).toHaveCount(3); await foto("kiezen");
  await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await expect(scherm).toContainText("Alles is bijgewerkt.", { timeout: 15_000 }); await foto("binnen");
  await page.goto("/#contacten"); await expect(page.locator("#contactList")).toContainText("Anna Bakker"); await page.goto("/#taken"); await expect(page.locator("#tab-taken")).toContainText("Melk halen");

  // OneDrive: de app is er al, dus alleen nog toestemming.
  await page.goto("/#instellingen/onedrive"); await drive.locator("[data-koppel]").click(); await expect(kop).toContainText("Je hebt al een app voor Outlook, ik@outlook.test."); await expect(kop.locator("[name=id]")).toHaveCount(0); await foto("zelfde-app");
  await kop.locator('[data-act="anders"]').click(); await expect(kop.locator("[name=id]")).toBeVisible(); await kop.locator('[data-act="sluit"]').click();
  await drive.locator("[data-koppel]").click(); await kop.locator("button.primary").click(); await expect(kop.locator("[name=code]")).toBeVisible(); await toestemming(); await expect(drive).toContainText("Er komen 2 bestanden mee", { timeout: 15_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
