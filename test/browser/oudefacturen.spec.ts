import { test, expect } from "@playwright/test";
import { appInstellingen } from "./toestel.js";

test("oude facturen: lijst en pdf's samen, eerst kijken, en weer weghalen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); await request.put("/api/facturen/bedrijf", { headers, data: { naam: "Mijn Zaak", straat: "Dorp 1", postcode: "1234 AB", plaats: "Zeist", kvk: "12345678", btw: "NL001234567B01", iban: "NL91ABNA0417164300" } });
  await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/of-${n}.png` }); } };
  await page.goto("/#werk/facturen"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await appInstellingen(page); const dlg = page.locator("#werkDlg"), knop = dlg.locator("button.primary"); await dlg.locator('[data-in="oud"]').click(); await expect(dlg.locator("h3")).toHaveText("Oude facturen inlezen"); await foto("begin");
  const lijst = "Factuurnummer;Datum;Klant;Zonder btw;Met btw;Openstaand\n2026-0041;5-10-2026;Café <b>Zoë</b>;1000;1210;0\n2026-0042;2-11-2026;Bakker Bart;100;121;121\n2026-0043;9-11-2026;Bakker Bart;100;199;0\n";
  await dlg.locator("[name=bestanden]").setInputFiles([{ name: "facturen.csv", mimeType: "text/csv", buffer: Buffer.from(lijst) }, { name: "2026-0041.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") }, { name: "folder.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") }]); await knop.click();
  await expect(dlg).toContainText("2 facturen erbij"); await expect(dlg).toContainText("Er komen 2 klanten bij"); await expect(dlg).toContainText("De btw past niet bij het totaal"); await foto("bekijk");
  expect((await (await request.get("/api/facturen", { headers })).json()).items).toHaveLength(0); await knop.click();
  await expect(dlg).toContainText("2 facturen bekeken"); await expect(dlg).toContainText("Eén pdf hoort bij een factuur uit je lijst"); await expect(dlg).toContainText("folder.pdf"); await foto("klaar"); await knop.click();
  await expect(page.locator("#factuurLijst > li")).toHaveCount(2); await expect(page.locator("#factuurLijst")).toContainText("Café <b>Zoë</b>"); await foto("lijst");
  await page.locator("#factuurLijst [data-factuur]").last().click(); await expect(page.locator('[data-fdoe="oudweg"]')).toBeVisible(); await expect(page.locator("#werkVak")).not.toContainText("E-factuur"); await foto("een");
  await page.locator('[data-fdoe="oudweg"]').click(); await dlg.locator("[data-weg]").click(); await expect(page.locator("#factuurLijst > li")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
