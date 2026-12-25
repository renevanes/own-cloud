import crypto from "node:crypto";
import { test, expect } from "@playwright/test";

test("facturen verhuizen uit Tools: lijst en pdf's kiezen, natellen en een website overnemen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } });
  await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/o-${n}.png` }); } };
  const pdf = Array.from({ length: 9 }, (_, i) => Buffer.from(`%PDF-1.4 factuur ${i}`)), sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
  const lijst = `Leverancier;Bestand;Factuurnummer;Factuurdatum;Bedrag;Bron;SHA-256\r\n${pdf.map((b, i) => `${i ? "Groothandel De Boer" : "Ziggo Zakelijk"};F${i}.pdf;2025-10${i};2025-0${i + 1}-05;${i + 1}21,00;${i ? "mail" : "website"};${sha(b)}`).join("\r\n")}\r\n`;
  const file = (name: string, buffer: Buffer, mimeType = "application/pdf") => ({ name, mimeType, buffer });

  await page.goto("/#werk/inkoop/overzetten"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await expect(page.locator("#werkTitel")).toHaveText("Verhuizen"); await foto("leeg");
  const kies = async (...f: ReturnType<typeof file>[]) => { const k = page.waitForEvent("filechooser"); await page.locator('[data-overzet="kies"]').click(); await (await k).setFiles(f); };
  await kies(file("dossier.csv", Buffer.from(lijst), "text/csv"), file("F0.pdf", pdf[0]), file("F1.pdf", pdf[1]), file("vreemd.pdf", Buffer.from("%PDF-1.4 vreemd")));
  await expect(page.locator("#werkDlg")).toContainText("Eén pdf staat niet in de lijst uit Tools."); await foto("vreemd"); await page.locator("#werkDlg [data-close]").click();
  await expect(page.locator("#overzet")).toContainText("van 9"); await expect(page.locator('[data-overzet="mist"]')).toContainText("7 pdf's ontbreken nog"); await foto("stand");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('[data-overzet="mist"]').click(); await expect(page.locator("#werkDlg li")).toHaveCount(6); await foto("mist"); await page.locator("#werkDlg [data-naar='6']").click(); await expect(page.locator("#werkDlg li")).toHaveCount(1); await page.locator("#werkDlg [data-close]").click();
  await page.locator('[data-overzet="websites"]').click(); await foto("websites"); await page.locator('#werkDlg [data-site="0"]').click(); await expect(page.locator("#werkDlg [name=naam]")).toHaveValue("Ziggo Zakelijk"); await expect(page.locator("#werkDlg [name=adres]")).toHaveValue(/ziggo/); await page.locator("#werkDlg [data-close]").click();
  await page.locator('[data-overzet="klaar"]').click(); await foto("klaar"); await page.locator("#werkDlg button.primary").click(); await expect(page).toHaveURL(/#werk\/inkoop$/);
  expect((await (await request.get("/api/inkoop-overzetten", { headers })).json()).totaal).toBe(0); expect(fouten).toEqual([]);
});
