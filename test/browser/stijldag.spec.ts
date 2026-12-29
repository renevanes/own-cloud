/** Focus, Lucht en Blokken: elk zijn eigen indeling, met dezelfde stukken anders neergezet. Klopt wat er staat, past het op één scherm en is alles te lezen? */
import { test, expect, type Page } from "@playwright/test";
import { slechtOpDePunten } from "../helpers/opdepunten.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
import { naar, openOp } from "./toestel.js";
import { om, werkdag } from "./werkdag.js";

let dag: Awaited<ReturnType<typeof werkdag>>; const fouten: string[] = [];
const stuk = (page: Page, naam: string) => page.locator(`.opbouw [data-stuk=${naam}]`), laat = async (page: Page, uur: number) => { await page.clock.setFixedTime(om(0, uur)); await naar(page, "#mail"); await naar(page, "#vandaag"); };
const schuift = (page: Page) => page.evaluate(() => { const v = document.querySelector("#tab-vandaag")!; return v.scrollHeight - v.clientHeight; });
const beginMet = (skin: string) => test.beforeEach(async ({ request, page }) => { fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); dag = await werkdag(request, page, skin); });
test.afterEach(() => expect(fouten).toEqual([]));
// Zonder binnenschuiven: hier wordt gemeten waar iets staat, en op een drukke machine is het dan nog onderweg.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light", contextOptions: { reducedMotion: "reduce" } });

test.describe("Focus", () => {
  beginMet("focus");
  test("je dag in één zin die meeloopt, en een tik opent de afspraak", async ({ page }) => {
    await openOp(page, "vandaag"); const zin = stuk(page, "zin"); await expect(zin).toContainText("Om 11:00 Offerte De Vries. Daarna ben je vrij tot 15:00."); await expect(stuk(page, "dagbalk")).toBeVisible(); expect(await schuift(page)).toBeLessThanOrEqual(1);
    await laat(page, 11.5); await expect(zin).toContainText("Offerte De Vries tot 12:00. Daarna ben je vrij tot 15:00."); await laat(page, 13); await expect(zin).toContainText("Je bent vrij tot 15:00. Dan Kwartaalcijfers."); await laat(page, 20); await expect(zin).toContainText("Je dag zit erop. Morgen om 09:00 Tandarts.");
    await zin.getByRole("button").click(); await expect(page.locator("#eventDlg [name=title]")).toHaveValue("Tandarts");
  });

  test("is donker uit zichzelf, tot iemand zelf licht of donker kiest", async ({ page }) => {
    const soort = () => page.evaluate(() => { const [r, g, b] = getComputedStyle(document.querySelector("#app")!).color.match(/[\d.]+/g)!.map(Number); return r + g + b > 384 || r + g + b < 3 ? "donker" : "licht"; });
    await openOp(page, "vandaag"); await expect(page.locator("html")).toHaveAttribute("data-thema", "donker"); expect(await soort()).toBe("donker"); await page.reload(); await expect(page.locator("html")).toHaveAttribute("data-thema", "donker");
    await page.evaluate(() => localStorage.setItem("eigen-weergave", JSON.stringify({ thema: "licht" }))); await page.reload(); await expect(page.locator("html")).toHaveAttribute("data-thema", "licht"); await expect(stuk(page, "zin")).toBeVisible();
    await page.evaluate(() => localStorage.removeItem("eigen-weergave")); await dag.zet("thema", { skin: "blokken" }); await page.reload(); await expect(page.locator("html")).toHaveAttribute("data-skin", "blokken"); await expect(page.locator("html")).not.toHaveAttribute("data-thema", "donker");
  });

  test("één veld om te zoeken en te doen: wat Enter doet staat bovenaan", async ({ page }) => {
    await openOp(page, "vandaag"); await expect(page.locator(".tabs")).toBeVisible(); const dlg = page.locator("#doeDlg"), veld = dlg.locator("input"), eerste = dlg.locator("[data-i='0']");
    await page.locator("#doeBalk").click(); await expect(veld).toBeFocused(); await expect(dlg.locator("[data-i]")).not.toHaveCount(0);
    // Met een tijd erin wordt het een afspraak, en die staat er na Enter.
    await veld.fill("morgen 15 uur kapper"); await expect(eerste).toContainText(/Afspraak: kapper/i); await expect(eerste).toHaveClass(/nu/); await veld.press("Enter"); await expect(dlg).toBeHidden(); await vensterDicht(page);
    await expect.poll(async () => (await (await page.request.get(`/api/events?from=${om(1, 0)}&to=${om(2, 0)}`, { headers: dag.kop })).json()).map((e: { title: string }) => e.title.toLowerCase())).toContain("kapper");
    // Zonder tijd zoekt hij eerst: Enter opent wat er gevonden is en voegt niets toe.
    await page.locator("#doeBalk").click(); await veld.fill("fase 2"); await expect(eerste).toContainText("Offerte fase 2"); await veld.press("Enter"); await expect(page.locator(".bericht-onder")).toBeVisible(); await expect(dlg).toBeHidden(); await vensterDicht(page);
    expect((await (await page.request.get("/api/taken", { headers: dag.kop })).json()).taken?.some((t: { titel: string }) => /fase 2/.test(t.titel)) ?? false).toBe(false);
    // Terug sluit eerst het venster.
    await naar(page, "#vandaag"); await page.locator("#doeBalk").click(); await expect(veld).toBeFocused(); await page.goBack(); await expect(dlg).toBeHidden(); await expect(page).toHaveURL(/#vandaag$/);
  });

  test("onder een mail: klaar, later, inplannen en antwoord onder je duim", async ({ page }) => {
    await openOp(page, "mail"); await page.locator(".messages li[data-id]", { hasText: "Marit" }).click(); const rij = page.locator(".bericht-onder .ac-rij"); await expect(rij.locator("button")).toHaveCount(4); const plek = (await rij.boundingBox())!; expect(plek.y + plek.height).toBeGreaterThan(790);
    await rij.locator("[data-plan]").click(); await expect(page.locator("#eventDlg [name=title]")).toHaveValue("Offerte fase 2"); await page.keyboard.press("Escape"); await vensterDicht(page);
    await rij.locator("[data-act=reply]").click(); await expect(page.locator("#composeForm [name=subject]")).toHaveValue(/Offerte fase 2/);
  });
});

test.describe("Lucht", () => {
  beginMet("lucht");
  test("één kaart voor wat er straks komt, twee cijfers en een balk die los staat", async ({ page }) => {
    await openOp(page, "vandaag"); await expect(stuk(page, "groet")).toContainText("Goedemorgen"); const kaart = stuk(page, "straks"); await expect(kaart).toContainText("Offerte De Vries"); await expect(kaart).toContainText("11:00 tot 12:00"); await expect(kaart.locator("a.btn")).toHaveAttribute("href", /openstreetmap\.org.*Handelskade/);
    await expect(stuk(page, "postgetal").locator(".tg-getal")).toHaveText("2"); await expect(stuk(page, "takengetal").locator(".tg-getal")).toHaveText("2"); await expect(stuk(page, "takengetal")).toContainText("1 is te laat"); await expect(stuk(page, "later")).toContainText("Kwartaalcijfers"); expect(await schuift(page)).toBeLessThanOrEqual(1);
    const balk = (await page.locator(".tabs").boundingBox())!; expect(balk.x).toBeGreaterThan(6); expect(balk.y + balk.height).toBeLessThan(842); await stuk(page, "postgetal").locator(".tegelknop").click(); await expect(page).toHaveURL(/#mail/);
    await laat(page, 13); await expect(stuk(page, "groet")).toContainText("Goedemiddag"); await laat(page, 20); await expect(kaart).toContainText("Vandaag klaar"); await expect(kaart).toContainText("Morgen om 09:00"); await expect(kaart.locator("a.btn")).toHaveCount(0);
  });
});

test.describe("Blokken", () => {
  beginMet("blokken");
  test("vlakken met cijfers, je vrije tijd vastzetten, en de vraag die eerst komt boven je mail", async ({ page }) => {
    await openOp(page, "vandaag"); await expect(stuk(page, "straks")).toContainText("Offerte De Vries"); await expect(stuk(page, "vrij")).toContainText("10:15 tot 11:00"); await expect(stuk(page, "daarna")).toContainText("Kwartaalcijfers"); await expect(stuk(page, "uren").locator(".tg-getal")).toHaveText("4,5");
    const [links, rechts] = [(await stuk(page, "postgetal").boundingBox())!, (await stuk(page, "takengetal").boundingBox())!]; expect(Math.abs(links.y - rechts.y)).toBeLessThan(2); expect(rechts.x).toBeGreaterThan(links.x + links.width); expect(await schuift(page)).toBeLessThanOrEqual(1);
    await stuk(page, "vrij").getByRole("button", { name: "Plan focus" }).click(); await expect(page.locator("#eventDlg [name=title]")).toHaveValue("Focustijd"); await page.locator("#eventDlg button.primary").last().click(); await expect(page.locator("#eventDlg")).toBeHidden(); await vensterDicht(page);
    await expect(stuk(page, "vrij")).toContainText("12:00 tot 15:00"); await expect(stuk(page, "straks")).toContainText("Focustijd"); await expect(stuk(page, "daarna")).toContainText("Offerte De Vries");
    await naar(page, "#mail"); const eerst = page.locator("#mailBoven"); await expect(eerst).toContainText("Marit de Boer"); await expect(eerst.locator(".ee-vraag")).toContainText("12 februari"); await eerst.getByRole("button", { name: "Hoeft niet" }).click(); await expect(eerst.locator(".ee-vraag")).toBeHidden();
  });
});

for (const [naam, breed, hoog] of [["een kleine telefoon", 360, 640], ["een liggende telefoon", 780, 360]] as const) test.describe(naam, () => {
  test.use({ viewport: { width: breed, height: hoog } }); beginMet("focus");
  test(`alles is te bereiken op ${naam}`, async ({ page }) => {
    await openOp(page, "vandaag");
    for (const skin of ["focus", "lucht", "blokken", "helder"]) {
      await dag.zet("thema", { skin }); await page.reload(); await expect(page.locator(".opbouw")).toBeVisible(); await expect(page.locator("html")).toHaveAttribute("data-skin", skin);
      const mist = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".opbouw .stuk:not([hidden])")].filter((s) => s.offsetHeight > 4 && s.checkVisibility({ visibilityProperty: true })).flatMap((s) => { s.scrollIntoView({ block: "center" }); const r = s.getBoundingClientRect(), el = document.elementFromPoint(r.x + r.width / 2, (Math.max(0, r.y) + Math.min(innerHeight, r.bottom)) / 2); return el && s.contains(el) ? [] : [`${s.dataset.stuk} ligt onder ${el?.className || el?.id}`]; }));
      expect(mist, skin).toEqual([]);
    }
  });
});

test.describe("op een breed scherm", () => {
  test.use({ viewport: { width: 1640, height: 900 }, hasTouch: false, isMobile: false }); beginMet("blokken");
  test("Blokken heeft de knoppen bovenaan, Focus het zoekveld onder Ctrl+K", async ({ page }) => {
    await openOp(page, "vandaag"); const balk = (await page.locator("#app > .topbar").boundingBox())!, blad = (await page.locator("#tab-vandaag").boundingBox())!; expect(balk.width).toBeGreaterThan(1500); expect(balk.height).toBeLessThan(90); expect(blad.y).toBeGreaterThanOrEqual(balk.y + balk.height - 1); expect(blad.width).toBeGreaterThan(1500);
    await expect(page.locator(".op-kolom")).toHaveCount(3); await naar(page, "#mail"); await expect(page.locator("#mailBoven .ee-vraag")).toBeVisible(); await expect(page.locator("#mailNaast [data-stuk=programma]")).toBeVisible();
    await dag.zet("thema", { skin: "focus" }); await page.reload(); await expect(page.locator("#doeBalk")).toBeVisible(); await page.keyboard.press("Control+k"); const dlg = page.locator("#doeDlg"); await expect(dlg.locator("input")).toBeFocused();
    const n = await dlg.locator("[data-i]").count(); await page.keyboard.press("ArrowUp"); await expect(dlg.locator(`[data-i='${n - 1}']`)).toHaveClass(/nu/); await page.keyboard.press("Escape"); await expect(dlg).toBeHidden(); await vensterDicht(page);
    // Een stijl zonder die balk: dan opent dezelfde toets gewoon Zoeken.
    await dag.zet("thema", { skin: "lucht" }); await page.reload(); await expect(page.locator("#mailNaast [data-stuk=programma]")).toBeVisible(); await expect(page.locator("#doeBalk")).toHaveCount(0); await page.keyboard.press("Control+k"); await expect(page.locator("#zoekQ")).toBeFocused();
  });
});

/** Wat er op een gloed, een lucht of een half doorzichtig vlak staat, gemeten aan de punten erachter. */
for (const skin of ["focus", "lucht", "blokken"]) for (const [soort, thema] of [["licht", "licht"], ["donker", "donker"]] as const) test.describe(`${skin}, ${soort}`, () => {
  beginMet(skin);
  test(`alles is te lezen: ${skin}, ${soort}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("eigen-weergave", JSON.stringify({ thema: t })), thema); const slecht: string[] = []; await page.emulateMedia({ reducedMotion: "reduce" }); await openOp(page, "vandaag"); await expect(page.locator("html")).toHaveAttribute("data-skin", skin); await page.reload(); await expect(page.locator(".opbouw")).toBeVisible(); // na het inloggen komt de stijl er net iets later bij
    for (const uur of [6.5, 9.5, 11.5, 15.5, 17.5, 21]) { await laat(page, uur); await expect(page.locator(".opbouw .stuk").first()).toBeVisible(); await page.waitForTimeout(150); slecht.push(...(await slechtOpDePunten(page, "body")).map((x) => `${uur} uur, vandaag: ${x}`)); }
    for (const scherm of ["mail", "agenda", "taken", "meer", "instellingen"]) { await naar(page, `#${scherm}`); await page.waitForTimeout(300); slecht.push(...(await slechtOpDePunten(page, "body")).map((x) => `${scherm}: ${x}`)); }
    await naar(page, "#mail"); await page.locator(".messages li[data-id]", { hasText: "Marit" }).click(); await expect(page.locator(".bericht-onder")).toBeVisible(); await page.waitForTimeout(250); slecht.push(...(await slechtOpDePunten(page, "body")).map((x) => `een mail: ${x}`));
    expect(slecht).toEqual([]);
  });
});
