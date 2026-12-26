import { test, expect } from "@playwright/test";

test("OneDrive bijhouden: koppelen, een omgeving kiezen, en alleen daar staan de bestanden", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  const { geheim } = await (await request.post("/__test/onedrive")).json(); await request.post("/api/omgevingen/begin", { headers }); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/od-${n}.png` }); } };
  await page.goto("/#instellingen/onedrive"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="onedrive"]'), dlg = page.locator("#onedriveDlg"), kop = page.locator("#koppelDlg");
  await foto("leeg"); await scherm.locator("[data-koppel]").click(); await expect(kop.locator(".howto li")).toHaveCount(5); await expect(kop.locator("[name=_gedeeld], [name=_bedrijf]")).toHaveCount(0); await foto("stappen");
  await kop.locator("[name=id]").fill("app-1"); await kop.locator("[name=geheim]").fill(geheim); await kop.locator("button.primary").click();
  const { url } = await (await request.post("/__test/onedrive-ja", { data: { adres: await kop.locator("a.btn").getAttribute("href") } })).json(), code = /<h2>([\d ]+)<\/h2>/.exec(await (await request.get(url)).text())![1];
  await kop.locator("[name=code]").fill(code); await kop.locator("button.primary").click(); await expect(kop).toBeHidden(); await expect(page).toHaveURL(/#instellingen\/onedrive$/);
  await expect(scherm).toContainText("Er komen 2 bestanden mee", { timeout: 15_000 }); await expect(scherm.locator("[data-omgeving]")).toContainText("Privé");
  await scherm.locator("[data-omgeving]").click(); await dlg.locator("select").selectOption({ label: "Werk" }); await foto("omgeving"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await expect(scherm.locator("[data-omgeving]")).toContainText("Werk"); await foto("klaar");
  await scherm.locator("[data-aan]").click(); await expect(scherm).toContainText("2 bestanden binnen. Voor", { timeout: 15_000 }); await expect(scherm.locator("[data-omgeving]")).toContainText("Werk"); await foto("binnen");
  await scherm.locator("[data-letop]").click(); await dlg.locator('[data-wat="soort"]').click(); await expect(dlg).toContainText("OneNote"); await page.keyboard.press("Escape");
  const omg = (await (await request.get("/api/gdrive?dienst=onedrive", { headers })).json()).omgevingen as { id: number; naam: string }[], in_ = async (naam: string) => JSON.stringify(await (await request.get(`/api/bestanden?omgeving=${omg.find((o) => o.naam === naam)!.id}`, { headers })).json()).includes('"OneDrive"');
  expect([await in_("Werk"), await in_("Privé")]).toEqual([true, false]); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
