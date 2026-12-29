/** Agenda, Foto's en Contacten laten altijd je cloud zien. Staat iets op je telefoon er nog niet bij, dan zegt één regel dat (web/features/vantelefoon.js). */
import { test, expect, type Page } from "@playwright/test";
import { appInstellingen } from "./toestel.js";

const fouten: string[] = [];
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const beeld = async (page: Page, naam: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/vt-${naam}.png` }); } };
test.beforeEach(async ({ page, request }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 390, height: 780 });
});
test.afterEach(() => { expect(fouten).toEqual([]); });
async function inloggen(page: Page) {
  await page.goto("/"); await page.evaluate(async () => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); });
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
}
const alsApp = (page: Page) => page.addInitScript(() => {
  const w = window as any, uit = { on: false, permitted: true, last: 0, count: 0 }; w.geopend = []; w.stand = { agenda: false, fotos: false, contacten: false };
  w.EigenPhone = {
    info: () => JSON.stringify({ version: "1.0", backgroundLogin: true, backup: { photos: w.stand.fotos, mappen: true, pending: 0 }, calendar: uit, calendarIn: { ...uit, on: w.stand.agenda }, contacts: uit, contactsIn: { ...uit, on: w.stand.contacten }, notify: { all: true, permitted: true }, updates: { on: false, status: {} } }),
    set: () => {}, agendaBronnen: () => "null", contactBronnen: () => "null", syncNow: () => {}, openOnPhone: (h: string) => w.geopend.push(h), openGmail: () => w.geopend.push("gmail"),
  };
});

test("in de app: geen knoppen cloud of telefoon meer, één regel wijst de weg en komt na sluiten niet terug", async ({ page }) => {
  await alsApp(page); await inloggen(page);
  for (const [tab, blok, tekst] of [["agenda", "Agenda", "De agenda's van je telefoon"], ["fotos", "Foto's en video's", "De foto's van je telefoon"], ["contacten", "Contacten", "De contacten van je telefoon"]] as const) {
    await naar(page, tab); const tip = page.locator(`#tab-${tab} > .van-telefoon`); await expect(tip).toBeVisible(); await expect(tip).toContainText(`${tekst} ontbreken nog.`); await expect(page.locator(".van-telefoon:visible")).toHaveCount(1);
    await expect(page.locator(`#tab-${tab}`).getByRole("button", { name: /^(In je cloud|Op deze telefoon)$/ })).toHaveCount(0); await beeld(page, tab);
    // Hooguit twee regels, ook op een smalle telefoon. Pas meten als het lettertype er is: het vervangende is breder.
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 780 }); await page.evaluate(() => document.fonts.ready.then(() => 0));
      expect((await tip.boundingBox())!.height, `${tab} ${width}`).toBeLessThanOrEqual(56); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await tip.getByRole("link", { name: "Ophalen" }).click(); await expect(page.locator("#schermTitel")).toHaveText("Telefoon"); await expect(page.locator("#phoneApp details[open] > summary")).toContainText(blok);
  }
  // Aangezet: de regel is meteen weg. Gesloten: hij blijft weg, ook na opnieuw openen; de andere blijven staan.
  await naar(page, "agenda"); const agenda = page.locator("#tab-agenda > .van-telefoon"); await expect(agenda).toBeVisible();
  await page.evaluate(() => { (window as any).stand.agenda = true; dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed", flag: "calendar" } })); }); await expect(agenda).toBeHidden();
  await naar(page, "fotos"); await page.locator("#tab-fotos > .van-telefoon button").click(); await expect(page.locator("#tab-fotos > .van-telefoon")).toBeHidden();
  // Pas opnieuw openen als het op het toestel staat: `haal` wacht op wat er nog onderweg is en leest het dan terug.
  await expect.poll(() => page.evaluate(async () => (await import("/shared/lade.js" as string)).haal("van-telefoon-weg", []))).toEqual(["fotos"]);
  await page.reload(); await naar(page, "contacten"); await expect(page.locator("#tab-contacten > .van-telefoon")).toBeVisible();
  await naar(page, "fotos"); await expect(page.locator("#tab-fotos")).toBeVisible(); await page.waitForTimeout(300); await expect(page.locator("#tab-fotos > .van-telefoon")).toHaveCount(0);
});

test("in de app: achter elk tandwiel staat je telefoon op dezelfde plek, en vandaar kom je bij de telefoon zelf", async ({ page }) => {
  await alsApp(page); await inloggen(page); const scherm = page.locator(".settings-sec:not([hidden])");
  for (const [tab, blok, adres] of [["agenda", "Agenda", "#agenda"], ["fotos", "Foto's en video's", "#fotos"], ["contacten", "Contacten", ""]] as const) {
    await naar(page, tab); await appInstellingen(page); await expect(scherm.locator(".meer-group > li").first()).toContainText("Op je telefoon"); await scherm.locator("a", { hasText: "Op je telefoon" }).click();
    const open = page.locator("#phoneApp details[open]"); await expect(open.locator("summary")).toContainText(blok); await beeld(page, `blok-${tab}`);
    if (adres) { await open.locator("[data-hier]").click(); expect(await page.evaluate(() => (window as any).geopend.at(-1))).toBe(adres); }
  }
  await naar(page, "instellingen/mailkeuzes"); await scherm.getByRole("button", { name: "Gmail op deze telefoon" }).click(); await naar(page, "instellingen/overstap"); await scherm.getByRole("button", { name: "Google Foto's vanaf je telefoon" }).click();
  expect(await page.evaluate(() => (window as any).geopend)).toEqual(["#agenda", "#fotos", "gmail", "#google"]);
});

test("op een tablet staat de regel boven het scherm en valt er niets over elkaar; in een browser is hij er niet", async ({ page, browser }) => {
  await alsApp(page); await inloggen(page);
  for (const width of [1024, 1600]) for (const tab of ["agenda", "fotos", "contacten"]) {
    await page.setViewportSize({ width, height: 800 }); await naar(page, tab); const tip = page.locator(`#tab-${tab} > .van-telefoon`); await expect(tip).toBeVisible(); await beeld(page, `${tab}-${width}`);
    const over = await tip.evaluate((el) => { const r = el.getBoundingClientRect(); return [...el.parentElement!.children].filter((x) => x !== el && x.checkVisibility()).map((x) => ({ x, b: x.getBoundingClientRect() })).filter(({ b }) => b.height > 1 && b.width > 1 && b.top < r.bottom - 1 && b.bottom > r.top + 1 && b.left < r.right - 1 && b.right > r.left + 1).map(({ x }) => x.id || x.className); });
    expect(over, `${tab} ${width}`).toEqual([]);
  }
  const c = await browser.newContext({ viewport: { width: 390, height: 780 } }), gewoon = await c.newPage(); await inloggen(gewoon); await naar(gewoon, "agenda"); await expect(gewoon.locator("#calTitle")).toBeVisible(); await expect(gewoon.locator(".van-telefoon")).toHaveCount(0); await c.close();
});
