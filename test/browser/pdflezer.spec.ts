/** Een pdf lezen met onze eigen lezer (web/shared/pdflezer.js), zoals in de app. */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const fouten: string[] = []; let kop: { authorization: string };
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/lezer-${naam}.png` }); };
async function boek(aantal: number) {
  const { PDFDocument, StandardFonts, PDFString } = await import(pathToFileURL(path.resolve("web/pdf/pdf-lib.min.mjs")).href), doc = await PDFDocument.create(), letter = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= aantal; i++) { const p = doc.addPage(i === 3 ? [842, 595] : [595, 842]); p.drawText(`Hoofdstuk ${i}`, { x: 60, y: 500, size: 28, font: letter }); p.drawText(i % 5 ? "Hier staat gewone tekst." : "De rekening bedraagt één euro.", { x: 60, y: 440, size: 16, font: letter }); }
  const p = doc.getPage(0), link = (extra: object) => doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [60, 300, 260, 330], Border: [0, 0, 0], ...extra }));
  p.node.set((await import(pathToFileURL(path.resolve("web/pdf/pdf-lib.min.mjs")).href)).PDFName.of("Annots"), doc.context.obj([link({ A: { S: "URI", URI: PDFString.of("https://voorbeeld.nl/") } }), link({ Rect: [60, 200, 260, 230], Dest: [doc.getPage(6).ref, "Fit"] })]));
  return Buffer.from(await doc.save());
}
async function open(page: Page, naam: string, buffer: Buffer) {
  await page.request.post("/api/bestanden/upload", { headers: kop, multipart: { file: { name: naam, mimeType: "application/pdf", buffer } } });
  await page.goto("/#bestanden"); await page.locator("#fileList li", { hasText: naam }).locator("button, a").first().click();
}
test.beforeEach(async ({ page, request }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.addInitScript(() => { Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => false }); }); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => expect(fouten).toEqual([]));

test("doorscrollen, zoeken, kopiëren, donker lezen, vergroten, links en afdrukken", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]); await open(page, "Boek.pdf", await boek(20)); const lezer = page.locator("#fileViewer"), stand = lezer.locator(".pdf-stand"), knop = (naam: string) => lezer.getByRole("button", { name: naam, exact: true });
  await expect(stand).toHaveText("1 van 20"); await expect(lezer.locator('[data-n="1"] .pdf-tekst')).toContainText("Hoofdstuk 1"); await foto(page, "begin");
  // Alleen wat je bijna ziet is getekend.
  expect(await lezer.locator(".pdf-blad canvas").count()).toBeLessThan(6); await lezer.locator(".pdf-om").evaluate((e) => { e.scrollTop = e.scrollHeight; }); await expect(stand).toHaveText("20 van 20"); await expect(lezer.locator('[data-n="1"] canvas')).toHaveCount(0);
  await knop("Zoeken").click(); await lezer.locator("input[type=search]").fill("REKENING bedraagt een"); await expect(lezer.locator("[data-rij=zoek] [role=status]")).toHaveText("4 van 4"); await lezer.getByRole("button", { name: "Volgende" }).click(); await expect(lezer.locator("[data-rij=zoek] [role=status]")).toHaveText("1 van 4"); await expect(stand).toHaveText("5 van 20");
  await expect.poll(() => page.evaluate(() => [...((CSS as any).highlights.get("lees-nu") ?? [])].map(String))).toEqual(["rekening bedraagt één"]); await foto(page, "zoeken"); await knop("Zoeken").click();
  await knop("Tekst van deze bladzijde kopiëren").click(); await expect(lezer.locator(".lees-bericht")).toContainText("bladzijde 5"); expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("De rekening bedraagt één euro.");
  await knop("Donker lezen").click(); await expect(lezer.locator(".pdf-kolom")).toHaveClass(/donker/); await foto(page, "donker"); await knop("Donker lezen").click();
  await stand.click(); await lezer.getByLabel("Naar bladzijde").fill("1"); await page.keyboard.press("Enter"); await expect(stand).toHaveText("1 van 20"); const breed = () => lezer.locator('[data-n="1"] canvas').evaluate((c: HTMLCanvasElement) => c.width), was = await breed(); await knop("Groter").click(); await knop("Groter").click(); await expect.poll(breed).toBeGreaterThan(was * 2); await expect(lezer.locator('[data-n="1"] .pdf-tekst span').first()).toBeVisible(); await foto(page, "groter");
  const past = await lezer.locator('[data-n="1"]').evaluate((e) => { const a = e.querySelector(".pdf-tekst span")!.getBoundingClientRect(), b = e.getBoundingClientRect(); return [(a.left - b.left) / b.width, a.width / b.width]; }); expect(past[0]).toBeCloseTo(60 / 595, 2); expect(past[1]).toBeCloseTo(.24, 1);
  await knop("Kleiner").click(); await knop("Kleiner").click(); await expect(lezer.locator('a[href="https://voorbeeld.nl/"]')).toHaveAttribute("rel", /noreferrer/); await lezer.getByLabel("Naar een andere bladzijde").click(); await expect(stand).toHaveText("7 van 20");
  await page.evaluate(() => { (window as any).EigenPhone = { printHtml: (t: string, h: string) => { (window as any).gedrukt = [t, h.split("<img").length - 1]; } }; }); await knop("Afdrukken").click(); await expect.poll(() => page.evaluate(() => (window as any).gedrukt)).toEqual(["Boek.pdf", 20]);
  await lezer.locator("[data-shut]").click(); await expect(lezer).toBeHidden(); await expect(page.locator(".pdf-balk")).toHaveCount(0);
});

test("een pdf met een wachtwoord vraagt erom", async ({ page }) => {
  await open(page, "Loonstrook.pdf", readFileSync("test/fixtures/wachtwoord.pdf")); const lezer = page.locator("#fileViewer"), veld = lezer.getByLabel("Wachtwoord van deze pdf");
  await veld.fill("fout"); await page.keyboard.press("Enter"); await expect(lezer.locator(".pdf-slot .error")).toHaveText("Dit wachtwoord klopt niet."); await foto(page, "wachtwoord"); await veld.fill("geheim"); await page.keyboard.press("Enter"); await expect(lezer.locator(".pdf-tekst").first()).toContainText("Bladzijde een");
});
