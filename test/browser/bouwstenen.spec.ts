/** De bouwstenen van een losse stijl (web/features/bouwstenen.js): je dag, je cijfers en je post als tekening, en een stijl die zonder verbinding blijft staan. */
import { test, expect, type Page } from "@playwright/test";
import { klaargezet, naar, openOp } from "./toestel.js";

let kop: { authorization: string }; const fouten: string[] = [];
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" });
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  for (const [title, d, uur, duur] of [["Overleg", 0, 11, 1], ["Lunch", 0, 13, 1], ["Tandarts", 1, 9, 1]] as const) expect((await request.post("/api/events", { headers: kop, data: { title, start: om(d, uur), end: om(d, uur + duur) } })).ok()).toBe(true);
  expect((await request.post("/api/taken", { headers: kop, data: { titel: "Offerte nakijken", datum: new Date(om(0, 12)).toLocaleDateString("sv") } })).ok()).toBe(true);
});
test.afterEach(() => { expect(fouten).toEqual([]); });
const om = (d: number, uur: number) => { const x = new Date(); x.setDate(x.getDate() + d); return x.setHours(uur, 0, 0, 0); };
const stijl = (page: Page, skin: string | null) => page.request.put("/api/settings/thema", { headers: kop, data: { skin } });

test("Vandaag begint met je dag: wat er zo komt groot, met de tekening en je cijfers, en een tik opent het", async ({ page }) => {
  await page.clock.install({ time: om(0, 10) }); // midden op de dag: anders is er 's avonds laat niets meer om te laten zien
  await stijl(page, "atlas"); await openOp(page, "vandaag"); const held = page.locator("#dagHeld"), cijfers = page.locator("#dagCijfers a");
  await expect(held.locator(".held-eerst")).toContainText("11:00"); await expect(held.locator(".held-eerst")).toContainText("Over 1 uur"); await expect(held.locator(".held-rest")).toContainText("Lunch"); await expect(held.locator(".held-beeld svg")).toBeVisible();
  await expect(cijfers).toHaveCount(3); await expect(cijfers.nth(1)).toContainText("Te doen"); await expect(cijfers.nth(1).locator("b")).toHaveText("1"); await expect(cijfers.nth(2).locator("b")).toHaveText("3");
  await expect(page.locator('#tab-vandaag [data-blok="agenda"]')).toBeHidden(); // staat al bovenaan
  await held.locator(".held-eerst").click(); await expect(page.locator("#eventDlg [name=title]")).toHaveValue("Overleg"); await page.keyboard.press("Escape");
  await cijfers.nth(1).click(); await expect(page).toHaveURL(/#taken$/);
});

test("boven je mail staat hoeveel er vandaag kwam; het maakt plaats zodra je leest of zoekt", async ({ page, request }) => {
  for (let i = 0; i < 14; i++) expect((await request.post("/__test/mail", { headers: kop, data: { van: `Afzender ${i}`, subject: `Bericht ${i}`, tekst: "Hallo", op: om(0, 8) + i * 60_000 } })).ok()).toBe(true);
  await stijl(page, "rapport"); await openOp(page, "mail"); const post = page.locator("#postHeld"); await expect(post).toBeVisible(); await expect(post.locator(".held-tekst")).toContainText("ongelezen"); await expect(post.locator("svg")).toBeVisible();
  const lijst = page.locator(".list-pane"); await lijst.evaluate((l) => l.scrollTo(0, 200)); await expect(post).toHaveClass(/weg/); await lijst.evaluate((l) => l.scrollTo(0, 0)); await expect(post).not.toHaveClass(/weg/);
  // Terug naar een stijl zonder tekeningen: alles is weer zoals het was.
  await naar(page, "#meer/stijl-strak"); await page.locator("[data-gebruik]").click(); await expect(page.locator(".stijl-aan")).toBeVisible(); await naar(page, "#mail"); await expect(post).toBeHidden();
  await naar(page, "#vandaag"); await expect(page.locator("#dagHeld")).toBeHidden(); await expect(page.locator('#tab-vandaag [data-blok="agenda"]')).toBeVisible();
});

test("zonder verbinding blijft je stijl staan, en na een wissel ruimt het toestel de vorige op", async ({ page, context }) => {
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); // alleen in de app staat alles vanzelf klaar
  await openOp(page, "meer/stijl-atlas"); await klaargezet(page); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  const bewaard = () => page.evaluate(async () => [...new Set((await (await caches.open("eigen-stijl")).keys()).map((r) => new URL(r.url).pathname.split("/")[2]))]);
  await page.locator("[data-gebruik]").click(); await expect.poll(bewaard).toEqual(["atlas"]);
  await naar(page, "#meer/stijl-chronometer"); await page.locator("[data-gebruik]").click(); await expect.poll(bewaard).toEqual(["chronometer"]);
  await expect(page.locator("#melding")).toContainText("Chronometer staat aan"); const rand = () => page.locator("#app > .topbar").evaluate((e) => getComputedStyle(e, "::before").borderRadius); const met = await rand();
  await context.setOffline(true); await page.reload(); await expect(page.locator("#app")).toBeVisible(); expect(await page.evaluate(() => document.documentElement.dataset.skin)).toBe("chronometer"); expect(await rand()).toBe(met); expect(met).not.toBe("0px");
  await context.setOffline(false);
});
