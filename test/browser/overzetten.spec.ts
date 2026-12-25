import { test, expect } from "@playwright/test";

test("wat mist er nog: per postvak en per jaar, afvinken, alles ophalen en een account erbij", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const { added } = await (await request.post("/api/mail-kopie", { headers: kop, data: { provider: "kpn", address: "rene@kpnmail.nl", password: "postvak-wachtwoord" } })).json();
  await request.patch(`/api/mail-kopie/${added}`, { headers: kop, data: { on: true, days: 30, folder: "" } });
  await request.post(`/api/mail-kopie/${added}/nu?wait=1`, { headers: kop, data: {} });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const foto = async (naam: string) => { if (process.env.FOTO) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.FOTO}/${naam}.png` }); } };
  await page.goto("/#instellingen/overzetten"); const sec = page.locator('.settings-sec[data-sec="overzetten"]'), dlg = page.locator("#overzettenDlg");
  await expect(sec.locator(".meer-row").first()).toContainText("2 van 4 mails hier", { timeout: 15_000 });
  await expect(sec).toContainText("2 mails staan nog alleen daar"); await foto("lijst");
  expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThan(1.3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await sec.locator('[data-af="fotos"]').check(); await expect(sec.locator("summary", { hasText: "Klaar" })).toContainText("1");
  await sec.locator(".meer-row").first().click(); await expect(dlg.locator(".over-jaren li").first()).toContainText(String(new Date().getUTCFullYear())); await foto("postvak");
  expect(await dlg.evaluate((d) => d.scrollHeight <= d.clientHeight + 1)).toBe(true);
  await dlg.getByRole("button", { name: "Alles ophalen" }).click();
  await expect(dlg.locator("[role=status]")).toHaveText("Alles is hier, 4 mails.", { timeout: 20_000 });
  await expect(dlg.getByRole("button", { name: "Alles ophalen" })).toHaveCount(0);
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await expect(dlg).toBeHidden(); await page.waitForFunction(() => !history.state?.venster);
  await expect(sec.locator("summary", { hasText: "Klaar" })).toContainText("2");
  await sec.locator("summary", { hasText: "Erbij koppelen" }).click(); await foto("erbij"); await sec.locator('ul [data-erbij="mail"].meer-row').click();
  await expect(page.locator("#mailstartDlg .start-tegel")).toHaveCount(12); await page.locator("#mailstartDlg").getByRole("button", { name: "Sluiten" }).click(); await page.waitForFunction(() => !history.state?.venster);
  await page.setViewportSize({ width: 1280, height: 800 }); await page.reload(); await expect(sec.locator(".meer-row").first()).toContainText("Alles is hier"); await foto("groot");
  expect(fouten).toEqual([]);
});
