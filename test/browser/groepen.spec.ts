import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
test.beforeEach(async ({ request }) => {
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  for (const [name, localpart] of [["Sanne <b>", "sanne"], ["Tim", "tim"]]) await request.post("/api/users", { headers, data: { name, localpart, password: `${localpart}-password` } });
});

test("de eigenaar maakt een groep op de telefoon; een lid opent de map en deelt een lijst met de groep", async ({ page, context }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 }); await login(page, "owner", "browser-test-password");
  await page.goto("/#instellingen/mensen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/groepen"]').click();
  const root = page.locator('.settings-sec[data-sec="groepen"]'), dlg = page.locator("dialog[open]"); await expect(root).toContainText("Er is nog geen groep.");
  await root.locator("[data-nieuw]").click(); await dlg.locator('[name="naam"]').fill("Thuis <i>"); await dlg.locator('[name="soort"]').selectOption("gezin");
  await dlg.locator('[name="lid"]').nth(1).check(); await dlg.locator('[name="adres"]').fill("thuis"); await foto(page, "groep-nieuw");
  await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0); await expect(root).toContainText("Thuis <i>"); await expect(root).toContainText("2 mensen"); await foto(page, "groepen");
  await root.locator("[data-open]").click(); await expect(dlg).toContainText("Sanne <b>"); await expect(dlg).toContainText("thuis@"); await foto(page, "groep");
  await dlg.locator('[data-act="wijzig"]').click(); await expect(dlg.locator('[name="deel"][value="file"]')).toBeDisabled(); await dlg.locator("[data-close]").click();
  await vensterDicht(page); await page.goto("/#instellingen/toegang"); await expect(page.locator('.settings-sec[data-sec="toegang"]')).toContainText("in groep Thuis <i>");

  await context.clearCookies(); await login(page, "sanne", "sanne-password"); await page.goto("/#instellingen/ik");
  await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/groepen"]').click(); await expect(root.locator("[data-nieuw]")).toHaveCount(1);
  await root.locator("[data-open]").click(); await expect(dlg.locator('[data-act="weg"]')).toHaveCount(0); await expect(dlg.locator('[data-act="wijzig"]')).toHaveCount(0);
  await dlg.getByText("Map openen").click(); await expect(page.locator("#tab-bestanden")).toContainText("Thuis <i>"); await foto(page, "groep-map");
  await page.evaluate(async () => { await fetch("/api/calendars", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Sport", color: "#112233" }) }); });
  await page.goto("/#agenda"); await page.locator("#calList").evaluate((b: HTMLElement) => b.click()); await dlg.locator('[aria-label="Meer over Sport"]').click(); await dlg.locator('[data-act="share"]').click();
  await dlg.locator('[name="member"]').selectOption({ label: "Thuis <i> (groep)" }); await expect(dlg.locator("button.primary")).toHaveText("Delen"); await foto(page, "groep-delen");
  await dlg.locator("button.primary").click(); await expect(dlg.locator(".deel-rij")).toContainText("Thuis <i>");

  await context.clearCookies(); await login(page, "tim", "tim-password"); await page.goto("/#instellingen/ik"); await expect(page.locator('.settings-sec:not([hidden]) a[href="#instellingen/account"]')).toBeVisible();
  await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/groepen"]').click(); await expect(root.locator("[data-nieuw]")).toBeVisible();
  await root.locator("[data-nieuw]").click(); await expect(dlg.locator('[name="adres"]')).toHaveCount(0); await dlg.locator('[name="naam"]').fill("Club"); await dlg.locator('[name="lid"][value]').nth(1).check();
  await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0); await expect(root).toContainText("Club"); await foto(page, "groep-lid");
  await root.locator("[data-open]").filter({ hasText: "Club" }).click(); await expect(dlg.locator('[data-act="wijzig"]')).toHaveCount(1); await expect(dlg.locator('[data-act="weg"]')).toHaveCount(0); await expect(dlg.locator('[data-act="post"]')).toHaveCount(0);
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page);
  // Over de leden beslist Tim pas als de eigenaar dat aanzet.
  await root.locator("[data-open]").filter({ hasText: "Club" }).click(); await expect(dlg).toContainText("beslis je hier niet"); await expect(dlg.locator('[data-act="regels"]')).toHaveCount(0); await foto(page, "groep-van-lid");
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page);
  await context.clearCookies(); await login(page, "owner", "browser-test-password"); await page.goto("/#instellingen/groepen"); await root.locator("[data-open]").filter({ hasText: "Club" }).click();
  await expect(dlg.locator('[data-act="regels"]')).toHaveCount(0); await dlg.locator('[data-act="wijzig"]').click(); await expect(dlg.locator('[name="beslist"]')).not.toBeChecked(); await dlg.locator('[name="beslist"]').check(); await foto(page, "groep-beslist");
  await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0); await root.locator("[data-open]").filter({ hasText: "Club" }).click(); await expect(dlg.locator('[data-act="regels"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});
