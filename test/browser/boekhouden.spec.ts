import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" }); // anders gaan de verzoeken buiten de nagemaakte antwoorden om

test("boekhoudpakket: koppelen, kiezen vanaf wanneer, overzetten en wat er misging", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/b-${n}.png` }); } };
  // Het pakket zelf staat in test/boekhouden.test.ts; hier alleen het scherm.
  const st: Record<string, unknown> & { verkoop: number } = { koppelingen: [], keuze: null, begin: "2026-10-01", verkoop: 0, inkoop: 0, over: 0, fouten: [], anders: [] }, gevraagd: unknown[] = [];
  await page.route("**/api/boekhouden", async (r) => { if (r.request().method() === "PUT") { const b = r.request().postDataJSON(); gevraagd.push(b); Object.assign(st, { keuze: b, verkoop: 3, inkoop: 2 }); } await r.fulfill({ json: st }); });
  let ronde = 0; await page.route("**/api/boekhouden/stuur", async (r) => { ronde++; Object.assign(st, ronde === 1 ? { verkoop: 1, over: 4 } : { verkoop: 0, inkoop: 1, over: 4, fouten: [{ soort: "inkoop", id: "x1", naam: "Drukkerij De <b>Pers</b>", nummer: "L-9", fout: "Moneybird zegt: contact is niet goed" }] }); if (ronde === 1) st.inkoop = 0; await r.fulfill({ json: { gedaan: ronde === 1 ? 4 : 0, mis: ronde === 1 ? 0 : 1, wacht: 0, stand: st } }); });
  await page.goto("/#werk/geld"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const rij = page.locator('[data-gdoe="boekhouden"]'); await expect(rij).toContainText("Koppel Exact Online of Moneybird"); await foto("geld"); await rij.click(); await foto("leeg");
  await page.locator("#werkDlg [data-koppel]").click(); await expect(page).toHaveURL(/instellingen\/koppelingen/); await page.locator("[data-nieuw]").click(); await expect(page.locator("#koppelDlg")).toContainText("Moneybird"); await foto("koppelen"); await page.keyboard.press("Escape");
  Object.assign(st, { koppelingen: [{ id: "k1", naam: "Moneybird, Mijn zaak", dienst: "moneybird", fout: null }] });
  await page.goto("/#werk/geld"); await expect(rij).toContainText("Kies vanaf wanneer"); await rij.click(); await foto("instellen"); await page.locator("#werkDlg [name=vanzelf]").check(); await page.locator("#werkDlg button.primary").click();
  await expect.poll(() => gevraagd).toEqual([{ koppeling: "k1", vanaf: "2026-10-01", vanzelf: true, keuzes: {} }]); await expect(page.locator("#boekStand")).toContainText("5 facturen om over te zetten"); await foto("klaar");
  await page.locator("#werkDlg [data-stuur]").click(); await expect(page.locator("#werkDlg [data-stuk]")).toContainText("Drukkerij De <b>Pers</b>"); expect(ronde).toBe(2); await foto("fout");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.locator("#werkDlg [data-close]").click(); await expect(rij).toContainText("Eén factuur lukte niet"); expect(fouten).toEqual([]);
});
