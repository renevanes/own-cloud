import { test, expect, type Page } from "@playwright/test";
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };

test("de eigenaar vraagt een overdracht, wie weggaat kiest wat er mee mag, en daarna staat alles bij de ander", async ({ page, context, request }) => {
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  await request.post("/api/users", { headers, data: { name: "Sanne <b>", localpart: "sanne", password: "sanne-password" } });
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 390, height: 780 });
  const dlg = page.locator("dialog[open]"), open = async () => { await page.goto("/#instellingen/gebruikers"); const rij = page.locator("#userList li", { hasText: "Sanne <b>" }); await rij.locator("summary").click(); await rij.locator('[data-act="vertrek"]').click(); };
  await login(page, "owner", "browser-test-password"); await open(); await expect(dlg).toContainText("Foto's en albums"); await foto(page, "vertrek-vraag");
  await dlg.locator("button.primary").click(); await expect(dlg).toContainText("nog niet geantwoord"); await expect(dlg.locator("button.primary")).toHaveCount(0); await foto(page, "vertrek-wacht");

  await context.clearCookies(); await login(page, "sanne", "sanne-password");
  await page.evaluate(async () => { await fetch("/api/calendars", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Werk", color: "#112233" }) }); });
  await page.goto("/#instellingen/ik"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/vertrek"]').click();
  const root = page.locator('.settings-sec[data-sec="vertrek"]'); await expect(root).toContainText("overdragen aan Owner"); await foto(page, "vertrek-antwoord");
  await root.locator('[value="mail"]').uncheck(); await root.locator("button.primary").click(); await expect(root).toContainText("Je vindt het goed."); await expect(root.locator('[value="mail"]')).toHaveCount(0);

  await context.clearCookies(); await login(page, "owner", "browser-test-password"); await open(); await expect(dlg).toContainText("vindt het goed"); await expect(dlg).not.toContainText("Mail,"); await foto(page, "vertrek-klaar");
  await dlg.locator('[name="confirm"]').fill("sanne@browser.test"); await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0); await expect(page.locator("#userList")).not.toContainText("Sanne");
  expect(await page.evaluate(async () => (await (await fetch("/api/calendars")).json()).map((c: { name: string }) => c.name))).toContain("Werk (Sanne <b>)");
  expect(errors).toEqual([]);
});
