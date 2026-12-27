import { test, expect, type Page } from "@playwright/test";
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); if (wie) await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };

test("iemand toevoegen met rol, groep en ruimte, en een regel voor de cloud die diegene ziet", async ({ page, context, request }) => {
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  await request.post("/api/groepen", { headers, data: { naam: "Team <b>", leden: [{ id: 1, beheer: true }] } });
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 390, height: 780 });
  await login(page, "",  "browser-test-password"); await page.goto("/#instellingen/gebruikers");
  const form = page.locator("#userForm"); await form.getByText("Gebruiker toevoegen").click(); await form.locator("[name=name]").fill("Sanne"); await form.locator("[name=localpart]").fill("sanne");
  await form.locator("#userMeer summary").click(); await form.locator("[name=rol]").selectOption("betaler"); await expect(form).toContainText("stelt het budget in");
  await form.locator("[name=groep]").check(); await form.locator("[name=ruimte]").selectOption({ label: "10 GB" }); await foto(page, "toevoegen");
  await form.locator("[name=how][value=password]").check(); await form.locator("[name=password]").fill("sanne-password"); await form.locator("#userAdd").click();
  await expect(page.locator("#userList li", { hasText: "Sanne" })).toContainText("Betaler"); await expect(page.locator("#userList li", { hasText: "Sanne" })).toContainText("10");

  await page.goto("/#instellingen/beschermen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/afspraken"]').click();
  const regel = page.locator('[data-lijst] [data-id="delen-buiten"]'); await expect(regel).toContainText("Geen regel: Mag"); await page.locator("[data-lijst] summary", { hasText: "Delen en links" }).click(); await regel.locator("summary").click();
  await regel.locator("[name=stand]").selectOption("verplicht"); await regel.locator("[name=waarde]").selectOption("false"); await foto(page, "regel"); await regel.locator("button").click(); await expect(regel.locator("summary")).toContainText("Verplicht: Mag niet");
  await page.goto("/#instellingen/groepen"); await page.locator('.settings-sec[data-sec="groepen"] [data-open]').click(); await page.locator('dialog[open] [data-act="regels"]').click();
  await expect(page.locator("dialog[open]")).toContainText("Vastgezet door de eigenaar van de cloud"); await foto(page, "regel-groep");

  await context.clearCookies(); await login(page, "sanne", "sanne-password"); await page.goto("/#instellingen/ik"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/afspraken"]').click();
  await expect(page.locator('.settings-sec[data-sec="afspraken"]')).toContainText("Mag niet, gekozen door de eigenaar van de cloud"); await foto(page, "regel-lid");
  expect(errors).toEqual([]);
});
