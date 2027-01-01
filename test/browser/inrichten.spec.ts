/** Je werkomgeving instellen: de kaart op Vandaag, de lijst, en wat de eigenaar voor een ander vastzet. */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); } };
const login = async (page: Page, woord: string, wie?: string) => { await page.goto("/"); if (wie) await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("na het inloggen wijst een kaart op Vandaag de weg, kiezen werkt meteen, en de rest is met één tik goed", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  await request.post("/api/users", { headers, data: { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false } });
  await request.put("/api/beleid", { headers, data: { id: "rust", stand: "verplicht", waarde: "nacht" } });
  await page.setViewportSize({ width: 360, height: 740 }); await login(page, "sanne-password", "sanne");

  const kaart = page.locator("#dagInrichten"), root = page.locator('.settings-sec[data-sec="inrichten"]'), stap = (id: string) => root.locator(`[data-stap="${id}"]`);
  await expect(kaart).toContainText("Stel je werkomgeving in"); await foto(page, "kaart");
  expect(await page.locator("#tab-vandaag").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  await kaart.locator("a").click(); await expect(stap("rust")).toContainText("Bepaald door de eigenaar van de cloud"); await expect(stap("rust").locator("button, a")).toHaveCount(0); await expect(stap("afspraken")).toHaveCount(0);
  await foto(page, "lid"); expect(await past(page)).toBe(true);

  await stap("startscherm").locator("button").click(); const venster = page.locator("dialog[open]"); await expect(venster.getByLabel("Vandaag")).toBeChecked(); await foto(page, "kiezen");
  await venster.getByLabel("Mail").check(); await venster.getByRole("button", { name: "Opslaan" }).click(); await expect(stap("startscherm")).toHaveAttribute("data-stand", "klaar"); await expect(stap("startscherm")).toContainText("Mail");
  await stap("uiterlijk").locator("a").click(); await expect(page.locator('.settings-sec[data-sec="weergave"]')).toBeVisible(); await page.goBack(); await expect(stap("uiterlijk")).toHaveAttribute("data-stand", "klaar");
  await root.locator("[data-goed]").click(); await expect(stap("tweede-stap")).toHaveAttribute("data-stand", "open"); await expect(root.locator('[data-stand="open"]')).toHaveCount(1); await expect(root).toContainText("De tweede stap is hier verplicht"); await foto(page, "klaar");
  await page.goto("/"); await page.reload(); await expect(page.locator('[data-tab="mail"]')).toHaveClass(/active/); await page.locator('[data-tab="vandaag"]').click(); await expect(kaart).toBeVisible();
  await page.goto("/#instellingen/meldingen"); await page.locator('.settings-sec[data-sec="meldingen"] summary', { hasText: "Stille uren" }).click(); await expect(page.locator("[name=stil]")).toBeDisabled(); await foto(page, "stille-uren");
  expect(fouten).toEqual([]);
});

test("de eigenaar ziet ook wat voor de hele cloud geldt, en kan de kaart wegtikken", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  const { user } = await (await request.post("/api/users", { headers, data: { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false } })).json();
  await request.post("/api/groepen", { headers, data: { naam: "Team <b>", leden: [{ id: 1, beheer: true }, { id: user.id }] } });
  await page.setViewportSize({ width: 1280, height: 800 }); await login(page, "browser-test-password", "owner");
  const kaart = page.locator("#dagInrichten"); await expect(kaart).toBeVisible(); await foto(page, "computer-vandaag");
  await page.goto("/#instellingen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/inrichten"]').click();
  const root = page.locator('.settings-sec[data-sec="inrichten"]'); await expect(root).toContainText("Voor iedereen in je cloud"); await expect(root.locator('[data-stap="afspraken"]')).toBeVisible(); await expect(root).toContainText("Team <b>"); await foto(page, "computer");
  await page.setViewportSize({ width: 360, height: 740 }); await page.reload(); await expect(root.locator("summary").first()).toBeVisible(); await foto(page, "eigenaar-telefoon"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('[data-tab="vandaag"]').click(); await kaart.getByRole("button").click(); await expect(kaart).toBeHidden(); await page.reload(); await expect(page.locator("#dagTitel")).toBeVisible(); await expect(kaart).toBeHidden();
  expect(fouten).toEqual([]);
});
