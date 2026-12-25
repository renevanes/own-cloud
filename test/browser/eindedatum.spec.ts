import { test, expect, type Page } from "@playwright/test";
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#loginForm")).toBeHidden(); };
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };

test("delen tot een datum, een lid voegt iemand toe aan een open groep, en je leest wat er over jou in het logboek staat", async ({ page, context, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` }, id: Record<string, number> = {};
  for (const n of ["Sanne", "Tim"]) id[n] = (await (await request.post("/api/users", { headers, data: { name: n, localpart: n.toLowerCase(), password: `${n}-password` } })).json()).user.id;
  await request.post("/api/bestanden/map", { headers, data: { naam: "Jaarcijfers" } });
  const { id: groep } = await (await request.post("/api/groepen", { headers, data: { naam: "Buurt", leden: [{ id: 1, beheer: true }, { id: id.Tim }] } })).json();

  page.setDefaultTimeout(5000); await page.setViewportSize({ width: 390, height: 780 }); await login(page, "owner", "browser-test-password");
  await page.goto("/#instellingen/groepen"); await page.locator(`[data-open="${groep}"]`).click(); const dlg = page.locator("dialog[open]");
  await dlg.locator('[data-act="wijzig"]').click(); await dlg.locator('[name="open"]').check(); await foto(page, "groep-open"); await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0);

  await page.goto("/#bestanden"); await page.getByLabel("Meer voor Jaarcijfers").click(); await foto(page, "menu"); await dlg.locator("button", { hasText: "Delen" }).first().click(); await dlg.getByText("Met iemand in je cloud").click();
  await dlg.locator("[name=member]").selectOption("sanne@browser.test");
  await dlg.locator('[name="member"]').selectOption({ label: "Sanne (sanne@example.test)" }).catch(async () => dlg.locator('[name="member"]').selectOption({ index: 0 }));
  await dlg.locator('[name="tot"]').fill("2099-01-31"); await foto(page, "delen-tot"); await dlg.locator("form button.primary").click(); await expect(dlg.locator(".deel-rij")).toContainText("tot en met 31 januari 2099"); await foto(page, "delen-klaar");

  await context.clearCookies(); await login(page, "tim", "Tim-password"); await page.goto("/#instellingen/groepen"); await page.locator(`[data-open="${groep}"]`).click();
  await expect(dlg.locator('[data-act="wijzig"]')).toHaveCount(0); await dlg.locator('[data-act="erbij"]').click(); await foto(page, "groep-erbij"); await dlg.locator("select").selectOption({ label: "Sanne" }); await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0);
  await expect(page.locator(`[data-open="${groep}"]`)).toContainText("3 mensen");
  await page.goto("/#instellingen/ik"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/mijnlog"]').click();
  await expect(page.locator('.settings-sec[data-sec="mijnlog"]')).toContainText("Owner voegde Tim toe"); await foto(page, "mijnlog");
  expect(errors).toEqual([]);
});
