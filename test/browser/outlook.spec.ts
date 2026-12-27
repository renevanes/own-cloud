import { test, expect } from "@playwright/test";

test("Outlook bijhouden: aanmelden, kiezen wat er meekomt, en daarna OneDrive met dezelfde app", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await request.post("/__test/reset"); await request.post("/__test/onedrive"); await request.post("/__test/outlook"); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/ol-${n}.png` }); } };
  await page.goto("/#instellingen/bijhouden"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="bijhouden"]'), dlg = page.locator("#bijhoudenDlg"), kop = page.locator("#koppelDlg"), drive = page.locator('.settings-sec[data-sec="onedrive"]');
  const toestemming = async () => {
    await expect(kop.locator("#koppelCode")).toHaveValue("BCDF2345"); await expect(kop.locator("a.btn")).toHaveAttribute("href", /inloggen$/); await foto("code"); await request.post("/__test/onedrive-ja"); await expect(kop).toBeHidden({ timeout: 15_000 });
  };
  await scherm.locator("[data-koppel]").click(); await foto("diensten"); await dlg.locator("[data-dienst=outlook]").click(); await expect(kop).toContainText("Eigen Cloud moet eerst één keer bij deze dienst worden aangemeld"); await expect(kop.locator(".howto li")).toHaveCount(4); await expect(kop.locator("button.primary")).toBeHidden(); await foto("stappen"); await kop.locator("[data-app] summary").click(); await foto("stappen-open");
  await kop.locator("[name=id]").fill("app-1"); await kop.locator("button.primary").click(); await toestemming();
  await expect(scherm).toContainText("Gevonden: 2 agenda's, 1 adresboek, 1 takenlijst.", { timeout: 15_000 }); await expect(scherm.locator("h3")).toHaveText("Outlook, ik@outlook.test"); await scherm.locator("[data-kies]").first().click(); await expect(dlg.locator("[name=plek]:checked")).toHaveCount(3); await foto("kiezen");
  await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await expect(scherm).toContainText("Alles is bijgewerkt.", { timeout: 15_000 }); await foto("binnen");
  await page.goto("/#contacten"); await expect(page.locator("#contactList")).toContainText("Anna Bakker"); await page.goto("/#taken"); await expect(page.locator("#tab-taken")).toContainText("Melk halen");

  // OneDrive: Eigen Cloud is daar nu aangemeld, dus alleen nog inloggen. Tussendoor sluiten mag: dan ga je verder met dezelfde code.
  await page.goto("/#instellingen/onedrive"); await drive.locator("[data-koppel]").click(); await expect(kop.locator("#koppelCode")).toBeVisible(); await expect(kop.locator("[name=id]")).toHaveCount(0); await kop.locator('[data-act="sluit"]').click();
  await drive.locator("[data-koppel]").click(); await toestemming(); await expect(drive).toContainText("Er komen 2 bestanden mee", { timeout: 15_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
