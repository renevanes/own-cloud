import { test, expect } from "@playwright/test";

test("een factuur op de telefoon: van open uren tot betaald, met pdf in een mail", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } });
  const k = await (await request.post("/api/klanten", { headers, data: { naam: "Bakkerij <b>Jansen</b>", adressen: ["jan@outside.test"], tarief: 9000 } })).json(), dag = new Date().toLocaleDateString("sv-SE");
  await request.post("/api/uren", { headers, data: { klant: k.id, dag, minuten: 80, tekst: "Ontwerp" } });
  await request.post("/api/ritten", { headers, data: { klant: k.id, dag, van: "Thuis", naar: "Zeist", meters: 10000 } });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#werk/facturen"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const dlg = page.locator("#werkDlg"), klaar = async () => { await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); }, vul = async (velden: Record<string, string>) => { for (const [n, v] of Object.entries(velden)) await dlg.locator(`[name=${n}]`).fill(v); };

  await page.locator('[data-fdoe="bedrijf"]').click();
  await vul({ naam: "Studio Rene", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91 ABNA 0417 1643 01" });
  await dlg.locator("button.primary").click(); await expect(dlg.locator(".error")).toContainText("IBAN"); await vul({ iban: "NL91 ABNA 0417 1643 00" }); await klaar();

  await page.locator('[data-fdoe="nieuw"]').click(); await page.locator(`[data-voor="${k.id}"]`).click(); await dlg.locator("[name=tot]").fill(dag); await dlg.locator("[name=ritten]").check(); await expect(dlg.locator(".werk-som")).toContainText("122,50"); await klaar();
  await expect(page.locator("#factuurRegels li")).toHaveCount(2); await expect(page.locator('[data-fdoe="definitief"]')).toBeDisabled();
  await page.locator('.factuur-mis [data-fdoe="klant"]').click(); await vul({ straat: "Dorpsstraat 1", postcode: "1234 AB", plaats: "Zeist" }); await klaar();
  await page.locator('[data-regel="0"]').click(); await expect(dlg.locator("[name=aantal]")).toHaveValue("1:20"); await vul({ tekst: "Ontwerp en overleg" }); await klaar(); await expect(page.locator(".factuur-som")).toContainText("148,23");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('[data-fdoe="definitief"]').click(); await klaar(); await expect(page.locator("#werkTitel")).toHaveText(/-0001$/);

  await page.locator('[data-fdoe="mail"]').click(); await expect(page.locator(".opstel-bijlagen")).toContainText(".pdf"); await expect(page.locator(".opstel-bijlagen")).toContainText(".xml"); await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  await page.locator('[data-fdoe="betaald"]').click(); await klaar(); await expect(page.locator(".factuur-stand")).toContainText("Betaald");
  await page.locator("#werkTerug").click(); await expect(page.locator("#factuurLijst")).toContainText("Bakkerij <b>Jansen</b>"); expect(fouten).toEqual([]);
});
