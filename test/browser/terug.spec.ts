import { test, expect, type Page } from "@playwright/test";

let kop: { authorization: string };
/** Wat de app doet bij een terugveeg (Assets.terug). */
const terug = (page: Page) => page.evaluate(() => (window as any).__eigenBack());
const op = (page: Page, hash: string) => expect.poll(() => page.evaluate(() => location.hash)).toBe(hash);
/** Een echte veeg met één vinger. */
async function veeg(page: Page, van: [number, number], naar: [number, number]) {
  const cdp = await page.context().newCDPSession(page), punt = (x: number, y: number) => [{ x, y }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: punt(...van) });
  for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: punt(van[0] + (naar[0] - van[0]) * i / 8, van[1] + (naar[1] - van[1]) * i / 8) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const fouten: string[] = [];
test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });
test.beforeEach(async ({ page, request }) => {
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  await page.goto("/"); await expect(page.locator("#login")).toBeVisible();
  expect(await terug(page)).toBe(null); // op het inlogscherm beslist de app zelf
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => { expect(fouten).toEqual([]); });

test("terug sluit eerst wat open staat, dan het vorige scherm, dan Vandaag, en dan pas de app", async ({ page, request }) => {
  await request.post("/__test/mail", { data: { subject: "Hallo daar" } });
  await page.locator('.tabs [data-tab="mail"]').click();
  // Het mappenmenu, een gekozen bericht en een open bericht.
  await page.locator('#mailSearch [aria-label="Mappen"]').click(); await expect(page.locator(".side")).toHaveClass(/open/);
  expect(await terug(page)).toBe(true); await expect(page.locator(".side")).not.toHaveClass(/open/);
  await page.locator("#messages li[data-id] .ava").first().click(); await expect(page.locator("#selectieBalk")).toBeVisible();
  await terug(page); await expect(page.locator("#selectieBalk")).toBeHidden();
  await page.locator("#messages li[data-id]", { hasText: "Hallo daar" }).click(); await expect(page.locator("#reader h2")).toHaveText("Hallo daar");
  // Een venster boven het bericht sluit eerst; het bericht blijft open.
  await page.locator("#reader .lees-kort").click(); await page.locator('#reader [data-act="label"]').click(); await expect(page.locator("#labelDlg")).toBeVisible();
  await terug(page); await expect(page.locator("#labelDlg")).toBeHidden(); await expect(page.locator("#reader")).toBeVisible();
  await terug(page); await expect(page.locator("#reader")).toBeHidden(); await op(page, "#mail");
  // Instellingen, een onderdeel, en weer terug naar het begin.
  await page.evaluate(() => { location.hash = "instellingen"; }); await op(page, "#instellingen");
  await page.evaluate(() => { location.hash = "instellingen/weergave"; }); await expect(page.locator('.settings-sec[data-sec="weergave"]')).toBeVisible();
  await terug(page); await expect(page.locator('.settings-sec[data-sec="begin"]')).toBeVisible();
  // Instellingen staat niet in de balk, dus eerst terug naar Mail, waar je vandaan kwam.
  await terug(page); await op(page, "#mail"); await terug(page); await op(page, "#vandaag");
  expect(await terug(page)).toBe(false); await op(page, "#vandaag");
});

test("een notitie en een zoekresultaat gaan terug naar waar je vandaan kwam", async ({ page, request }) => {
  await request.post("/__test/mail", { data: { subject: "Vindbaar bericht" } });
  await page.evaluate(() => { location.hash = "notities"; }); await page.locator("#notesNew").click();
  await page.locator("#noteTitle").fill("Boodschappen"); await expect(page.locator("#noteState")).toHaveText("Opgeslagen");
  await page.evaluate(() => { location.hash = "zoeken"; }); await page.locator("#zoekQ").fill("Vindbaar");
  await page.locator("#tab-zoeken").getByText("Vindbaar bericht").first().click(); await expect(page.locator("#reader h2")).toHaveText("Vindbaar bericht");
  await terug(page); await op(page, "#zoeken"); await expect(page.locator("#tab-zoeken")).toBeVisible();
  await terug(page); await expect(page.locator("#noteTitle")).toHaveValue("Boodschappen");
  await terug(page); await op(page, "#notities"); await expect(page.locator("#noteEditor")).toBeHidden();
  await terug(page); await op(page, "#vandaag");
});

test("wat je typt gaat niet verloren: een mail wordt een concept, een afspraak vraagt het eerst", async ({ page, request }) => {
  await page.locator('.tabs [data-tab="mail"]').click(); await page.locator("#composeFab").click(); await expect(page.locator("#composeDlg")).toBeVisible();
  await page.locator("#composeDlg [name=subject]").fill("Half bericht");
  expect(await page.evaluate(() => [(window as any).__eigenBack(), (window as any).__eigenBack()])).toEqual([true, true]); // twee tegelijk is één stap
  await expect(page.locator("#composeDlg")).toBeHidden(); await op(page, "#mail");
  await expect.poll(async () => JSON.stringify(await (await request.get("/api/mail/drafts", { headers: kop })).json())).toContain("Half bericht");

  await page.locator('.tabs [data-tab="agenda"]').click(); await page.locator("#newEvent").click(); const dlg = page.locator("#eventDlg"); await expect(dlg).toBeVisible();
  await terug(page); await expect(dlg).toBeHidden(); // niets ingevuld: geen vraag
  await page.locator("#newEvent").click(); await dlg.locator("[name=title]").fill("Tandarts");
  let vraag = page.waitForEvent("dialog"); await terug(page); await (await vraag).dismiss(); await expect(dlg).toBeVisible(); await expect(dlg.locator("[name=title]")).toHaveValue("Tandarts");
  vraag = page.waitForEvent("dialog"); await terug(page); await (await vraag).accept(); await expect(dlg).toBeHidden(); await op(page, "#agenda");
});

test("vegen: omlaag trekken ververst, opzij bladert de agenda en de foto's, omlaag sluit een foto", async ({ page, request }) => {
  const sharp = (await import("sharp")).default;
  for (const [i, kleur] of ["#884422", "#224488"].entries()) {
    const buffer = await sharp({ create: { width: 60, height: 60, channels: 3, background: kleur } }).png().toBuffer();
    await request.post("/api/photos/upload", { headers: kop, multipart: { lastModified: String(Date.UTC(2026, 5, 1 + i)), file: { name: `f${i}.png`, mimeType: "image/png", buffer } } });
  }
  await page.locator('.tabs [data-tab="mail"]').click(); await expect(page.locator("#messages li").first()).toBeVisible();
  await veeg(page, [200, 250], [200, 330]); await page.waitForTimeout(300); await expect(page.locator("#melding", { hasText: "bijgewerkt" })).toHaveCount(0); // te kort
  await veeg(page, [200, 250], [205, 480]); await expect(page.locator("#melding")).toContainText("bijgewerkt");

  await page.locator('.tabs [data-tab="agenda"]').click(); const titel = page.locator("#calTitle"); await expect(titel).not.toBeEmpty(); const nu = await titel.textContent();
  await veeg(page, [320, 350], [90, 360]); await expect(titel).not.toHaveText(nu!);
  await veeg(page, [90, 350], [320, 360]); await expect(titel).toHaveText(nu!);

  await page.locator('.tabs [data-tab="fotos"]').click(); await page.locator("#photoGrid .ph").first().click();
  const foto = page.locator("#pvMedia img"), eerst = await foto.getAttribute("src");
  await veeg(page, [320, 400], [90, 410]); await expect(foto).not.toHaveAttribute("src", eerst!);
  await veeg(page, [200, 300], [205, 520]); await expect(page.locator("#photoDlg")).toBeHidden();
  await page.locator("#photoGrid .ph").first().click(); await terug(page); await expect(page.locator("#photoDlg")).toBeHidden(); await op(page, "#fotos");
});
