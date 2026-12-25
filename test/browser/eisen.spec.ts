import { test, expect } from "@playwright/test";
import { base32Decode, totpCode } from "../../src/security/totp.js";

test("een tweede inlogstap verplichten, en eerst instellen als het uitstel voorbij is", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 390, height: 780 });
  const past = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));
  await page.goto("/"); await page.evaluate(async () => { await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }); });
  await page.goto("/#instellingen/iedereen"); await page.reload(); const sec = page.locator('.settings-sec[data-sec="iedereen"]');
  await expect(sec).toContainText("1 persoon logt in met alleen een wachtwoord"); await sec.locator("#stapEis").check(); await expect(sec).toContainText("Moet de tweede stap nog instellen"); expect(await past()).toBe(true);
  // Binnen de week blijft alles werken, met een regel op Vandaag.
  await page.goto("/#instellingen/doen"); await expect(page.locator('.settings-sec[data-sec="doen"]')).toContainText("Stel de tweede inlogstap in");

  await request.post("/__test/uitstel-voorbij", { data: { id: 1 } }); await page.reload(); const dlg = page.locator("#stapDlg"); await expect(dlg).toContainText("Stel eerst de tweede inlogstap in"); await page.keyboard.press("Escape"); await expect(dlg).toBeVisible();
  await dlg.locator("[name=password]").fill("fout"); await dlg.locator(".primary").click(); await expect(dlg.locator(".error")).toContainText("Controleer je wachtwoord");
  await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.locator(".primary").click(); const sleutel = await dlg.locator("code").innerText(); expect(await past()).toBe(true);
  await dlg.locator("[name=code]").fill(totpCode(base32Decode(sleutel))); await dlg.locator(".primary").click(); await expect(dlg).toContainText("Bewaar deze herstelcodes"); expect(await past()).toBe(true);
  await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0); await page.goto("/#instellingen/iedereen"); await expect(sec).toContainText("Iedereen heeft een tweede inlogstap");
  await sec.locator("#stapEis").uncheck(); await expect(sec).toContainText("Niet meer verplicht"); expect(errors).toEqual([]);
});
