import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";
test.beforeEach(async ({ request }) => { await request.post("/__test/reset"); });

test("iemand laten meekijken: code maken, de ander kijkt, jij ziet wat en stopt het", async ({ page, browser }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); const beeld = async (p: typeof page, naam: string) => { if (process.env.SCHERM) await p.screenshot({ path: `${process.env.SCHERM}/${naam}.png`, fullPage: true }); };
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/ik"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/meekijken"]').click();
  const root = page.locator('.settings-sec[data-sec="meekijken"]'); await expect(root.locator('[value="techniek"]')).toBeChecked(); await expect(root.locator('[value="mail"]')).not.toBeChecked(); await beeld(page, "mk1-tel");
  await root.locator('[value="mail"]').check(); await root.locator("form button.primary").click();
  const code = (await root.locator(".meekijk-code").textContent())!; expect(code).toMatch(/^\w{5}-\w{5}$/); await beeld(page, "mk2-tel");

  const ander = await browser.newContext({ baseURL: ADRES, viewport: { width: 1000, height: 800 }, locale: "nl-NL" }), h = await ander.newPage();
  await h.goto("/d/meekijken"); await beeld(h, "mk3-pc"); await h.locator('[name="naam"]').fill("Piet <b>"); await h.locator('[name="code"]').fill(code.toLowerCase()); await h.locator("button").click();
  await expect(h.locator("h1")).toHaveText("Meekijken bij Owner"); await beeld(h, "mk4-pc"); await expect(h.locator(".tabs a")).toHaveText(["Start", "Techniek", "Mail"]);
  await h.locator(".tabs a", { hasText: "Techniek" }).click(); await expect(h.locator("main")).toContainText("Gezondheid"); await beeld(h, "mk5-pc");
  await h.locator(".tabs a", { hasText: "Mail" }).click(); await h.locator("a", { hasText: "Inbox" }).click(); await expect(h.locator("main")).toContainText("Header safety"); await expect(h.locator("main")).not.toContainText("Message body"); await h.setViewportSize({ width: 390, height: 780 }); await beeld(h, "mk6-tel");
  await h.locator(".tabs a", { hasText: "Start" }).click(); await h.locator("textarea").fill("Zet je relay aan"); await h.locator("button", { hasText: "Versturen" }).click(); await expect(h.locator("main ul")).toContainText("Zet je relay aan");

  await page.reload(); await expect(root).toContainText("Piet <b> kijkt mee"); await expect(root).toContainText("Naam niet bevestigd");
  await expect(root).toContainText("Bekeek Mail: Inbox"); await expect(root).toContainText("Tip: Zet je relay aan"); await beeld(page, "mk7-tel");
  await root.locator('[data-act="stop"]').click(); await expect(root.locator('[role="status"]')).toContainText("Gestopt"); await beeld(page, "mk8-tel");
  await h.reload(); await expect(h.locator('[name="code"]')).toBeVisible(); await ander.close(); expect(errors).toEqual([]);
});
