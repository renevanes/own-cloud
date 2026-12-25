import { test, expect, type Page } from "@playwright/test";
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#loginForm")).toBeHidden(); };
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };

test("de eigenaar draagt de cloud over en de ander neemt hem aan", async ({ page, context, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  await request.post("/api/users", { headers, data: { name: "Sanne", localpart: "sanne", password: "Sanne-password" } });

  page.setDefaultTimeout(5000); await page.setViewportSize({ width: 390, height: 780 }); await login(page, "owner", "browser-test-password");
  const vak = page.locator('.settings-sec[data-sec="eigenaar"]');
  await page.goto("/#instellingen/mensen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/eigenaar"]').click();
  await expect(vak.locator("select")).toContainText("Sanne"); await foto(page, "eigenaar-vraag"); await vak.locator("summary").first().click(); await foto(page, "eigenaar-uitleg");
  await vak.locator("[name=password]").fill("fout-wachtwoord"); await vak.locator("button.primary").click(); await expect(vak.locator(".error")).toContainText("Controleer je wachtwoord");
  await vak.locator("[name=password]").fill("browser-test-password"); await vak.locator("button.primary").click(); await expect(vak).toContainText("Je vroeg Sanne"); await foto(page, "eigenaar-wacht");

  await context.clearCookies(); await login(page, "sanne", "Sanne-password"); await page.goto("/#instellingen/ik"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/eigenaar"]').click();
  await expect(vak).toContainText("Owner vraagt of jij de cloud overneemt"); await foto(page, "eigenaar-aannemen");
  await vak.locator("[name=password]").fill("Sanne-password"); await vak.locator("button.primary").click();
  await expect(page.locator('.settings-sec[data-sec="mijncloud"] a[href="#instellingen/mensen"]')).toBeVisible({ timeout: 10_000 }); await foto(page, "eigenaar-klaar");
  expect(errors).toEqual([]);
});
