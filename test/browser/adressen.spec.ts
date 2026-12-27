import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };

test("de eigenaar geeft iemand een extra adres en voegt een domein toe; het adres is te kiezen als afzender", async ({ page, request }) => {
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  await request.post("/api/users", { headers, data: { name: "Sanne <b>", localpart: "sanne", password: "sanne-password" } });
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const root = page.locator('.settings-sec[data-sec="adressen"]'), dlg = page.locator("dialog[open]");
  await page.goto("/#instellingen/maildomein"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/adressen"]').click();
  const adres = async (local: string, wie: string) => { await root.locator('[data-nieuw="adres"]').click(); await dlg.locator("[name=local]").fill(local); await dlg.locator("[name=wie]").selectOption({ label: wie }); };
  await adres("sanne", "Sanne <b>"); await dlg.locator("button.primary").click(); await expect(dlg.locator(".error")).toContainText("al in gebruik"); await foto(page, "adres-nieuw");
  await dlg.locator("[name=local]").fill("info"); await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0); await expect(root).toContainText("info@browser.test"); await expect(root).toContainText("Sanne <b>");
  await adres("winkel", "Owner"); await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0);
  await root.locator('[data-nieuw="domein"]').click(); await dlg.locator("[name=domein]").fill("tweede.invalid"); await dlg.locator("button.primary").click();
  await expect(dlg).toContainText("tweede.invalid"); await expect(dlg.locator("#dom-code")).toHaveValue(/^eigen-cloud-domein=[0-9a-f]{32}$/); await foto(page, "domein-bewijs");
  await dlg.locator("[data-kijk]").click(); await expect(dlg.locator(".error")).toContainText("staat er nog niet", { timeout: 20_000 }); await dlg.locator("[data-close]").click();
  await expect(root).toContainText("Nog niet bewezen"); await foto(page, "adressen");

  await vensterDicht(page); await page.goto("/#mail"); await page.reload(); await page.locator("#composeFab").click(); const van = page.locator("#composeForm [name=from]");
  await expect(van).toBeVisible(); await van.selectOption({ label: "winkel@browser.test" }); await foto(page, "adres-afzender");
  const verstuurd = page.waitForRequest((r) => /\/api\/mail\/(send|drafts)/.test(r.url()) && r.method() !== "GET");
  await page.locator("#composeForm [name=to]").fill("sanne@browser.test"); await page.locator("#composeForm [name=subject]").fill("Hoi");
  expect((await verstuurd).postData()).toContain("winkel@browser.test");
  expect(errors).toEqual([]);
});
