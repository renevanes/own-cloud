import { test, expect } from "@playwright/test";
import { appInstellingen } from "./toestel.js";

const ubl = (nr: string, bedrag: string, iban: string) => Buffer.from(`<?xml version="1.0"?><Invoice xmlns:cac="a" xmlns:cbc="b"><cbc:ID>${nr}</cbc:ID><cbc:IssueDate>2026-11-05</cbc:IssueDate><cbc:DueDate>2026-12-05</cbc:DueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>NL123456789B01</cbc:CompanyID></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>Papier &amp; Zn. B.V.</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:PaymentMeans><cac:PayeeFinancialAccount><cbc:ID>${iban}</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans><cac:TaxTotal><cbc:TaxAmount>21.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxInclusiveAmount>${bedrag}</cbc:TaxInclusiveAmount></cac:LegalMonetaryTotal></Invoice>`);

test("facturen van leveranciers op de telefoon: toevoegen, nakijken, bewaren en een vreemd rekeningnummer", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } });
  await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/i-${n}.png` }); } };
  await page.goto("/#werk/facturen"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.locator('[data-kant="inkoop"]').click(); await expect(page).toHaveURL(/#werk\/inkoop$/); await foto("leeg");
  const bij = async (naam: string, buffer: Buffer) => { await page.locator("#werkNieuw").click(); await foto("erbij"); await page.locator("#werkDlg input[type=file]").setInputFiles({ name: naam, mimeType: "text/xml", buffer }); };
  await bij("a.xml", ubl("P-1001", "121.00", "NL91ABNA0417164300")); await page.locator("[data-inkoop]").first().click({ timeout: 20_000 });
  const f = page.locator("#inkoopForm"); await expect(f.locator("[name=leverancier]")).toHaveValue("Papier & Zn. B.V."); await expect(f.locator("[name=incl]")).toHaveValue("121,00"); await expect(f.locator(".inkoop-let")).toHaveCount(0); await foto("nakijken");
  await f.locator("[name=incl]").fill("12"); await f.locator("button.primary").click(); await expect(f.locator(".error")).toContainText("btw is hoger");
  await f.locator("[name=incl]").fill("121"); await f.locator("[name=categorie]").selectOption("kantoor"); await f.locator("button.primary").click();
  await expect(page.locator("#inkoopLijst")).toContainText("Papier & Zn. B.V."); await foto("lijst");
  await bij("b.xml", ubl("P-1002", "242.00", "BE68539007547034")); await page.locator("[data-inkoop]", { hasText: "nakijken" }).click({ timeout: 20_000 });
  await expect(f.locator(".inkoop-let.erg")).toContainText("rekeningnummer"); await expect(f.locator("[name=categorie]")).toHaveValue("kantoor"); await foto("iban"); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('[data-idoe="geen"]').click(); await expect(page.locator("#inkoopLijst")).not.toContainText("nakijken"); await page.locator('[data-idoe="over"]').click(); await expect(page.locator("[data-inkoop]")).toHaveCount(1); await page.locator('[data-idoe="lijst"]').click();
  await page.locator("#inkoopLijst [data-inkoop]").click(); await expect(page.locator("#werkTitel")).toHaveText("Papier & Zn. B.V."); await page.locator('[data-idoe="betaald"]').click(); await expect(page.locator(".factuur-stand")).toContainText("Betaald"); await expect(page.locator("#werkVak .note")).toContainText("2033"); await foto("vast");
  await page.locator("#werkTerug").click(); await appInstellingen(page); await expect(page.locator("#werkDlg [name=mail]")).toBeChecked(); await foto("instel"); await page.locator("#werkDlg [data-close]").first().click();
  await page.locator('[data-idoe="mee"]').click(); await foto("mee"); await page.locator("#werkDlg [data-close]").first().click(); await page.locator('[data-kant="facturen"]').click(); await expect(page).toHaveURL(/#werk\/facturen$/); await foto("verkoop");
  if (process.env.KIJK) { await page.goto("/#werk/overzicht"); await foto("over"); }
  expect(fouten).toEqual([]);
});
