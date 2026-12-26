/** Je cloud ligt eruit (de webserver geeft een kale 502, of er komt niets): de app opent dan met wat er op het toestel staat. */
import { test, expect, type Page } from "@playwright/test";
let auth: Record<string, string>;
const storing = (page: Page, soort: "" | "fout" | "stil") => page.request.post("/__test/storing", { data: { soort } });
const vandaag = (uur: number) => new Date(new Date().setHours(uur, 0, 0, 0)).getTime();
test.beforeEach(async ({ request, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.post("/api/taken", { headers: auth, data: { titel: "Band plakken" } });
  await request.post("/api/notities", { headers: auth, data: { titel: "Kluiscode", tekst: "links 3" } });
  await request.post("/api/events", { headers: auth, data: { title: "Tandarts", start: vandaag(12), end: vandaag(23) + 59 * 60_000 } });
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
});
test.afterEach(async ({ page }) => { await storing(page, ""); });
async function inloggen(page: Page) {
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
}
/** Wacht tot de app klaar heeft gezet wat je zonder verbinding nodig hebt; van deze proef komt de mail het laatst. */
const klaar = (page: Page) => expect.poll(() => page.evaluate(async () => {
  for (const naam of await caches.keys()) if (naam.startsWith("eigen-private-") && (await (await caches.open(naam)).keys()).some((k) => /\/api\/mail\/messages\/\d+$/.test(k.url))) return true;
  return false;
}), { timeout: 15_000 }).toBe(true);

for (const soort of ["fout", "stil"] as const) test(`de app opent bij een storing (${soort}) met alles wat klaarstond, en herstelt vanzelf`, async ({ page }) => {
  test.setTimeout(90_000);
  await inloggen(page); await klaar(page); await storing(page, soort);
  await page.goto("/#agenda"); await page.reload();
  // Deze schermen zijn nog nooit geopend.
  await expect(page.locator("#app")).toBeVisible({ timeout: 30_000 }); await expect(page.locator("#tab-agenda")).toContainText("Tandarts", { timeout: 20_000 });
  await expect(page.locator("#offlineBanner")).toContainText("Je cloud is nu niet bereikbaar");
  await page.locator('[data-tab="taken"]').first().click(); await expect(page.locator("#taskList")).toContainText("Band plakken", { timeout: 15_000 });
  await page.evaluate(() => { location.hash = "notities"; }); await page.locator("#noteList [data-id]").click({ timeout: 15_000 }); await expect(page.locator("#noteText")).toHaveValue("links 3", { timeout: 15_000 });
  await page.evaluate(() => { location.hash = "mail"; }); await expect(page.locator("#messages")).toContainText("Header safety", { timeout: 15_000 });
  await storing(page, ""); await expect(page.locator("#offlineBanner")).toBeHidden({ timeout: 30_000 });
});

test("een wijziging tijdens een storing wacht op het toestel en komt daarna één keer aan", async ({ page, request }) => {
  await inloggen(page); await klaar(page); await storing(page, "fout");
  await page.evaluate(() => { location.hash = "contacten"; }); await page.locator("#contactForm input[name=name]").fill("Storing Stien"); await page.locator("#contactForm button.primary").click();
  await expect(page.locator("#contactMessage")).toContainText("wachtrij");
  await storing(page, ""); await page.evaluate(() => { location.hash = "instellingen/offline"; }); await page.locator("#syncOffline").click();
  await expect.poll(async () => (await (await request.get("/api/contacts", { headers: auth })).json()).map((c: any) => c.name)).toEqual(["Storing Stien"]);
});

test("staat er niets op het toestel, dan zegt de app dat en gaat hij vanzelf verder als je cloud er weer is", async ({ page }) => {
  await inloggen(page); await klaar(page);
  await page.evaluate(async () => { for (const n of await caches.keys()) if (n.startsWith("eigen-private-")) await caches.delete(n); });
  await storing(page, "fout"); await page.reload();
  await expect(page.locator("#loginError")).toContainText("Je cloud is nu niet bereikbaar"); await expect(page.locator("#app")).toBeHidden();
  await storing(page, ""); await expect(page.locator("#app")).toBeVisible({ timeout: 20_000 });
});

test("uitzetten blijft uit, en uitloggen wist alles", async ({ page }) => {
  await inloggen(page); await klaar(page); page.on("dialog", (d) => d.accept());
  const bewaard = () => page.evaluate(async () => (await caches.keys()).filter((n) => n.startsWith("eigen-private-")).length);
  await page.evaluate(() => { location.hash = "instellingen/offline"; }); await page.locator("#clearOffline").click(); await expect.poll(bewaard).toBe(0);
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); await expect(page.locator("#offlineForm input[name=mail]")).not.toBeChecked(); expect(await bewaard()).toBe(0);
  await page.locator("#offlineForm input[name=mail]").check(); await page.locator("#offlineForm button.primary").click(); await expect.poll(bewaard).toBeGreaterThan(0);
  await page.locator("#logout").click(); await expect(page.locator("#login")).toBeVisible(); expect(await bewaard()).toBe(0);
});
