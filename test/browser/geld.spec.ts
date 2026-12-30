import { test, expect } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";

const dag = (n: number) => new Date(Date.now() + n * 864e5).toLocaleDateString("sv-SE"), kort = (d: string) => d.slice(2).replace(/-/g, "");

test("geld volgen op de telefoon: herinneren, betalen, bankafschrift en btw", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const doe = async (method: "put" | "post" | "patch", url: string, data: unknown) => { const r = await request[method](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await doe("put", "/api/gebruik", { soort: "zelfstandige" });
  await doe("put", "/api/facturen/bedrijf", { naam: "Proefbedrijf", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  const klant = (await doe("post", "/api/klanten", { naam: "Bakkerij Jansen", adressen: ["info@jansen.test"] })).id; await doe("put", `/api/klanten/${klant}/factuur`, { straat: "Plein 2", postcode: "1234 AB", plaats: "Utrecht" });
  const f = (await doe("post", "/api/facturen", { klant })).id; await doe("patch", `/api/facturen/${f}`, { datum: dag(-20), dagen: 14, regels: [{ tekst: "Ontwerp", aantal: 10000, eenheid: "stuk", prijs: 50000, btw: "hoog" }] }); const nummer = (await doe("post", `/api/facturen/${f}/definitief`, { vandaag: dag(0) })).nummer;

  await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/g-${n}.png` }); } }, past = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/#werk/facturen"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();

  // Een factuur van een leverancier: goedkeuren, en dan staat hij bij Te betalen.
  await page.locator('[data-kant="inkoop"]').click(); await page.locator("#werkNieuw").click();
  await page.locator("#werkDlg input[type=file]").setInputFiles({ name: "e.xml", mimeType: "text/xml", buffer: Buffer.from(`<?xml version="1.0"?><Invoice xmlns:cac="a" xmlns:cbc="b"><cbc:ID>E-2001</cbc:ID><cbc:IssueDate>${dag(-3)}</cbc:IssueDate><cbc:DueDate>${dag(10)}</cbc:DueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Papier B.V.</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty><cac:PaymentMeans><cac:PayeeFinancialAccount><cbc:ID>BE68539007547034</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans><cac:TaxTotal><cbc:TaxAmount>21.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxInclusiveAmount>121.00</cbc:TaxInclusiveAmount></cac:LegalMonetaryTotal></Invoice>`) });
  await page.locator("[data-inkoop]").first().click({ timeout: 20_000 }); await expect(page.locator("#inkoopForm [name=betalen]")).toHaveValue("zelf"); await foto("nakijken"); await page.locator("#inkoopForm button.primary").click();
  await page.locator('[data-kant="geld"]').click(); await expect(page.locator("#geldLijst")).toContainText("waarvan één te laat"); await foto("overzicht"); await past();
  await page.locator('[data-gdoe="controle"]').click(); await expect(page.locator("#werkDlg")).toContainText("Vaste kosten");
  await page.locator("#werkDlg [data-close]").click();
  await page.locator('[data-gdoe="betalen"]').click(); await page.locator("[data-betaal]").click(); await expect(page.locator("#werkDlg")).toContainText("BE68 5390 0754 7034"); await foto("betalen"); await page.locator("#werkDlg [data-close]").first().click();

  // Herinneren opent een mail met de tekst en de factuur eraan.
  await vensterDicht(page); await page.goto(`/#werk/factuur/${f}`); await page.locator('[data-fdoe="herinner"]').click(); await expect(page.locator("#werkDlg")).toContainText("ontgaan"); await foto("herinner"); await page.locator("#werkDlg [data-zelf]").click(); await expect(page.locator("#werkVak")).toContainText("Eén herinnering gestuurd");

  // Het bankafschrift: allebei gevonden, één tik en alles staat op betaald.
  await page.goto("/#werk/bank"); await foto("bankleeg");
  const mt = [":25:NL20INGB0001234567", `:61:${kort(dag(-1))}C605,00NTRF`, `:86:/NAME/Bakkerij Jansen/REMI/factuur ${nummer}`, `:61:${kort(dag(-1))}D121,00NTRF`, ":86:/NAME/Papier BV/REMI/E-2001", `:61:${kort(dag(-1))}D9,99NTRF`, ":86:/NAME/Supermarkt/REMI/pin", "-"].join("\n");
  await page.locator("#bankBestand").setInputFiles([]); await page.locator('[data-gdoe="lees"]').first().click(); await page.locator("#bankBestand").setInputFiles({ name: "a.940", mimeType: "text/plain", buffer: Buffer.from(mt) });
  await expect(page.locator('[data-gdoe="goed"]')).toContainText("2 betalingen"); await foto("bank"); await past(); await page.locator('[data-gdoe="goed"]').click(); await expect(page.locator("#bankLijst li")).toHaveCount(1);
  await page.locator("[data-bank]").click(); await foto("bankregel"); await page.locator("#werkDlg [data-geen]").click(); await expect(page.locator("#werkVak")).toContainText("Alles is verwerkt");
  await page.locator("#werkTerug").click(); await expect(page.locator("#geldLijst")).toContainText("Alles is betaald"); await expect(page.locator("#geldLijst")).toContainText("Niets te betalen");

  // Naar je boekhouder: het adres één keer invullen, daarna staat de mail met de facturen eraan klaar.
  await page.locator('[data-gdoe="aanleveren"]').click(); await foto("aanleveren"); await page.locator("#werkDlg [data-vanzelf]").click(); await page.locator("#werkDlg [name=mail]").fill("kantoor@boek.test"); await foto("vanzelf"); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator('#werkDlg [data-a="mail"]')).toContainText("kantoor@boek.test"); await past(); await page.locator('#werkDlg [data-a="mail"]').click(); await expect(page.locator("#composeDlg")).toBeVisible(); await expect(page.locator("#composeDlg [name=subject]")).toHaveValue(/^Facturen van kwartaal/); await foto("boekmail");
  await page.goto("/#mail"); await page.goto("/#werk/geld");

  await page.locator('[data-gdoe="btw"]').click(); await expect(page.locator(".geld-btw")).toContainText("Omzet met 21% btw"); await foto("btw"); await past(); await page.locator('[data-gkw="-1"]').click(); await foto("btwvorig");
  await page.setViewportSize({ width: 1280, height: 800 }); await foto("breed"); expect(fouten).toEqual([]);
});
