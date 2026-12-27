import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
// Meer foto's tegelijk kiezen: met de knop, door ingedrukt te houden, per maand en alles; en er dan iets mee doen.
const errors: string[] = [];
const beeldje = async (page: Page, n: string) => { if (process.env.SCHERM) { await page.waitForTimeout(350); await page.screenshot({ path: `${process.env.SCHERM}/${n}.png` }); } };
const KLEUR = ["#c8553d", "#588b8b", "#f28f3b", "#2d3047", "#93b7be", "#8a5a83", "#4f7942"];

async function begin(page: Page, breed = 390) {
  await page.setViewportSize({ width: breed, height: 780 }); await page.goto("/");
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "fotos"; });
  await page.locator("#uploadInput").setInputFiles(await Promise.all(KLEUR.map(async (k, i) => ({ name: `foto-${i}.jpg`, mimeType: "image/jpeg", buffer: await sharp({ create: { width: 300, height: 300, channels: 3, background: k } }).withExif({ IFD2: { DateTimeOriginal: `2026:0${i < 3 ? 5 : 6}:1${i} 12:00:00` } } as any).jpeg().toBuffer() }))));
  await expect(page.locator("#photoGrid .ph")).toHaveCount(KLEUR.length);
}
test.beforeEach(async ({ request, page }) => { errors.length = 0; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept()); expect((await request.post("/__test/reset")).ok()).toBeTruthy(); });
test.afterEach(() => { expect(errors).toEqual([]); });

test("op de telefoon: ingedrukt houden, per maand, weggooien, terughalen en in een nieuw album", async ({ page }) => {
  await begin(page); const foto = page.locator("#photoGrid .ph"), balk = page.locator("#fotoBalk"), stand = balk.locator("[role=status]"), knop = (n: string) => balk.getByRole("button", { name: n, exact: true });
  await beeldje(page, "gewoon");
  // Ingedrukt houden begint het kiezen, zonder de foto te openen; daarna kiest een tik erbij.
  const b = (await foto.first().boundingBox())!, cdp = await page.context().newCDPSession(page), punt = [{ x: b.x + 40, y: b.y + 40 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: punt }); await expect(stand).toHaveText("1"); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(100); await expect(stand).toHaveText("1"); await expect(page.locator("#photoDlg")).toBeHidden();
  await foto.nth(1).click(); await expect(stand).toHaveText("2"); await page.locator("#photoGrid h3").nth(1).click(); await expect(stand).toHaveText("5"); await beeldje(page, "gekozen");
  await page.setViewportSize({ width: 390, height: 420 }); await page.locator("#tab-fotos").evaluate((t) => { t.scrollTop = 1e6; }); expect(await page.locator("#tab-fotos").evaluate((t) => t.scrollTop)).toBeGreaterThan(250); await expect(balk).toBeInViewport({ ratio: 1 }); await beeldje(page, "gescrold"); await page.setViewportSize({ width: 390, height: 780 }); // de balk blijft in beeld
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Weg, meteen ongedaan maken, weer weg en dan uit de prullenbak halen.
  await knop("Verwijderen").click(); await expect(foto).toHaveCount(2); await expect(balk).toBeHidden(); await page.locator("#melding button").click(); await expect(foto).toHaveCount(7);
  await page.locator("#fotoKies").click(); await knop("Alles kiezen").click(); await expect(stand).toHaveText("7"); await knop("Verwijderen").click(); await expect(foto).toHaveCount(0);
  await page.locator("#photoFilter").selectOption("trash"); await expect(foto).toHaveCount(7); await foto.first().click(); await expect(stand).toHaveText("1"); await beeldje(page, "prullenbak"); await knop("Alles kiezen").click(); await expect(stand).toHaveText("7"); await knop("Terugzetten").click(); await expect(foto).toHaveCount(0);
  await page.locator("#photoFilter").selectOption(""); await expect(foto).toHaveCount(7);
  // In een nieuw album, en er weer een uit.
  await page.locator("#fotoKies").click(); for (const i of [0, 1, 2]) await foto.nth(i).click(); await knop("In een album zetten").click();
  const dlg = page.locator("#fotoSelectieDlg"); await dlg.locator("[name=name]").fill("Zomer"); await dlg.locator("button.primary").click(); await expect(page.locator("#melding")).toContainText("3 foto's in Zomer gezet.");
  await page.locator("#albumButton").click(); await page.locator("#gezinDlg").getByText("Zomer").click(); await expect(foto).toHaveCount(3);
  await page.locator("#fotoKies").click(); await foto.first().click(); await knop("Meer").click(); await beeldje(page, "meer"); await dlg.getByText("Uit dit album halen").click(); await expect(foto).toHaveCount(2);
  // De terugknop van de telefoon stopt eerst het kiezen.
  await page.locator("#fotoKies").click(); await page.evaluate(() => (window as any).__eigenBack()); await expect(balk).toBeHidden(); await expect(page.locator("#albumBar")).toContainText("Zomer");
});

test("op de computer: het rondje, een reeks met shift, favoriet, tag en downloaden", async ({ page }) => {
  await begin(page, 1200); const foto = page.locator("#photoGrid .ph"), balk = page.locator("#fotoBalk"), stand = balk.locator("[role=status]"), knop = (n: string) => balk.getByRole("button", { name: n, exact: true }), dlg = page.locator("#fotoSelectieDlg");
  await foto.nth(1).hover(); await foto.nth(1).locator(".ph-vink").click(); await foto.nth(4).click({ modifiers: ["Shift"] }); await expect(stand).toHaveText("4"); await beeldje(page, "computer");
  await foto.nth(6).focus(); await page.keyboard.press("Space"); await expect(stand).toHaveText("5"); await page.keyboard.press("Space"); await expect(stand).toHaveText("4");
  await knop("Meer").click(); await dlg.getByText("Favoriet maken").click(); await expect(page.locator("#photoGrid .ph .badge svg")).toHaveCount(4);
  await page.locator("#fotoKies").click(); await foto.nth(0).click(); await foto.nth(2).click(); await knop("Meer").click(); await dlg.getByText("Tag geven").click(); await dlg.locator("[name=tags]").fill("Strand, zee"); await dlg.locator("button.primary").click();
  await expect(page.locator('#photoTagFilter option[value="strand"]')).toHaveText("strand (2)"); await page.locator("#photoTagFilter").selectOption("zee"); await expect(foto).toHaveCount(2);
  await page.locator("#fotoKies").click(); await knop("Alles kiezen").click(); await expect(stand).toHaveText("2"); const wacht = page.waitForEvent("download"); await knop("Downloaden").click(); expect((await wacht).suggestedFilename()).toMatch(/^fotos-.*\.zip$/);
  await page.locator("#fotoKies").click(); await page.keyboard.press("Escape"); await expect(balk).toBeHidden(); await foto.first().click(); await expect(page.locator("#photoDlg")).toBeVisible();
});

test("de datum van meer foto's tegelijk: meeschuiven, ongedaan maken, allemaal gelijk en weer terug", async ({ page }) => {
  await begin(page); const foto = page.locator("#photoGrid .ph"), balk = page.locator("#fotoBalk"), knop = (n: string) => balk.getByRole("button", { name: n, exact: true }), dlg = page.locator("#fotoDatumDlg"), op = dlg.locator("[name=op]"), klaar = dlg.getByRole("button", { name: "Opslaan" });
  const maanden = page.locator("#photoGrid h3"), kies = async () => { await page.locator("#fotoKies").click(); await knop("Alles kiezen").click(); await knop("Meer").click(); await page.locator("#fotoSelectieDlg").getByText("Datum wijzigen").click(); await expect(dlg).toBeVisible(); };
  await expect(maanden).toHaveCount(2); await kies(); await expect(op).toHaveValue(/^2026-05-10T1[24]:00$/); await expect(klaar).toBeDisabled();
  await op.fill("2031-01-01T00:00"); await expect(dlg.locator(".error")).toContainText("in de toekomst"); await expect(klaar).toBeDisabled();
  await op.fill("2024-05-10T14:00"); await expect(dlg.locator("[data-wordt]")).toContainText("2024"); await expect(klaar).toBeEnabled(); await beeldje(page, "datum-schuif"); await klaar.click();
  await expect(page.locator("#melding")).toContainText("Datum gewijzigd van 7 foto's."); await expect(maanden).toHaveCount(2); await expect(maanden.first()).toContainText("2024"); await beeldje(page, "datum-klaar");
  await page.locator("#melding button").click(); await expect(maanden.first()).toContainText("2026");
  await kies(); await dlg.getByText("Allemaal dezelfde datum en tijd").click(); await op.fill("1987-08-01T12:00"); await beeldje(page, "datum-gelijk"); await klaar.click(); await expect(maanden).toHaveCount(1); await expect(maanden).toContainText("1987");
  await kies(); await dlg.getByText("Terug naar de eerste datum").click(); await expect(maanden).toHaveCount(2); await expect(maanden.first()).toContainText("2026");
});
