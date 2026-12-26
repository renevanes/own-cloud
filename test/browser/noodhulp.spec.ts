/** Noodhulp op de telefoon: de eigenaar kiest iemand, die vraagt om het beheer, en na een ja kan die helpen (web/features/noodhulp.js). */
import { test, expect, type Page } from "@playwright/test";
test.use({ serviceWorkers: "block" });
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const beeld = async (page: Page, naam: string) => { if (process.env.BEELD) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.BEELD}/${naam}.png` }); } };
test.beforeEach(async ({ request }) => {
  const { token } = await (await request.post("/__test/reset")).json();
  await request.post("/api/users", { headers: { authorization: `Bearer ${token}` }, data: { name: "Sanne <b>", localpart: "sanne", password: "sanne-password" } });
});

test("kiezen, vragen, ja zeggen, helpen en stoppen", async ({ page, context }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.setViewportSize({ width: 360, height: 740 }); const root = page.locator('.settings-sec[data-sec="noodhulp"]');
  await login(page, "owner", "browser-test-password"); await page.goto("/#instellingen/mensen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/noodhulp"]').click();
  await root.getByRole("button", { name: "Iemand kiezen" }).click(); const dlg = page.locator("#noodhulpDlg"); await beeld(page, "nood-kies");
  await dlg.locator("[name=password]").fill("verkeerd"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg.locator(".error")).toContainText("Controleer je wachtwoord");
  await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); await expect(root.locator("[data-kies]")).toContainText("Sanne <b>"); await beeld(page, "nood-gekozen");

  await context.clearCookies(); await login(page, "sanne", "sanne-password"); await page.goto("/#instellingen/ik"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/noodhulp"]').click();
  await root.locator("[name=reden]").fill("De mail <i>doet</i> het niet"); await beeld(page, "nood-vraag"); await root.getByRole("button", { name: "Vraag om het beheer" }).click(); await expect(root).toContainText("Je vraag is verstuurd");

  await context.clearCookies(); await login(page, "owner", "browser-test-password"); await page.goto("/#instellingen/doen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/noodhulp"]').click();
  await expect(root).toContainText("De mail <i>doet</i> het niet"); await beeld(page, "nood-antwoord"); await root.getByRole("button", { name: /mag erbij/ }).click(); await expect(root).toContainText("kan nu bij het beheer");

  await context.clearCookies(); await login(page, "sanne", "sanne-password"); await page.goto("/#instellingen/noodhulp"); await expect(root.locator('a[href="#instellingen/logboek"]')).toBeVisible(); await beeld(page, "nood-beheer");
  await root.locator('a[href="#instellingen/logboek"]').click(); await expect(page.locator('.settings-sec[data-sec="logboek"]')).toContainText("Owner liet Sanne <b> bij het beheer");
  await page.goto("/#instellingen/gebruikers"); await expect(page.locator('.settings-sec[data-sec="gebruikers"]')).toBeHidden();
  // Een controle die pas klaar is als je al gestopt bent, zet het oude scherm niet terug.
  let los = () => {}, keer = 0, laat = false; const wacht = new Promise<void>((r) => (los = r)); await page.route("**/api/noodhulp/beheer", async (r) => { const antwoord = await r.fetch(); const eerste = !keer++; if (eerste) await wacht; await r.fulfill({ response: antwoord }); laat ||= eerste; });
  const eerste = page.waitForRequest("**/api/noodhulp/beheer"); await page.goto("/#instellingen/noodhulp"); await eerste; await page.goto("/#instellingen/mensen"); await page.goto("/#instellingen/noodhulp");
  await root.getByRole("button", { name: "Ik ben klaar met helpen" }).click(); await expect(root).toContainText("Vraag om het beheer");
  los(); await expect.poll(() => laat).toBe(true); await page.evaluate(() => new Promise((r) => setTimeout(r, 100))); await expect(root).toContainText("Vraag om het beheer");
  expect(errors).toEqual([]);
});
