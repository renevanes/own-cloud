import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { pdfLib } from "../helpers/formulierpdf.js";
import { pdfTekst } from "../helpers/pdftekst.js";
import { kluisMaken, nepApp } from "../helpers/kluisscherm.js";
let auth: Record<string, string>;
test.beforeEach(async ({ request, context, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers: auth, data: { soort: "alleen" } }); await nepApp(context, auth); await page.setViewportSize({ width: 390, height: 780 });
});
const knop = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const past = async (page: Page, wat: string) => expect(await page.evaluate(() => [document.documentElement.scrollHeight / innerHeight, document.documentElement.scrollWidth / innerWidth].map((x) => Math.round(x * 100) / 100)), wat).toEqual([1, 1]);
test("een paspoort afschermen: voorstellen, zelf een vlak, watermerk, en de pdf bevat alleen het nieuwe plaatje", async ({ page }) => {
  await kluisMaken(page, auth, "#id-kopie"); await past(page, "begin"); const w = page.waitForEvent("filechooser"); await page.locator("#kiesfoto").click(); await (await w).setFiles("test/helpers/strook/td3-paspoort.jpg");
  await expect(page.locator(".zwart[aria-label^=Strook]")).toBeVisible({ timeout: 25_000 }); await expect(page.locator('.zwart[aria-label="Pasfoto"]')).toBeVisible(); await expect(page.locator("main")).toContainText("is geschat"); await past(page, "blad");
  const n = await page.locator(".zwart").count(), v = (await page.locator(".papier").boundingBox())!; await page.mouse.move(v.x + v.width * 0.7, v.y + v.height * 0.1); await page.mouse.down(); await page.mouse.move(v.x + v.width * 0.9, v.y + v.height * 0.2, { steps: 4 }); await page.mouse.up(); await expect(page.locator(".zwart")).toHaveCount(n + 1);
  await page.locator('.zwart[aria-label="Pasfoto"]').click(); await knop(page, "Vlak weg").click(); await expect(page.locator('.zwart[aria-label="Pasfoto"]')).toHaveCount(0); await knop(page, "Dit klopt").click();
  await knop(page, "Kopie bekijken").click(); await expect(page.locator("form .fout")).toContainText("voor wie"); await page.locator("[name=voor]").fill("Hotel Zeezicht"); await knop(page, "Hotel of vakantiehuis").click(); await past(page, "voor"); await knop(page, "Kopie bekijken").click(); await expect(page.locator(".kopie canvas")).toHaveCount(1); await past(page, "klaar");
  await knop(page, "Bewaren").click(); const d = page.locator("dialog:not(.kiezer)"), bewaar = d.getByRole("button", { name: "Bewaren", exact: true }); await d.getByRole("radio", { name: /apparaat|telefoon/ }).check(); await bewaar.click(); await expect(d.locator(".fout")).toContainText("Bewaard"); const pdf = Uint8Array.from(await page.evaluate(() => (window as any).__bewaard["ID-kopie Hotel Zeezicht.pdf"]));
  expect((await pdfTekst(pdf)).join("").trim()).toBe(""); // geen leesbare tekst meer
  // In het plaatje zelf is de strook echt zwart (op het watermerk na)
  const { PDFDocument, PDFRawStream } = await pdfLib(), doc = await PDFDocument.load(pdf), beeld = doc.context.enumerateIndirectObjects().map(([, o]: any) => o).find((o: any) => o instanceof PDFRawStream && o.dict.toString().includes("DCTDecode")), { data, info } = await sharp(Buffer.from(beeld.contents)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let max = 0; for (let y = Math.round(info.height * 0.93); y < info.height - 2; y++) for (let x = 5; x < info.width - 5; x++) max = Math.max(max, data[(y * info.width + x) * 3 + 1]!); expect(max).toBeLessThan(60);
  await d.getByRole("radio", { name: /^Kluis/ }).check(); await bewaar.click(); await page.locator("#ks").click(); await expect(page.locator(".lijst")).toContainText("ID-kopie Hotel Zeezicht.pdf");
});
test("op zijn kop gefotografeerd wordt rechtgezet; draaien neemt de vlakken mee", async ({ page }) => {
  await kluisMaken(page, auth, "#id-kopie"); const w = page.waitForEvent("filechooser"); await page.locator("#kiesfoto").click(); await (await w).setFiles("test/helpers/strook/td1-gedraaid.jpg"); const s = page.locator(".zwart[aria-label^=Strook]"); await expect(s).toBeVisible({ timeout: 25_000 });
  // In één keer meten: het vlak wordt bij draaien opnieuw getekend.
  const plek = () => page.evaluate(() => { const [a, b] = [".zwart[aria-label^=Strook]", ".papier"].map((q) => document.querySelector(q)!.getBoundingClientRect()) as [DOMRect, DOMRect]; return [(a.x - b.x) / b.width, (a.y - b.y) / b.height, a.width / b.width]; }); const [x, y, b] = await plek(); expect(x).toBeLessThan(0.02); expect(y!).toBeGreaterThan(0.4); expect(b!).toBeGreaterThan(0.95);
  await knop(page, "Kwartslag draaien").click(); await expect.poll(async () => (await plek())[2]!).toBeLessThan(0.6); const [x2, y2] = await plek(); expect(x2).toBeLessThan(0.02); expect(y2).toBeLessThan(0.02);
});
