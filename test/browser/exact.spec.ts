import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("Exact Online: gegevens, aanmelden met een code en rekeningen kiezen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/ex-${n}.png` }); } };
  await page.goto("/#instellingen/koppelingen"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="koppelingen"]'), dlg = page.locator("#koppelDlg"); await scherm.locator("[data-nieuw]").click(); await dlg.locator('[data-dienst="exact"]').click();
  await expect(dlg.locator("[name=_terug]")).toHaveValue(/^https:\/\/.*\/api\/koppelingen\/terug$/); await foto("gegevens");
  await dlg.locator("[name=id]").fill("app-1"); await dlg.locator("[name=geheim]").fill("geheim"); await dlg.locator("button.primary").click();
  const link = dlg.locator("a.btn"); await expect(link).toHaveAttribute("href", /^https:\/\/start\.exactonline\.nl\/api\/oauth2\/auth\?client_id=app-1&/); await foto("aanmelden");
  await dlg.locator("[name=code]").fill("123456"); await dlg.locator("button.primary").click(); await expect(dlg.locator(".error")).toContainText("Meld je eerst aan");
  await page.keyboard.press("Escape"); await expect(scherm.locator("[data-open]")).toContainText("Nog aanmelden"); await scherm.locator("[data-open]").click(); await expect(dlg.locator("[name=code]")).toBeVisible();
  await dlg.locator('[data-act="gegevens"]').click(); await expect(dlg.locator("[name=id]")).toHaveValue("app-1"); await page.keyboard.press("Escape");
  // Wat Exact zelf teruggeeft staat in test/exact.test.ts; hier alleen het scherm.
  const st = { koppelingen: [{ id: "k1", naam: "Exact Online, Mijn zaak", dienst: "exact", fout: null }], keuze: null as unknown, begin: "2026-10-01", verkoop: 0, inkoop: 0, over: 0, fouten: [], anders: [] }; let bewaard: unknown;
  await page.route("**/api/boekhouden", async (r) => { if (r.request().method() === "PUT") st.keuze = bewaard = r.request().postDataJSON(); await r.fulfill({ json: st }); });
  await page.route("**/api/boekhouden/keuzes?*", (r) => r.fulfill({ json: { vragen: [{ id: "omzet", naam: "Omzet boeken op", nu: "a", lijst: [{ id: "a", naam: "8000 Omzet" }, { id: "b", naam: "8010 <b>Overig</b>" }] }, { id: "kosten", naam: "Kosten boeken op", nu: "c", lijst: [{ id: "c", naam: "4900 Overige kosten" }, { id: "d", naam: "4300 Kantoor" }] }, { id: "verkoopboek", naam: "Verkoopboek", nu: "70", lijst: [{ id: "70", naam: "70 Verkoop" }] }] } }));
  await page.goto("/#werk/geld"); await page.locator('[data-gdoe="boekhouden"]').click(); const w = page.locator("#werkDlg"); await expect(w.locator("[name^=k_]")).toHaveCount(2); await w.locator("[name=k_kosten]").selectOption("d"); await foto("rekeningen"); await w.locator("button.primary").click();
  await expect(page.locator("#boekStand")).toBeVisible(); expect(bewaard).toMatchObject({ koppeling: "k1", keuzes: { omzet: "a", kosten: "d" } }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
