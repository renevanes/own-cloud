import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
// Een foto past altijd in het scherm, en je kunt hem met de muis, de knoppen en het toetsenbord vergroten.
const plaat = (b: number, h: number) => sharp({ create: { width: b, height: h, channels: 3, background: "#c83232" } }).jpeg().toBuffer();
/** Hoeveel de foto buiten zijn vak valt, en hoeveel het vak buiten het scherm. */
const buiten = (page: Page, foto: string, vak: string) => page.evaluate(([f, v]) => {
  const a = document.querySelector(f)!.getBoundingClientRect(), b = document.querySelector(v)!.getBoundingClientRect(), over = (r: DOMRect, l: number, t: number, re: number, o: number) => Math.max(l - r.left, t - r.top, r.right - re, r.bottom - o);
  return Math.round(Math.max(over(a, b.left, b.top, b.right, b.bottom), over(b, 0, 0, innerWidth, innerHeight)));
}, [foto, vak]);
const inloggen = async (page: Page, hash: string) => { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); await page.goto(`/#${hash}`); };
/** Houdt bij wat de foto merkt van de muis; geeft een functie die dat als tekst teruggeeft. */
async function sleepverslag(page: Page) {
  await page.evaluate(() => {
    const vak = document.querySelector<HTMLElement>("#pvMedia")!, regels: string[] = [], begin = performance.now(); Object.assign(window, { sleepverslag: regels });
    const noteer = (wat: string, bij = "") => { regels.push(`${Math.round(performance.now() - begin)} ms ${wat} ${bij} (geschoven ${Math.round(vak.scrollLeft)}, ${Math.round(vak.scrollTop)})`); };
    noteer("begin", `${vak.clientWidth} van ${vak.scrollWidth} breed, vergroot ${vak.dataset.vergroot}`);
    for (const soort of ["pointerdown", "pointermove", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture", "dragstart", "wheel", "scroll", "load"]) {
      window.addEventListener(soort, (e) => noteer(soort, `${(e.target as Element).id || (e.target as Element).nodeName} ${e instanceof MouseEvent ? `${Math.round(e.clientX)}, ${Math.round(e.clientY)}` : ""}`), { capture: true, passive: true });
    }
  });
  return () => page.evaluate(() => (window as unknown as { sleepverslag: string[] }).sleepverslag.join("\n"));
}
test.beforeEach(async ({ request, page }) => { await request.post("/__test/reset"); await page.setViewportSize({ width: 1440, height: 800 }); });

for (const letters of ["normaal", "groter"]) test(`staande en liggende foto's passen in het scherm (letters ${letters})`, async ({ page }) => {
  await inloggen(page, "instellingen/weergave"); if (letters !== "normaal") { await page.locator("[name=tekst]").first().evaluate((e: HTMLSelectElement, l) => { e.value = l; e.dispatchEvent(new Event("change", { bubbles: true })); }, letters); await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).zoom)).toBe("1.25"); }
  await page.goto("/#fotos"); await page.locator("#uploadInput").setInputFiles([{ name: "staand.jpg", mimeType: "image/jpeg", buffer: await plaat(1500, 2400) }, { name: "liggend.jpg", mimeType: "image/jpeg", buffer: await plaat(2400, 1500) }]);
  await expect(page.locator("#photoGrid .ph img")).toHaveCount(2);
  for (const i of [0, 1]) {
    await page.locator("#photoGrid .ph").nth(i).click(); const img = page.locator("#pvMedia img:not(.vast)"); await expect(img).toBeVisible();
    expect(await buiten(page, "#pvMedia img", "#pvMedia")).toBeLessThanOrEqual(1); expect((await img.boundingBox())!.height).toBeGreaterThan(600);
    await page.locator("#pvBewerk").click(); await expect(page.locator(".bw-foto")).toBeVisible(); expect(await buiten(page, ".bw-foto", ".bw-vlak")).toBeLessThanOrEqual(1); await page.locator("#bewerkDlg [data-dicht]").click(); await page.locator("#pvClose").click();
  }
});

test("vergroten met de knoppen, het wiel, dubbelklikken en het toetsenbord, en slepen met de muis", async ({ page }) => {
  await inloggen(page, "fotos"); await page.locator("#uploadInput").setInputFiles({ name: "groot.jpg", mimeType: "image/jpeg", buffer: await plaat(4000, 3000) });
  await page.locator("#photoGrid .ph").first().click(); const dlg = page.locator("#photoDlg"), img = page.locator("#pvMedia img:not(.vast)"); await expect(img).toBeVisible();
  const breed = async () => (await img.boundingBox())!.width, was = await breed(), stand = dlg.locator("[data-keer=passend]"); await expect(stand).toHaveText("100%");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/kijker.png` });
  await dlg.getByRole("button", { name: "Groter" }).click(); expect(await breed() / was).toBeCloseTo(1.5, 1); await expect(stand).toHaveText("150%");
  await stand.click(); expect(await breed()).toBeCloseTo(was, 0);
  // Het punt onder de muis blijft staan.
  const b = (await img.boundingBox())!, x = b.x + b.width * 0.6, y = b.y + b.height * 0.6; await page.mouse.move(x, y); for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
  await expect.poll(breed).toBeGreaterThan(was * 4); const na = (await img.boundingBox())!; expect((x - na.x) / na.width).toBeCloseTo(0.6, 1); expect((y - na.y) / na.height).toBeCloseTo(0.6, 1);
  // Ver ingezoomd komt de foto op volle grootte.
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(4000); expect(await breed()).toBeCloseTo(na.width, 0);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/vergroot.png` });
  // Op GitHub bleef de foto hier op 27-12-2026 twee keer staan, zonder dat het na te bootsen was. Daarom staat bij een fout wat er binnenkwam.
  const verslag = await sleepverslag(page); await page.mouse.down(); await page.mouse.move(x - 100, y - 50, { steps: 4 }); await page.mouse.up();
  const ver = (await img.boundingBox())!, wat = await verslag(); expect(ver.x - na.x, wat).toBeCloseTo(-100, 0); expect(ver.y - na.y, wat).toBeCloseTo(-50, 0);
  await page.keyboard.press("0"); expect(await breed()).toBeCloseTo(was, 0); await page.keyboard.press("+"); expect(await breed()).toBeGreaterThan(was * 1.4); await page.keyboard.press("-"); expect(await breed()).toBeCloseTo(was, 0);
  await page.mouse.dblclick(x, y); expect(await breed()).toBeCloseTo(was * 2.5, -1); await page.mouse.dblclick(x, y); expect(await breed()).toBeCloseTo(was, 0);
  // Bewerken: ook met het wiel.
  await page.locator("#pvBewerk").click(); const foto = page.locator(".bw-foto"); await expect(foto).toBeVisible(); const eerst = (await foto.boundingBox())!; await page.mouse.move(700, 300); await page.mouse.wheel(0, -240); await expect.poll(async () => (await foto.boundingBox())!.width).toBeGreaterThan(eerst.width * 1.5);
});

test("een foto in Bestanden past ook, en heeft dezelfde knoppen; bij een tekst staan ze er niet", async ({ page }) => {
  await inloggen(page, "bestanden"); const kies = page.locator("#fileInput, #filesInput").first(), kijk = page.locator("#fileViewer");
  await kies.setInputFiles([{ name: "staand.jpg", mimeType: "image/jpeg", buffer: await plaat(1500, 2400) }, { name: "tekst.txt", mimeType: "text/plain", buffer: Buffer.from("Hallo") }]);
  await page.locator("#fileList li", { hasText: "staand" }).locator(".file-row").click(); await expect(kijk.locator("img")).toBeVisible(); await expect.poll(() => buiten(page, "#fileViewer img", "#fileViewer .viewer-media")).toBeLessThanOrEqual(1);
  const was = (await kijk.locator("img").boundingBox())!.width; await kijk.getByRole("button", { name: "Groter" }).click(); expect((await kijk.locator("img").boundingBox())!.width).toBeGreaterThan(was * 1.4);
  await page.goBack(); await page.locator("#fileList li", { hasText: "tekst" }).locator(".file-row").click(); await expect(kijk).toContainText("Hallo"); await expect(kijk.locator(".vergroot")).toBeHidden();
});
