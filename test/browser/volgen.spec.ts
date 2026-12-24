import { test, expect } from "@playwright/test";

test("feestdagen volgen, bekijken zonder te wijzigen, en weer stoppen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.goto("/#agenda"); await page.reload(); const dlg = page.locator("#gezinDlg");
  await page.locator("#dayList [data-agendas]").click(); await dlg.locator("[data-volgen]").click();
  await dlg.locator('[data-act="adres"]').click(); await dlg.locator("[name=bron]").fill("https://10.0.0.1/geheim.ics"); await dlg.locator("[name=naam]").fill("Intern"); await dlg.locator("button.primary").click();
  await expect(dlg.locator(".error")).toContainText("niet via internet"); await dlg.locator("[data-close]").first().click();
  await page.locator("#dayList [data-agendas]").click(); await dlg.locator("[data-volgen]").click(); await dlg.locator('[data-act="feestdagen"]').click();
  await expect(dlg.locator(".agenda-keuze", { hasText: "Feestdagen" })).toBeVisible(); await expect(dlg).toContainText("Wordt vanzelf bijgehouden");
  await dlg.getByLabel("Meer over Feestdagen").click(); await expect(dlg).toContainText("Bijgewerkt op");
  // Sluiten terwijl het bijwerken nog loopt: het venster springt daarna niet weer open.
  await page.evaluate(() => { const w = window as any, echt = w.fetch; w.fetch = async (u: string, o: unknown) => { if (/agenda-volgen.*nu$/.test(u)) await new Promise((r) => { w.verder = r; }); return echt(u, o); }; });
  await dlg.locator('[data-act="nu"]').click(); await page.waitForFunction(() => !!(window as any).verder); await dlg.locator("[data-close]").first().click(); await expect(dlg).toBeHidden();
  // Eerst haalt de agenda alles opnieuw op, daarna het venster zelf.
  let keer = 0; page.on("response", (r) => { if (r.url().endsWith("/api/calendars")) keer++; });
  await page.evaluate(() => (window as any).verder()); await expect.poll(() => keer).toBeGreaterThan(1); await page.waitForTimeout(200); await expect(dlg).toBeHidden();
  // Naar 1 januari van volgend jaar: de feestdag staat er, en is alleen te bekijken.
  for (let m = new Date().getMonth(); m < 12; m++) await page.locator("#calNext").click();
  await page.locator("#calGrid .ev", { hasText: "Nieuwjaarsdag" }).click(); await page.locator("#dayList .item", { hasText: "Nieuwjaarsdag" }).click();
  await expect(page.locator("#eventDlgTitle")).toHaveText("Afspraak bekijken"); await page.locator('#eventDlg button[value="cancel"]').click();
  await page.locator("#newEvent").click(); await expect(page.locator("#calSelect option")).toHaveCount(1); await page.locator('#eventDlg button[value="cancel"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("#dayList [data-agendas]").click(); await dlg.getByLabel("Meer over Feestdagen").click(); await dlg.locator('[data-act="remove"]').click(); await expect(dlg.locator(".agenda-keuze")).toHaveCount(1);
  expect(errors).toEqual([]);
});
