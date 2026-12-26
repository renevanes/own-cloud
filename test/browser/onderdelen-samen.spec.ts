/** Onderdelen die elkaar raken: foto's, omgevingen, de huisstijl, importeren en werken zonder verbinding. */
import { ADRES } from "./adres.js";
import { test, expect, type Page } from "@playwright/test";
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const inloggen = async (page: Page) => { await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const begin = async (request: any) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  return { headers, lijst: (await (await request.post("/api/omgevingen/begin", { headers, data: {} })).json()).lijst };
};

test("zonder verbinding komen je foto's terug na het wisselen van omgeving, en blijven je eigen kleuren staan", async ({ page, request, context }) => {
  const { headers, lijst: [prive, werk] } = await begin(request); await request.post("/__test/faces");
  await request.put("/api/huisstijl", { headers, data: { naam: "Bakkerij", kleur: "#6741d9" } });
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await inloggen(page);
  const kleur = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()), paars = await kleur();
  await naar(page, "fotos"); await expect(page.locator("#photoGrid .ph")).toHaveCount(3);
  await expect.poll(() => page.evaluate(async () => { for (const n of await caches.keys()) if (n.startsWith("eigen-private-") && (await (await caches.open(n)).keys()).some((k) => /\/api\/photos\?limit=150$/.test(k.url))) return true; return false; }), { timeout: 20_000 }).toBe(true);
  await context.setOffline(true); await page.reload(); await expect(page.locator("#photoGrid .ph")).toHaveCount(3); expect(await kleur()).toBe(paars);
  const kies = async (naam: string) => { await page.locator("[data-omgeving-knop]:visible").click(); await page.locator("dialog[open]").getByRole("button", { name: naam, exact: true }).click(); };
  await kies(werk.naam); await expect(page.locator("#photoGrid .ph")).toHaveCount(0); await kies(prive.naam); await expect(page.locator("#photoGrid .ph")).toHaveCount(3);
});

test("de terugknop van de browser sluit ook de foto", async ({ page, request }) => {
  await request.post("/__test/reset"); await request.post("/__test/faces"); await inloggen(page); await naar(page, "vandaag"); await naar(page, "fotos");
  await page.locator("#photoGrid .ph").first().click(); await expect(page.locator("#photoDlg")).toBeVisible();
  await page.goBack(); await expect(page.locator("#photoDlg")).toBeHidden(); await expect(page.locator("#tab-vandaag")).toBeVisible();
});

test("een nieuwe lijst komt in de omgeving die open staat, en bij importeren kies je er een", async ({ page, request }) => {
  const { headers, lijst: [, werk] } = await begin(request); await page.setViewportSize({ width: 390, height: 780 }); await inloggen(page);
  await page.locator(".bovenbalk .omg-knop").click(); await page.locator("dialog[open]").getByRole("button", { name: werk.naam, exact: true }).click();
  await naar(page, "taken"); await page.locator("#taskListNew").click(); await page.locator("dialog[open] input[name=naam]").fill("Offertes"); await page.locator("dialog[open] form button.primary").click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  const { dingen } = await (await request.get("/api/omgevingen", { headers })).json(); expect(dingen.takenlijst.find((l: any) => l.naam === "Offertes").omgeving).toBe(werk.id);
  await naar(page, "instellingen/importeren"); await expect(page.locator("#importOmgeving select")).toHaveValue(String(werk.id));
  await expect(page.locator(".bovenbalk .omg-knop")).toBeHidden();
});
