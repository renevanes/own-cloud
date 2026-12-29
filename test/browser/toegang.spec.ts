import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
test.beforeEach(async ({ request }) => {
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  for (const [name, localpart] of [["Sanne <b>", "sanne"], ["Tim", "tim"]]) await request.post("/api/users", { headers, data: { name, localpart, password: `${localpart}-password` } });
  const agenda = (await (await request.post("/api/calendars", { headers, data: { name: "Verrassing", color: "#112233" } })).json()).id;
  await request.post("/api/sharing", { headers, data: { kind: "calendar", resourceId: agenda, member: "tim", role: "read" } });
});

test("de eigenaar geeft een rol en trekt iets in; een controleur kijkt mee op de telefoon", async ({ page, context }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.setViewportSize({ width: 390, height: 780 }); await login(page, "owner", "browser-test-password");
  await page.goto("/#instellingen/gebruikers");
  const sanne = page.locator("#userList li", { hasText: "Sanne <b>" }); await sanne.locator("summary").click(); await sanne.locator('[data-act="rol"]').click();
  const dlg = page.locator("#rechtenDlg"); await expect(dlg.locator("h3")).toHaveText("Sanne <b>"); await expect(dlg.locator('[name="tot"]')).toHaveCount(0); await dlg.locator('[name="rol"]').selectOption("controleur"); await expect(dlg.locator('[name="tot"]')).toBeVisible();
  await dlg.getByRole("button", { name: "Klaar" }).click(); await expect(dlg).toBeHidden(); await expect(sanne.locator(".pill")).toHaveText("Controleur"); await vensterDicht(page);
  await page.goto("/#instellingen/beschermen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/toegang"]').click();
  const root = page.locator('.settings-sec[data-sec="toegang"]'); await expect(root).toContainText("Sanne <b>");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/toegang.png` });
  await root.locator("summary", { hasText: "Met elkaar gedeeld" }).click(); await expect(root).toContainText("Owner deelt een agenda met Tim"); await expect(root).not.toContainText("Verrassing");
  await root.locator('[data-soort="delen"]').click(); await expect(root.locator('[role="status"]')).toHaveText("Ingetrokken.");
  await page.goto("/#instellingen/logboek"); const log = page.locator('.settings-sec[data-sec="logboek"]');
  await expect(log).toContainText("Owner maakte Sanne <b> controleur"); await expect(log).toContainText("Owner stopte met delen: een agenda");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/logboek.png` });
  await log.locator("#logGroep").selectOption("delen"); await expect(log).not.toContainText("controleur");

  await context.clearCookies(); await login(page, "sanne", "sanne-password"); await page.goto("/#instellingen/ik");
  await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/toegang"]').click(); await expect(root).toContainText("Eigenaar"); await expect(root.locator("[data-weg]")).toHaveCount(0);
  await context.clearCookies(); await login(page, "tim", "tim-password"); await page.goto("/#instellingen/ik"); await expect(page.locator('.settings-sec:not([hidden]) a[href="#instellingen/account"]')).toBeVisible();
  await expect(page.locator('.settings-sec:not([hidden]) a[href="#instellingen/logboek"]')).toHaveCount(0);
  await page.goto("/#instellingen/logboek"); await expect(log).toBeHidden();
  expect(errors).toEqual([]);
});
