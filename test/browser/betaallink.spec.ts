import { test, expect } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";

test("betaallink bij een factuur: koppelen, vanzelf in de mail, tonen en stoppen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, doe = async (m: "post" | "put" | "patch", url: string, data: object) => (await request[m](url, { headers, data })).json();
  const foto = async (n: string) => { if (process.env.PLAATJES) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.PLAATJES}/bl-${n}.png` }); } };
  await doe("put", "/api/gebruik", { soort: "zelfstandige" });
  await doe("put", "/api/facturen/bedrijf", { naam: "Studio Rene", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91 ABNA 0417 1643 00" });
  const k = await doe("post", "/api/klanten", { naam: "Bakkerij Jansen", adressen: ["jan@outside.test"], plaats: "Dorpsstraat 1, 1234 AB Zeist" }), f = await doe("post", "/api/facturen", { klant: k.id }), dag = new Date().toLocaleDateString("sv-SE");
  await doe("patch", `/api/facturen/${f.id}`, { regels: [{ tekst: "Advies", aantal: 10000, eenheid: "stuk", prijs: 10000, btw: "hoog" }] }); await doe("post", `/api/facturen/${f.id}/definitief`, { vandaag: dag });
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto(`/#werk/factuur/${f.id}`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const dlg = page.locator("#werkDlg"), knop = page.locator('[data-fdoe="link"]');

  await knop.click(); await expect(dlg).toContainText("Koppel je betaaldienst"); await foto("koppel"); await dlg.locator("[data-koppel]").click(); await page.locator("[data-nieuw]").click(); await expect(page.locator("#koppelDlg")).toContainText("Mollie"); await foto("kiezen");
  await page.locator('[data-dienst="betaalpagina"]').click(); await page.locator("#koppelDlg [name=adres]").fill("https://paypal.me/studio/{bedrag}EUR"); await foto("invullen"); await page.locator("#koppelDlg button.primary").click(); await expect(page.locator("#koppelDlg")).toBeHidden();

  await vensterDicht(page); await page.goto(`/#werk/factuur/${f.id}`); await page.locator('[data-fdoe="mail"]').click(); await expect(page.locator(".opstel-bijlagen")).toContainText(".pdf"); await expect(page.locator("#composeDlg textarea[name=text]")).toHaveValue(/Online betalen: https:\/\/paypal\.me\/studio\/121\.00EUR/); await foto("mail"); await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  await knop.click(); await expect(dlg.locator("[name=adres]")).toHaveValue("https://paypal.me/studio/121.00EUR"); await expect(dlg).toContainText("Vink de factuur zelf af"); await foto("link");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dlg.locator("[data-stop]").click(); await expect(dlg).toBeHidden(); await knop.click(); await expect(dlg).toContainText("Betaallink maken"); await dlg.locator("button.primary").click(); await expect(dlg.locator("[name=adres]")).toBeVisible(); await page.keyboard.press("Escape");

  await vensterDicht(page); await page.goto("/#instellingen/toegang"); const kop = page.locator("summary", { hasText: "Koppelingen met diensten" }); await kop.click(); await expect(page.locator("[data-soort=koppelingen]")).toBeVisible(); await foto("toegang"); expect(fouten).toEqual([]);
});
