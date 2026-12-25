/** Een gemaild toestemmingsformulier: jouw helft invullen, ondertekenen, een ID-kopie erbij, en pas na bevestigen klaarzetten bij Concepten. */
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { kluisMaken, nepApp } from "../helpers/kluisscherm.js";
import { pdfLib } from "../helpers/formulierpdf.js";
import { pdfTekst } from "../helpers/pdftekst.js";
let auth: Record<string, string>;
const knop = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const past = async (page: Page, wat: string) => expect(await page.evaluate(() => [document.documentElement.scrollHeight / innerHeight, document.documentElement.scrollWidth / innerWidth].map((x) => Math.round(x * 100) / 100)), wat).toEqual([1, 1]);
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/reis-${naam}.png` }); };
/** Het officiële formulier zoals een ander het stuurt: kind en eerste persoon al ingevuld. */
async function verzoekPdf(anders = false) {
  const { PDFDocument, StandardFonts } = await pdfLib(), doc = await PDFDocument.load(fs.readFileSync("web/kluis/formulieren/reistoestemming.pdf")), f = await doc.embedFont(StandardFonts.Helvetica), p = doc.getPage(0);
  if (anders) { const d = await PDFDocument.create(); for (let i = 0; i < 2; i++) d.addPage([595.276, 841.89]).drawText("Heel iets anders", { x: 50, y: 700, size: 12, font: await d.embedFont(StandardFonts.Helvetica) }); return Buffer.from(await d.save()); }
  for (const [t, x, y] of [["Jansen", 208, 187], ["Bakker", 208, 546], ["Zeist", 208, 696]] as const) p.drawText(t, { x, y: 841.89 - y, size: 9, font: f });
  return Buffer.from(await doc.save());
}
test.beforeEach(async ({ request, context, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers: auth, data: { soort: "gezin" } }); for (const id of ["reisverzoek"]) expect((await request.put(`/api/uitbreidingen/${id}`, { headers: auth, data: { aan: true } })).ok()).toBe(true);
  await nepApp(context, auth); await page.setViewportSize({ width: 390, height: 780 });
});
async function klaarzetten(page: Page, pdf: Buffer) {
  const gestuurd: any[] = [], item = { mail: 7, pdf: 9, van: "Kim Bakker", adres: "kim@voorbeeld.test", onderwerp: "Vakantie", op: Date.now(), naam: "toestemming.pdf", grootte: pdf.length, concept: false };
  await page.context().route("**/api/kluis/reisverzoek", (r) => r.fulfill({ json: { items: [item] } })); await page.context().route("**/api/kluis/reisverzoek/pdf/9", (r) => r.fulfill({ body: pdf, contentType: "application/octet-stream" }));
  await page.context().route("**/api/kluis/reisverzoek/7/antwoord", (r) => { gestuurd.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  await kluisMaken(page, auth); await page.evaluate(() => { location.hash = "stamgegevens/nieuw/persoon"; }); await page.locator("[name=roepnaam]").waitFor();
  for (const [n, w] of Object.entries({ roepnaam: "Sanne", voornamen: "Sanne Maria", naam: "de Vries", geboortedatum: "1985-03-15", bsn: "111222333", adres: "Dorpsstraat 1", postcode: "1234 AB", plaats: "Ons Dorp" })) await page.locator(`[name=${n}]`).evaluate((e: HTMLInputElement, x) => { e.value = x; }, w);
  await knop(page, "Opslaan").click(); await expect(page.locator("h1")).toContainText("Sanne");
  await page.evaluate(() => { location.hash = "reisverzoek"; }); await expect(page.locator("[data-i]")).toContainText("Kim Bakker"); await past(page, "lijst"); await foto(page, "lijst"); await page.locator("[data-i]").click(); await page.locator("[name=rol]").waitFor();
  return gestuurd;
}
const tekenen = async (page: Page) => { const c = (await page.locator(".tekenvak").boundingBox())!; await page.mouse.move(c.x + 30, c.y + 40); await page.mouse.down(); await page.mouse.move(c.x + 120, c.y + 80, { steps: 5 }); await page.mouse.move(c.x + 180, c.y + 30, { steps: 5 }); await page.mouse.up(); await page.locator("dialog #goed").click(); };

test("jouw helft invullen, nakijken, een ID-kopie erbij en klaarzetten", async ({ page }) => {
  const gestuurd = await klaarzetten(page, await verzoekPdf());
  await expect(page.locator(".let-op")).toHaveCount(0); await expect(page.locator("[name=rol]")).toHaveValue("gever2"); await expect(page.locator("[name=plaats]")).toHaveValue("Ons Dorp"); await past(page, "invullen"); await foto(page, "invullen");
  // Een ID-kopie maken en vanzelf terugkomen, met de kopie gekozen
  await knop(page, "Veilige kopie maken").click(); const w = page.waitForEvent("filechooser"); await page.locator("#kiesfoto").click();
  await (await w).setFiles({ name: "id.png", mimeType: "image/png", buffer: Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 640; c.height = 400; const x = c.getContext("2d")!; x.fillStyle = "#cde"; x.fillRect(0, 0, 640, 400); return c.toDataURL().split(",")[1]!; }), "base64") });
  await knop(page, "Dit klopt").click({ timeout: 40_000 }); await expect(page.locator("[name=voor]")).toHaveValue("Kim Bakker"); await expect(page.locator("[name=doel]")).toHaveValue("Toestemming reis"); await page.locator("form button.primary").click(); await knop(page, "In je kluis").click();
  await expect(page.locator("[name=kopie] option:checked")).toHaveText("ID-kopie Kim Bakker.pdf");
  await knop(page, "Vul in").click(); await tekenen(page); await expect(page.locator("#bladen canvas")).toHaveCount(2); await past(page, "nakijken"); await foto(page, "nakijken");
  await knop(page, "Klopt, verder").click(); await expect(page.locator("dialog[open]")).toContainText("kim@voorbeeld.test"); await expect(page.locator("dialog[open]")).toContainText("ID-kopie Kim Bakker.pdf"); await foto(page, "bevestigen"); expect(gestuurd).toHaveLength(0);
  await knop(page, "Klaarzetten").click(); await expect(page.locator(".kaart")).toContainText("Kim Bakker"); expect(gestuurd).toHaveLength(1);
  expect(gestuurd[0].bijlagen.map((b: any) => b.naam)).toEqual(["toestemming ingevuld.pdf", "ID-kopie Kim Bakker.pdf"]); expect(gestuurd[0].tekst).toContain("identiteitsbewijs");
  const pdf = Buffer.from(gestuurd[0].bijlagen[0].base64, "base64"), t = await pdfTekst(pdf); if (process.env.SCHERM) fs.writeFileSync(`${process.env.SCHERM}/reis.pdf`, pdf);
  for (const x of ["de Vries", "Bakker", "15-03-1985", "Dorpsstraat 1"]) expect(t[0]).toContain(x); expect(t[1]).toContain("Ons Dorp"); expect(t.join(" ")).not.toContain("111222333");
});

test("een andere uitgave of scan krijgt een waarschuwing", async ({ page }) => {
  await klaarzetten(page, await verzoekPdf(true)); await expect(page.locator(".let-op")).toContainText("andere uitgave"); await expect(page.locator("[name=rol]")).toHaveValue("gever1");
});
