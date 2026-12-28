/** Instellingen zoeken: het resultaat brengt je naar de goede plek, open geklapt en aangewezen; en de lijst klopt met de schermen. */
import { test, expect, type Page } from "@playwright/test";
import { schermVan } from "../../web/shared/binnen.js";

let hoofd: Record<string, string>;
test.beforeEach(async ({ request, page }) => {
  hoofd = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
const zoek = async (page: Page, q: string) => { await page.evaluate(() => { location.hash = "#zoeken"; }); await page.locator("#zoekQ").fill(q); };
const instelling = (page: Page, tekst: string) => page.locator("#zoekLijst [data-soort=instellingen]", { hasText: tekst }).first();
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };

for (const [naam, maat] of [["telefoon", { width: 390, height: 780 }], ["computer", { width: 1280, height: 800 }]] as const) test(`${naam}: een instelling zoeken en er meteen staan`, async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize(maat);
  await zoek(page, "stille uren"); await expect(page.locator("#zoekLijst h3").first()).toHaveText(/In de app/); await foto(page, `inst-zoek-${naam}`);
  await instelling(page, "Stille uren").click();
  const plek = page.locator(".aangewezen"); await expect(plek).toBeVisible(); await expect(plek).toContainText("Stille uren"); await expect(plek).toBeInViewport(); await foto(page, `inst-plek-${naam}`);
  await expect(page).toHaveURL(/#instellingen\/meldingen$/); await expect(plek).toHaveCount(0, { timeout: 5000 });
  await page.goBack(); await expect(page.locator("#zoekQ")).toHaveValue("stille uren");
  await zoek(page, "taal"); await instelling(page, "Taal").click(); await expect(plek).toContainText("Taal"); await expect(plek).toBeInViewport();
  // Een onderwerp van Compliance staat op de server en niet in de code van het scherm.
  await zoek(page, "register van verwerkingen"); await instelling(page, "Register van verwerkingen").click(); await expect(page.locator(".aangewezen[data-onderwerp=privacy]")).toBeInViewport();
  expect(errors).toEqual([]);
});

test("elke kop onder Instellingen staat in de lijst", async ({ page, request }) => {
  test.setTimeout(180_000);
  const secties = await page.locator("[data-sec]").evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLElement).dataset.sec!))]);
  // Bij Gezondheid komen de groepen van de server (gemeten standen), dat zijn geen instellingen.
  const mis: string[] = [];
  for (const s of secties.filter((x) => x !== "gezondheid")) {
    await page.evaluate((h) => { location.hash = `#instellingen/${h}`; }, s); await page.waitForTimeout(400);
    const koppen = await page.locator("#tab-instellingen .settings-sec:not([hidden]) :is(h3, legend)").evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent && !e.closest("[hidden]")).map((e) => [...e.childNodes].filter((n) => (n as HTMLElement).className !== "fold-state").map((n) => n.textContent).join("").replace(/\s+/g, " ").trim()).filter((t) => /\p{L}{3}/u.test(t)));
    for (const k of new Set(koppen)) {
      const r = (await (await request.get(`/api/zoeken?q=${encodeURIComponent(k.slice(0, 80))}&soort=instellingen&aantal=60`, { headers: hoofd })).json()).groepen[0]?.items ?? [];
      if (!r.some((i: any) => schermVan(i.naar.replace("#instellingen/", "")) === schermVan(s))) mis.push(`${s}: ${k}`);
    }
  }
  expect(mis).toEqual([]);
});
