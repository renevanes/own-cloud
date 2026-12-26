import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";

const errors: string[] = [];
const tweekleur = (i: number) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="600" height="800" fill="#d02020"/><rect x="600" width="600" height="800" fill="#2040d0"/><rect x="${i}" width="1" height="1"/></svg>`)).jpeg().toBuffer();
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
/** Is de foto in beeld geladen, en welke kleur staat op deze plek (in delen van de foto)? */
const kleur = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const img = document.querySelector<HTMLImageElement>("#pvMedia img:not(.vast)"); if (!img?.naturalWidth) return "laadt";
  const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext("2d")!; g.drawImage(img, 0, 0);
  const d = g.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data; return d[0] > d[2] ? "rood" : "blauw";
}, [x, y]);

test.beforeEach(async ({ request, page }) => {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(async () => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); });
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "fotos"; });
});
test.afterEach(() => { expect(errors).toEqual([]); });

test("een foto openen, bewerken en weer terugzetten", async ({ page }) => {
  await page.locator("#uploadInput").setInputFiles([{ name: "een.jpg", mimeType: "image/jpeg", buffer: await tweekleur(1) }, { name: "iphone.heic", mimeType: "image/heic", buffer: (await import("node:fs")).readFileSync("test/fixtures/foto.heic") }]);
  await expect(page.locator("#photoGrid .ph img")).toHaveCount(2);
  for (const i of [0, 1]) { await page.locator("#photoGrid .ph").nth(i).click(); await expect.poll(() => kleur(page, 0.1, 0.5)).toBe("rood"); await page.locator("#pvClose").click(); }
  await page.locator("#photoGrid .ph").first().click(); await page.locator("#pvBewerk").click();
  const dlg = page.locator("#bewerkDlg"); await expect(dlg.locator(".bw-foto")).toBeVisible(); expect(await fits(page)).toBe(true);
  // De rechterhelft kiezen door de linkerhoek te slepen, en dan een kwartslag draaien.
  const foto = (await dlg.locator(".bw-foto").boundingBox())!;
  await page.mouse.move(foto.x, foto.y); await page.mouse.down(); await page.mouse.move(foto.x + foto.width * 0.6, foto.y, { steps: 4 }); await page.mouse.up();
  await dlg.locator("[data-draai]").click(); await dlg.getByRole("tab", { name: "Licht en kleur" }).click(); await dlg.locator("[name=licht]").fill("20");
  await page.screenshot({ path: "test-results/bewerken.png" });
  await dlg.locator("[data-bewaar]").click(); await expect(dlg).toBeHidden();
  await expect.poll(() => kleur(page, 0.5, 0.05)).toBe("blauw");
  await page.screenshot({ path: "test-results/kijker.png" });
  await expect(page.locator('#photoGrid .ph img[src*="?v="]')).toHaveCount(1);
  await page.locator("#pvBewerk").click(); await expect(dlg.locator(".bw-foto")).toBeVisible(); await dlg.locator("[data-terug]").click(); await dlg.locator("[data-bewaar]").click(); await expect(dlg).toBeHidden();
  await expect.poll(() => kleur(page, 0.1, 0.5)).toBe("rood"); await expect(page.locator('#photoGrid .ph img[src*="?v="]')).toHaveCount(0);
});

test("een foto rechttrekken en een stuk zwart maken", async ({ page }) => {
  await page.locator("#uploadInput").setInputFiles({ name: "papier.jpg", mimeType: "image/jpeg", buffer: await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#802018"/><polygon points="240,80 960,160 1080,720 120,640" fill="#d8e4ff"/><rect x="400" y="300" width="300" height="40" fill="#111"/></svg>')).jpeg().toBuffer() });
  await page.locator("#photoGrid .ph").first().click(); await page.locator("#pvBewerk").click();
  const dlg = page.locator("#bewerkDlg"), knop = (naam: string) => dlg.getByRole("button", { name: naam, exact: true });
  const punt = (x: number, y: number) => dlg.locator("canvas").evaluate((c: HTMLCanvasElement, [x, y]) => [...c.getContext("2d")!.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data.slice(0, 3)], [x, y]);
  await expect(dlg.locator(".bw-foto")).toBeVisible(); expect(await fits(page)).toBe(true); await page.screenshot({ path: "test-results/bewerken-nu.png" });
  // De hoeken van het papier vindt hij zelf; één hoek schuiven we met het toetsenbord heen en weer.
  await knop("Rechttrekken").click(); const eerste = dlg.locator('[data-punt="0"]'); await expect(eerste).toBeVisible(); expect(parseFloat(await eerste.evaluate((e: HTMLElement) => e.style.left))).toBeCloseTo(20, -1);
  await eerste.focus(); await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowRight"); await page.screenshot({ path: "test-results/rechttrekken.png" }); await knop("Klaar").click();
  for (const [x, y] of [[0.03, 0.03], [0.97, 0.97]]) expect((await punt(x, y))[2]).toBeGreaterThan(200);
  await dlg.getByRole("tab", { name: "Zwart maken" }).click(); const v = (await dlg.locator(".bw-foto").boundingBox())!;
  const trek = async (a: number, b: number) => { await page.mouse.move(v.x + v.width * a, v.y + v.height * a); await page.mouse.down(); await page.mouse.move(v.x + v.width * b, v.y + v.height * b, { steps: 4 }); await page.mouse.up(); };
  await trek(0.6, 0.9); expect(await punt(0.75, 0.75)).toEqual([0, 0, 0]); await trek(0.05, 0.1); await knop("Laatste weghalen").click(); expect((await punt(0.07, 0.07))[2]).toBeGreaterThan(200); expect(await fits(page)).toBe(true); await page.screenshot({ path: "test-results/zwart.png" });
  await dlg.locator("[data-bewaar]").click(); await expect(dlg).toBeHidden();
  await expect.poll(() => page.evaluate(() => { const img = document.querySelector<HTMLImageElement>("#pvMedia img:not(.vast)"); if (!img?.naturalWidth) return null; const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext("2d")!; g.drawImage(img, 0, 0); return [[0.03, 0.03], [0.75, 0.75]].map(([x, y]) => g.getImageData(x * c.width, y * c.height, 1, 1).data[2] > 128); })).toEqual([true, false]);
});

test("een scheve foto rechtzetten met de schuif, en vanzelf verbeteren", async ({ page }) => {
  // Een horizon die 8 graden afloopt, op een donkere foto.
  await page.locator("#uploadInput").setInputFiles({ name: "zee.jpg", mimeType: "image/jpeg", buffer: await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#5a6470"/><g transform="rotate(8 600 400)"><rect x="-300" y="400" width="1800" height="900" fill="#101820"/></g></svg>')).jpeg().toBuffer() });
  await page.locator("#photoGrid .ph").first().click(); await page.locator("#pvBewerk").click(); const dlg = page.locator("#bewerkDlg"); await expect(dlg.locator(".bw-foto")).toBeVisible(); expect(await fits(page)).toBe(true);
  const hoogte = (x: number) => dlg.locator("canvas").evaluate((c: HTMLCanvasElement, x) => { const g = c.getContext("2d")!; for (let y = 0; y < c.height; y++) if (g.getImageData(Math.floor(x * (c.width - 1)), y, 1, 1).data[0] < 50) return y / c.height; return 1; }, x);
  expect(Math.abs(await hoogte(0.05) - await hoogte(0.95))).toBeGreaterThan(0.1); await dlg.locator("[name=scheef]").fill("-8"); await expect.poll(async () => Math.abs(await hoogte(0.05) - await hoogte(0.95))).toBeLessThan(0.01);
  await dlg.getByRole("tab", { name: "Licht en kleur" }).click(); await dlg.locator("[data-vanzelf]").click(); expect(Number(await dlg.locator("[name=licht]").inputValue())).toBeGreaterThan(20); await page.screenshot({ path: "test-results/scheef.png" }); if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/scheef.png` });
  await dlg.locator("[data-bewaar]").click(); await expect(dlg).toBeHidden(); await page.locator("#pvBewerk").click(); await expect(dlg.locator(".bw-foto")).toBeVisible(); await expect(dlg.locator("[name=scheef]")).toHaveValue("-8");
});

const beeldje = async (page: Page, n: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${n}.png` }); };
/** Knijpen of schuiven met twee vingers, van deze plekken naar die. */
async function vingers(page: Page, van: number[][], naar: number[][]) {
  const cdp = await page.context().newCDPSession(page), punten = (d: number) => van.map(([x, y], id) => ({ id, x: x + (naar[id][0] - x) * d, y: y + (naar[id][1] - y) * d }));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: punten(0) }); for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: punten(i / 6) }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("vaste verhouding, stap terug, zwart-wit, vergroten, zo was hij en bewaren als nieuwe foto", async ({ page }) => {
  await page.locator("#uploadInput").setInputFiles({ name: "een.jpg", mimeType: "image/jpeg", buffer: await tweekleur(1) }); await page.locator("#photoGrid .ph").first().click();
  // Bekijken: knijpen vergroot de foto, en dan bladert een veeg niet.
  await expect.poll(() => kleur(page, 0.1, 0.5)).toBe("rood"); const breed = () => page.locator("#pvMedia img").evaluate((i) => i.getBoundingClientRect().width), was = await breed();
  await vingers(page, [[160, 400], [230, 400]], [[60, 400], [330, 400]]); expect(await breed()).toBeGreaterThan(was * 2.5); await beeldje(page, "foto-vergroot");
  await page.locator("#pvBewerk").click(); const dlg = page.locator("#bewerkDlg"), snij = dlg.locator(".bw-snij"); await expect(dlg.locator(".bw-foto")).toBeVisible(); await expect(dlg.locator("[data-bewaar]")).toBeDisabled(); await beeldje(page, "bewerken");
  const vorm = async () => { const b = (await snij.boundingBox())!; return b.width / b.height; };
  await dlg.getByLabel("Verhouding").selectOption({ label: "Vierkant" }); expect(await vorm()).toBeCloseTo(1, 1); await dlg.getByLabel("Verhouding").selectOption({ label: "Pas of rijbewijs" }); expect(await vorm()).toBeCloseTo(1.585, 1);
  await dlg.locator('[data-hoek="zo"]').focus(); for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowUp"); expect(await vorm()).toBeCloseTo(1.585, 1); const klein = (await snij.boundingBox())!.width; await dlg.getByRole("button", { name: "Liggend of staand" }).click(); expect(await vorm()).toBeCloseTo(1 / 1.585, 1); await beeldje(page, "verhouding");
  await dlg.getByRole("button", { name: "Stap terug" }).click(); expect((await snij.boundingBox())!.width).toBeCloseTo(klein, 0);
  await dlg.getByRole("tab", { name: "Licht en kleur" }).click(); await dlg.getByRole("button", { name: "Zwart-wit" }).click(); await expect(dlg.locator("[name=kleur]")).toHaveValue("-100"); await beeldje(page, "zwartwit");
  await dlg.getByRole("button", { name: "Zo was hij" }).click(); await expect(snij).toBeHidden(); expect(await dlg.locator("canvas").evaluate((c) => getComputedStyle(c).filter)).toContain("saturate(1)"); await dlg.getByRole("button", { name: "Zo was hij" }).click();
  // Vergroten tijdens het zwart maken: met twee vingers komt er geen vlak bij, met één vinger wel.
  await dlg.getByRole("tab", { name: "Zwart maken" }).click(); const foto = () => dlg.locator(".bw-foto").evaluate((e) => e.getBoundingClientRect().width), eerst = await foto(); await vingers(page, [[160, 300], [230, 300]], [[90, 300], [300, 300]]); expect(await foto()).toBeGreaterThan(eerst * 2); await expect(dlg.locator("[data-weg]")).toBeDisabled();
  await dlg.getByRole("button", { name: "Kleiner" }).click(); await vingers(page, [[150, 280]], [[220, 340]]); await expect(dlg.locator("[data-weg]")).toBeEnabled(); await beeldje(page, "zwart-vergroot"); expect(await fits(page)).toBe(true);
  await dlg.getByRole("button", { name: "Bewaren als nieuwe foto" }).click(); await expect(dlg).toBeHidden(); await expect(page.locator("#photoGrid .ph img")).toHaveCount(2); await expect(page.locator('#photoGrid .ph img[src*="?v="]')).toHaveCount(0);
});

test("een plaatje in Bestanden bewerken: een nieuwe versie, en zwart maken geeft een nieuw bestand", async ({ page }) => {
  await page.evaluate(() => { location.hash = "bestanden"; }); const vakje = page.locator("#fileInput, #filesInput").first();
  await vakje.setInputFiles({ name: "schermafdruk.png", mimeType: "image/png", buffer: await sharp(await tweekleur(1)).png().toBuffer() }); const rij = page.locator("#fileList li"); await expect(rij).toHaveCount(1); await rij.locator(".file-row, button").first().click();
  const kijk = page.locator("#fileViewer"); await expect(kijk.locator("img")).toBeVisible(); await kijk.getByRole("button", { name: "Bewerken" }).click(); const dlg = page.locator("#bewerkDlg"); await expect(dlg.locator(".bw-foto")).toBeVisible();
  await dlg.getByLabel("Verhouding").selectOption({ label: "Vierkant" }); await dlg.locator("[data-bewaar]").click(); await expect(dlg).toBeHidden();
  await expect.poll(() => kijk.locator("img").evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([800, 800]); await beeldje(page, "bestand-bewerkt");
  await kijk.getByRole("button", { name: "Bewerken" }).click(); await expect(dlg.locator(".bw-foto")).toBeVisible(); await dlg.getByRole("tab", { name: "Zwart maken" }).click(); const v = (await dlg.locator(".bw-foto").boundingBox())!;
  await page.mouse.move(v.x + 20, v.y + 20); await page.mouse.down(); await page.mouse.move(v.x + 90, v.y + 90, { steps: 4 }); await page.mouse.up(); await dlg.locator("[data-bewaar]").click(); await expect(dlg).toBeHidden(); await expect(kijk.locator(".files-name")).toHaveText("schermafdruk (zwart gemaakt).png");
  await page.goBack(); await expect(rij).toHaveCount(2);
});

test("een album delen met een link, en zonder account bekijken", async ({ page, browser }) => {
  const dlg = page.locator("#gezinDlg");
  await page.locator("#albumButton").click(); await dlg.locator("[data-nieuw]").click(); await dlg.locator("[name=name]").fill("Zomer"); await dlg.locator("button.primary").click();
  await expect(page.locator("#albumBar")).toContainText("Zomer");
  await page.locator("#uploadInput").setInputFiles(await Promise.all([1, 2, 3].map(async (i) => ({ name: `${i}.jpg`, mimeType: "image/jpeg", buffer: await tweekleur(i) }))));
  await expect(page.locator("#photoGrid .ph")).toHaveCount(3);
  await page.locator('[data-album="delen"]').click(); await dlg.locator('[data-wie="link"]').click();
  await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.locator("button.primary").click();
  await expect(dlg).toContainText("alleen jouw eigen foto's"); expect(await fits(page)).toBe(true);
  await dlg.locator("button.primary").click(); const url = await dlg.locator("input[readonly]").inputValue();
  const gast = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
  await gast.goto(new URL(url).pathname); await expect(gast.locator("h1")).toHaveText("Zomer"); await expect(gast.locator(".fotos a")).toHaveCount(3);
  await expect.poll(() => gast.locator(".fotos img").evaluateAll((l) => l.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(await fits(gast)).toBe(true); await gast.screenshot({ path: "test-results/album.png" });
  await gast.locator(".fotos a").first().click(); await expect.poll(() => gast.locator("img.foto").evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(1200);
  await gast.screenshot({ path: "test-results/albumfoto.png" }); await gast.getByText("Volgende").click(); await expect(gast.getByText("Vorige")).toBeVisible();
  await gast.context().close();
});
