import { test, expect } from "@playwright/test";

test("op de telefoon: een hele week invullen, een strippenkaart en een urenbriefje", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } });
  const k = await (await request.post("/api/klanten", { headers, data: { naam: "Bakkerij <b>Jansen</b>", adressen: ["jan@outside.test"], tarief: 9000 } })).json(), dag = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv-SE"); };
  await request.post("/api/uren", { headers, data: { klant: k.id, dag: dag(-7), minuten: 90, tekst: "Ontwerp" } });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#werk/uren"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const dlg = page.locator("#werkDlg"), klaar = async () => { await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); }, kiek = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.KIJK}/uren-${n}.png` }); } expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); };

  await page.locator('[data-doe="weekstaat"]').click(); await dlg.locator("[data-vorige]").click(); await expect(dlg.locator('[data-rij="0"]')).toHaveCount(7); await expect(dlg.locator("tfoot")).toContainText("1:30");
  await dlg.locator("[data-bij]").selectOption("admin"); await dlg.locator('[data-rij="1"]').first().fill("0:45"); await kiek("week"); expect(await dlg.locator("form").evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true); await klaar(); await expect(page.locator(".werk-uren")).toContainText("Administratie"); await expect(page.locator(".werk-uren")).toContainText("Ontwerp");

  await page.goto(`/#werk/klant/${k.id}`); await page.locator('[data-blok="projecten"]').click(); await page.locator('[data-doe="afspraakvast"]').click(); await dlg.locator("[name=minuten]").fill("10"); await dlg.locator("[name=bedrag]").fill("800"); await dlg.locator("[name=begin]").fill(dag(-30)); await dlg.locator("[name=factuur]").uncheck(); await kiek("afspraak"); await klaar();
  await expect(page.locator('[data-vast="0"]')).toContainText("Nog 7:00 van 10:00 uur"); await kiek("klant");
  await page.locator('[data-doe="briefjes"]').click(); await dlg.locator("[name=van]").fill(dag(-30)); await dlg.locator("[name=tot]").fill(dag(7)); await dlg.locator("button.primary").click(); await expect(dlg).toContainText("3:00 uur"); await kiek("briefje");
  await dlg.locator('[data-b="mail"]').click(); await expect(page.locator(".opstel-bijlagen")).toContainText(".pdf"); await page.keyboard.press("Escape");
  // Het mailvenster zet bij het sluiten zelf een stap terug; pas daarna naar een ander scherm.
  await expect(page.locator("#composeDlg")).toBeHidden(); await expect.poll(() => page.evaluate(() => history.state?.venster ?? "")).toBe("");
  await page.goto("/#werk/abonnementen"); await expect(dlg).toContainText("Nog geen vaste facturen"); await dlg.locator("[data-close]").first().click(); await page.locator('[data-kant="geld"]').click(); await page.locator('[data-gdoe="aanleveren"]').click(); await expect(dlg).toContainText("geen facturen"); expect(fouten).toEqual([]);
});
