/** Foto's op de kaart en herinneringen: groepen, inzoomen, foto's openen, zoeken op plaats, en een dag verbergen. */
import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";

const schot = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const toen = (jaren: number) => { const d = new Date(); return new Date(d.getFullYear() - jaren, d.getMonth(), d.getDate(), 12); };
const graden = (n: number) => { const a = Math.abs(n), g = Math.floor(a), m = Math.floor((a - g) * 60); return `${g}/1 ${m}/1 ${Math.round(((a - g) * 60 - m) * 6000)}/100`; };
let tel = 0;
async function foto(at: Date, plek?: [number, number]) {
  const t = (++tel * 47) % 360, pad = (n: number) => String(n).padStart(2, "0"), tijd = `${at.getFullYear()}:${pad(at.getMonth() + 1)}:${pad(at.getDate())} ${pad(at.getHours())}:00:00`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="hsl(${t},70%,72%)"/><stop offset="1" stop-color="hsl(${t + 40},60%,45%)"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><circle cx="${200 + tel * 30}" cy="180" r="60" fill="#fff6d8"/><path d="M0 480L220 300L400 460L560 340L800 500V600H0Z" fill="hsl(${t + 80},35%,28%)"/></svg>`;
  const buffer = await sharp(Buffer.from(svg)).withExif({ IFD2: { DateTimeOriginal: tijd }, ...(plek ? { IFD3: { GPSLatitudeRef: plek[0] < 0 ? "S" : "N", GPSLatitude: graden(plek[0]), GPSLongitudeRef: plek[1] < 0 ? "W" : "E", GPSLongitude: graden(plek[1]) } } : {}) }).jpeg().toBuffer();
  return { name: `foto${tel}.jpg`, mimeType: "image/jpeg", buffer };
}
const HAAG: [number, number] = [52.0799, 4.3113], ROME: [number, number] = [41.9022, 12.4539];
const fouten: string[] = [], buiten: string[] = [];
test.beforeEach(async ({ request, page, baseURL }) => {
  fouten.length = buiten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); page.context().on("request", (r) => { if (/^http/.test(r.url()) && !r.url().startsWith(baseURL!)) buiten.push(r.url()); });
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "#fotos"; });
});
test.afterEach(() => { expect(fouten).toEqual([]); expect(buiten, "niets naar een dienst van buiten").toEqual([]); });
const upload = async (page: Page, fotos: Awaited<ReturnType<typeof foto>>[]) => { await page.locator("#uploadInput").setInputFiles(fotos); await expect(page.locator("#photoGrid .ph")).toHaveCount(fotos.length); };

test("de kaart: groepen, inzoomen met de vingers, foto's bekijken en zoeken op plaats", async ({ page }) => {
  const d = new Date(2024, 4, 3, 12), e = new Date(2022, 7, 9, 12);
  await upload(page, await Promise.all([foto(d, HAAG), foto(d, [52.1, 4.28]), foto(d, [52.37, 4.9]), foto(d, [51.56, 3.5]), foto(e, ROME), foto(e, ROME), foto(e, [45.44, 12.33]), foto(e, [48.86, 2.34]), foto(e)]));
  await page.locator("#photoMapButton").click(); const kaart = page.locator("#photoMap"), groepen = kaart.locator(".kaart-groep"); await expect(groepen.first()).toBeVisible(); await expect(kaart.locator(".kaart-melding")).toBeHidden();
  const som = () => groepen.evaluateAll((l) => l.reduce((n, el) => n + Number(el.querySelector("span")?.textContent ?? 1), 0)); await expect.poll(som).toBe(8);
  // Er staat echt land op de kaart, niet alleen zee.
  await expect.poll(() => kaart.locator("canvas").evaluate((c: HTMLCanvasElement) => new Set(Array.from({ length: 400 }, (_, i) => c.getContext("2d")!.getImageData(((i % 20) + 0.5) * c.width / 20, (Math.floor(i / 20) + 0.5) * c.height / 20, 1, 1).data.join())).size)).toBeGreaterThan(1);
  await page.waitForTimeout(600); expect(await past(page)).toBe(true); await schot(page, "kaart");
  const voor = await groepen.count(), cdp = await page.context().newCDPSession(page), knijp = (type: string, r: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: type === "touchEnd" ? [] : [{ x: 195 - r, y: 330, id: 1 }, { x: 195 + r, y: 330, id: 2 }] });
  await knijp("touchStart", 30); for (let r = 40; r <= 150; r += 10) await knijp("touchMove", r); await knijp("touchEnd", 0); await expect.poll(() => groepen.count()).not.toBe(voor);
  await kaart.getByLabel("Jaar").selectOption("2022"); await expect.poll(som).toBe(4);
  const rome = groepen.filter({ has: page.locator("span", { hasText: /^2$/ }) }).first(); await rome.click();
  const blad = kaart.locator(".kaart-gekozen"); await expect(blad.locator("b")).toHaveText("Rome, Italië"); await expect(blad.locator("small")).toHaveText("2 foto's, 9 aug 2022"); await expect(blad.locator("[data-foto]")).toHaveCount(2); await schot(page, "kaart-rome");
  await blad.locator("[data-foto]").first().click(); await expect(page.locator("#photoDlg")).toBeVisible(); await page.locator("#pvClose").click(); await expect(kaart).toBeVisible();
  await kaart.locator("[data-dicht]").click(); await expect(kaart).toBeHidden();
  await page.locator("#photoTextSearch").fill("italie"); await expect(page.locator("#photoGrid .ph")).toHaveCount(3);
  // Vanuit een foto naar zijn plek.
  await page.locator("#photoGrid .ph").first().click(); await page.locator("#pvGegevens").click(); await expect(page.locator(".foto-plek")).toContainText("Italië"); await page.locator("#photoOpKaart").click();
  await expect(blad.locator("b")).toContainText("Italië"); await expect(page.locator("#photoDlg")).toBeHidden(); await page.waitForTimeout(800); await schot(page, "kaart-inzoomen");
  await page.setViewportSize({ width: 1280, height: 860 }); await page.emulateMedia({ colorScheme: "dark" }); await kaart.locator("[data-dicht]").click(); await page.locator("#photoTextSearch").fill(""); await page.locator("#photoMapButton").click(); await expect.poll(som).toBe(8); await page.waitForTimeout(800); await schot(page, "kaart-computer");
});

test("herinneringen: bij Foto's en op Vandaag, bekijken en een dag verbergen", async ({ page }) => {
  await upload(page, await Promise.all([foto(toen(1), HAAG), foto(toen(1), HAAG), foto(toen(4), ROME), foto(toen(7)), foto(new Date(2020, 0, 5, 12))]));
  const rij = page.locator("#herinneringen"), kaartjes = rij.locator("[data-jaar]"); await expect(kaartjes).toHaveCount(3); await expect(kaartjes.first()).toContainText("1 jaar geleden"); await expect(kaartjes.nth(1)).toContainText("Rome");
  expect(await past(page)).toBe(true); await schot(page, "herinneringen");
  await kaartjes.first().click(); await expect(page.locator("#photoDlg")).toBeVisible(); await page.goBack(); await expect(page.locator("#photoDlg")).toBeHidden();
  await page.locator("#photoTextSearch").fill("rome"); await expect(rij).toBeHidden(); await page.locator("#photoTextSearch").fill(""); await expect(rij).toBeVisible();
  await page.evaluate(() => { location.hash = "#vandaag"; }); const regel = page.locator("#dagHerinnering"); await expect(regel).toContainText("1 jaar geleden, Den Haag · 4 foto's");
  expect(await page.locator("#tab-vandaag").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0); await schot(page, "herinnering-vandaag");
  await page.evaluate(() => { location.hash = "#fotos"; }); await rij.locator("[data-kies]").click(); const dlg = page.locator("#herinneringDlg"); await expect(dlg.locator("[data-dag]")).toHaveCount(3); await page.waitForTimeout(300); await schot(page, "herinneringen-kiezen");
  await dlg.locator("[data-dag]").first().click(); await expect(dlg.locator("[data-dag]")).toHaveCount(2); await dlg.locator("[data-dicht]").click(); await expect(kaartjes).toHaveCount(2); await expect(kaartjes.first()).toContainText("4 jaar geleden");
  await rij.locator("[data-kies]").click(); await dlg.locator("[data-terug]").click(); await expect(dlg.locator("[data-dag]")).toHaveCount(3);
});
