import { test, expect, type Page } from "@playwright/test";
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };

test("een groep krijgt een mailadres, en een lid schrijft eraan door de naam te typen", async ({ page, context, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` }, id: number[] = [];
  for (const naam of ["Sanne", "Tim"]) id.push((await (await request.post("/api/users", { headers, data: { name: naam, localpart: naam.toLowerCase(), password: `${naam}-password` } })).json()).user.id);
  await request.post("/api/groepen", { headers, data: { naam: "Verkoop <b>", leden: [{ id: id[0], beheer: true }, { id: id[1] }] } });
  await page.setViewportSize({ width: 390, height: 780 }); await login(page, "owner", "browser-test-password");
  const root = page.locator('.settings-sec[data-sec="groepen"]'), dlg = page.locator("dialog[open]");
  await page.goto("/#instellingen/groepen"); await root.locator("[data-open]").click(); await expect(dlg.locator('[data-act="schrijf"]')).toHaveCount(0);
  await dlg.getByText("Een mailadres geven").click(); await dlg.locator('[name="adres"]').fill("verkoop"); await expect(dlg).toContainText("Mail van buiten wordt geweigerd.");
  await dlg.locator('[name="hoe"]').selectOption("ieder"); await expect(dlg).toContainText("Iedereen krijgt een eigen kopie en antwoordt vanaf zijn eigen adres."); await foto(page, "groepspost");
  await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0);
  await root.locator("[data-open]").click(); await expect(dlg).toContainText("verkoop@browser.test"); await expect(dlg).toContainText("Alleen mensen in deze cloud kunnen erheen mailen."); await foto(page, "groep-met-adres");

  // Een beheerder die niet de eigenaar is, kan het niet openzetten voor buiten.
  await context.clearCookies(); await login(page, "sanne", "Sanne-password"); await page.goto("/#instellingen/groepen");
  await root.locator("[data-open]").click(); await dlg.getByText("Mail van de groep regelen").click(); await expect(dlg.locator('[name="van"] option')).toHaveCount(2); await dlg.locator("[data-close]").click();
  await root.locator("[data-open]").click(); await dlg.getByText("Mail aan de groep schrijven").click(); await expect(page.locator("#composeForm [name=to]")).toHaveValue("verkoop@browser.test");
  await page.locator("#composeForm [name=to]").fill(""); await page.locator("#composeForm [name=to]").pressSequentially("verk"); await expect(page.locator("#aanvullen-to")).toContainText("groep met 2 mensen"); await foto(page, "groep-aanvullen");
  await page.locator("#aanvullen-to li").first().click(); await expect(page.locator("#composeForm [name=to]")).toHaveValue("verkoop@browser.test, ");
  await page.locator("#composeForm [name=subject]").fill("Vergadering"); await page.locator("#composeForm textarea").fill("Tot morgen"); await page.locator("#sendBtn").click(); await expect(page.locator("#composeDlg")).toBeHidden(); await page.waitForFunction(() => !history.state?.venster);
  await context.clearCookies(); await login(page, "tim", "Tim-password"); await page.goto("/#mail"); await expect(page.locator("#messages li", { hasText: "Vergadering" })).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});
