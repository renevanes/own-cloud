/** De opbouw van schermen (web/features/opbouw.js): een stijl die Vandaag, Mail en de balk zelf neerzet, en per scherm te mengen bij Indeling. */
import { test, expect, type Page } from "@playwright/test";
import { slechtOpDePunten } from "../helpers/opdepunten.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
import { naar, openOp } from "./toestel.js";
import { om, werkdag } from "./werkdag.js";

let kop: { authorization: string }, zet: Awaited<ReturnType<typeof werkdag>>["zet"]; const fouten: string[] = [];
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" });
test.beforeEach(async ({ request, page }) => { fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); ({ kop, zet } = await werkdag(request, page, "helder")); });
test.afterEach(() => expect(fouten).toEqual([]));

const lucht = (page: Page) => page.locator("[data-stuk=lucht]"), blok = (page: Page, naam: string) => page.locator(".tl-blok", { hasText: naam });

test("Vandaag: wat er nu telt staat groot, je dag eronder, en een andere dag kiezen werkt", async ({ page }) => {
  await openOp(page, "vandaag"); await expect(lucht(page).locator("h3")).toHaveText("Over 1 uur"); await expect(lucht(page)).toContainText("Offerte De Vries"); await expect(lucht(page).locator(".lb-deel")).toHaveCount(3); await expect(lucht(page).locator(".lb-deel.klaar")).toHaveCount(1);
  await expect(lucht(page).locator(".lucht-knop")).toHaveAttribute("href", /openstreetmap\.org.*Handelskade/); await expect(blok(page, "Offerte De Vries")).toHaveClass(/zo/); await expect(page.locator(".tl-vrij")).toContainText(["1 uur vrij", "3 uur vrij"]);
  // De lucht loopt door achter de kop, en er schuift niets: het is precies één scherm.
  await expect(page.locator("#app")).toHaveAttribute("data-lucht", ""); expect(await page.evaluate(() => { const v = document.querySelector("#tab-vandaag")!; return v.scrollHeight - v.clientHeight; })).toBeLessThanOrEqual(1);
  await page.locator("[data-stuk=week] button").nth(1).click(); await expect(blok(page, "Tandarts")).toBeVisible(); await expect(page.locator(".tl-nu")).toHaveCount(0); await page.locator("[data-stuk=week] button").first().click(); await expect(page.locator(".tl-nu")).toBeVisible();
  await blok(page, "Offerte De Vries").click(); await expect(page.locator("#eventDlg [name=title]")).toHaveValue("Offerte De Vries"); await page.keyboard.press("Escape"); await vensterDicht(page);
  // De tijd gaat door: tijdens de afspraak telt hij af, en een kamer is geen adres voor op de kaart.
  await page.clock.setFixedTime(om(0, 15.5)); await naar(page, "#mail"); await naar(page, "#vandaag"); await expect(lucht(page).locator("h3")).toHaveText("Nog 1 uur"); await expect(lucht(page).locator(".lucht-knop")).toHaveCount(0);
});

test("de la: omhoog en omlaag met een tik of je vinger, een taak afvinken, en terug sluit hem", async ({ page }) => {
  await openOp(page, "vandaag"); const la = page.locator(".op-la"), greep = la.locator(".la-greep"), hoog = async () => (await la.boundingBox())!.height, rijen = la.locator(".wacht-rij > li"); await expect(rijen.first()).toContainText("Te laat"); const dicht = await hoog();
  await expect(rijen).toHaveCount(3); await greep.click(); await expect(la).toHaveClass(/open/); await expect.poll(hoog).toBeGreaterThan(dicht + 150); await expect(greep).toHaveAttribute("aria-expanded", "true");
  await expect(rijen).toHaveCount(3); await rijen.filter({ hasText: "Declaraties" }).getByRole("button", { name: /^Klaar/ }).click(); await expect(rijen).toHaveCount(2); await expect(rijen.filter({ hasText: "Declaraties" })).toHaveCount(0);
  await page.goBack(); await expect(la).not.toHaveClass(/open/); await expect.poll(hoog).toBeLessThan(dicht + 2); await expect(page).toHaveURL(/#vandaag$/);
  // Met een echte vinger omhoog.
  const { x, y, width, height } = (await greep.boundingBox())!, cdp = await page.context().newCDPSession(page), punt = (dy: number) => [{ x: x + width / 2, y: y + height / 2 - dy }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: punt(0) }); for (let i = 1; i <= 10; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: punt(i * 24) }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(la).toHaveClass(/open/);
});

test("de knop Nieuw: overal bereikbaar, in één regel of met een keuze, en er past dan een app minder in de balk", async ({ page }) => {
  await openOp(page, "mail"); await expect(page.locator("#composeFab")).toBeHidden(); await expect(page.locator(".tabs button:visible")).toHaveCount(5);
  await page.locator("#balkNieuw").click(); const dlg = page.locator("#nieuwDlg"); await dlg.locator("#snelForm input").fill("morgen 15 uur kapper"); await dlg.locator("#snelForm input").press("Enter"); await expect(dlg).toBeHidden(); await vensterDicht(page);
  await expect.poll(async () => (await (await page.request.get(`/api/events?from=${om(1, 0)}&to=${om(2, 0)}`, { headers: kop })).json()).map((e: { title: string }) => e.title.toLowerCase())).toContain("kapper");
  await page.locator("#balkNieuw").click(); await dlg.getByRole("button", { name: "Bericht" }).click(); await expect(page.locator("#composeDlg")).toBeVisible(); await expect(dlg).toBeHidden();
});

test("een geopende mail: snel antwoorden onderaan opent een concept, er gaat niets vanzelf weg", async ({ page }) => {
  await openOp(page, "mail"); await page.locator(".messages li[data-id]", { hasText: "Marit" }).click(); const onder = page.locator(".bericht-onder"); await expect(onder).toBeVisible(); await expect(onder.locator(".antw-veld")).toContainText("Antwoord aan Marit");
  const plek = (await onder.boundingBox())!; expect(plek.y + plek.height).toBeGreaterThan(800); // hij staat onderaan, ook bij een kort bericht
  await onder.locator(".antw-veld").click(); await expect(page.locator("#composeDlg")).toBeVisible(); await expect(page.locator("#composeForm [name=subject]")).toHaveValue(/Offerte fase 2/);
});

test("per scherm te mengen bij Indeling, en wat iemand zelf op Vandaag zette raakt nooit kwijt", async ({ page }) => {
  await zet("indeling", { vandaag: { aan: ["agenda", "taken", "mail", "notities"], uit: [] } }); await openOp(page, "vandaag"); await expect(page.locator('[data-stuk=rest] [data-blok="mail"]')).toHaveCount(1); await expect(page.locator('[data-stuk=rest] [data-blok="agenda"]:not([hidden])')).toHaveCount(0);
  const kies = async (scherm: string, wat: string) => { await naar(page, "#instellingen/indeling"); const s = page.locator(`[name=opbouw][data-scherm=${scherm}]`); if (!(await s.isVisible())) await page.locator("#tab-instellingen summary", { hasText: "Opbouw van je schermen" }).click(); const klaar = page.waitForResponse((r) => r.url().endsWith("/api/settings/indeling") && r.ok()); await s.selectOption(wat); await klaar; };
  await kies("vandaag", "gewoon"); await expect(page.locator("#balkNieuw")).toBeVisible(); // alleen dit ene scherm verandert
  await naar(page, "#vandaag"); await expect(lucht(page)).toHaveCount(0); await expect(page.locator('#tab-vandaag > [data-blok="agenda"]')).toBeVisible(); await expect(page.locator("#app")).not.toHaveAttribute("data-lucht", "");
  // Andersom: een gewone stijl met alleen Vandaag van Helder.
  await kies("vandaag", "helder"); await zet("thema", { skin: "strak" }); await page.reload(); await expect(page.locator("#app")).toBeVisible(); await expect(page.locator("#balkNieuw")).toHaveCount(0); await naar(page, "#vandaag"); await expect(lucht(page).locator("h3")).toHaveText("Over 1 uur");
  await kies("vandaag", ""); await naar(page, "#vandaag"); await expect(lucht(page)).toHaveCount(0); await expect(page.locator('#tab-vandaag > [data-blok="taken"]')).toBeVisible();
});

test.describe("op een breed scherm", () => {
  test.use({ viewport: { width: 1640, height: 900 }, hasTouch: false, isMobile: false });
  test("Vandaag in kolommen, je dag naast je mail, en smaller maken gaat over in de telefoon", async ({ page }) => {
    await openOp(page, "vandaag"); await expect(page.locator("#tab-vandaag .op-kolom")).toHaveCount(2); await expect(page.locator("#balkNieuw")).toBeVisible(); await expect(page.locator(".op-la")).toHaveCount(0);
    await naar(page, "#mail"); const naast = page.locator("#mailNaast"); await expect(naast.locator(".tl-blok")).toHaveCount(3); await page.setViewportSize({ width: 1300, height: 900 }); await expect(naast).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 }); await naar(page, "#vandaag"); await expect(page.locator(".op-la")).toBeVisible(); await expect(lucht(page).locator("h3")).toHaveText("Over 1 uur");
  });
});

/** De zon geeft een gloed die geen enkele kleur in de opmaak laat zien, dus gemeten aan de punten die er echt achter staan. */
for (const [soort, colorScheme] of [["licht", "light"], ["donker", "dark"]] as const) test.describe(soort, () => {
  test.use({ colorScheme });
  test("de letters op de lucht zijn te lezen, ook vlak bij de zon", async ({ page }) => {
    const slecht: string[] = []; await page.emulateMedia({ reducedMotion: "reduce", colorScheme }); await openOp(page, "vandaag");
    for (const uur of [7.5, 8.4, 9, 10.4, 12, 14, 15.75, 16.5, 17.25, 18, 21]) {
      await page.clock.setFixedTime(om(0, uur)); await naar(page, "#mail"); await naar(page, "#vandaag"); await expect(page.locator(".lucht-tekst")).toBeVisible(); await page.waitForTimeout(150);
      slecht.push(...(await slechtOpDePunten(page, "#schermTitel, #dagTitel, .lucht-tekst")).map((x) => `${uur} uur: ${x}`));
    }
    expect(slecht).toEqual([]);
  });
});
