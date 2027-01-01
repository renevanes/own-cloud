/** Meer is je appstore: openen wat je hebt, erbij zetten wat er nog kan. Instellingen staat er los van (web/features/meer.js en menu.js). */
import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";

const fouten: string[] = []; let kop: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.setViewportSize({ width: 390, height: 780 }); await inloggen(page, "owner", "browser-test-password");
});
test.afterEach(() => { expect(fouten).toEqual([]); });

async function inloggen(page: Page, user: string, password: string) {
  await page.goto("/"); await page.evaluate(async (w) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(w) }); if (!r.ok) throw new Error(await r.text()); }, { user, password });
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
}
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const balk = (page: Page) => page.locator(".tabs button:visible").evaluateAll((l) => l.map((b) => (b as HTMLElement).dataset.tab));
const tegels = (page: Page) => page.locator("#meerList .menu-apps"), winkel = (page: Page, id: string) => page.locator(`#meerList .winkel [data-id="${id}"]`);

test("een app opzoeken, toevoegen, openen, en weer weghalen zonder iets kwijt te raken", async ({ page }) => {
  await page.locator('.tabs [data-tab="meer"]').click(); await expect(page.locator("#schermTitel")).toHaveText("Meer");
  // Geen instellingen tussen je apps.
  await expect(tegels(page).locator('a[href="#mail"]')).toBeVisible(); await expect(page.locator('#meerList .menu-apps a[href^="#instellingen"]')).toHaveCount(0);
  await expect(tegels(page).locator('a[href="#deel/later-lezen"]')).toHaveCount(0);
  await page.locator("#meerZoek").fill("later lezen"); await winkel(page, "later-lezen").locator("a").first().click();
  const app = page.locator("#meerApp"); await expect(page).toHaveURL(/#meer\/later-lezen$/); await expect(app.locator("h2")).toHaveText("Later lezen"); await app.locator("details.fold summary").click(); await expect(app.locator(".app-kan li").first()).toBeVisible();
  await app.getByRole("button", { name: "Toevoegen" }).click(); await expect(app.locator(".app-doe a.primary")).toBeFocused(); await app.locator(".app-doe a.primary").click(); await expect(page.locator('#tab-deel [data-deel="later-lezen"]')).toBeVisible();
  // Lang indrukken op een app opent zijn pagina; weghalen kan meteen terug.
  await naar(page, "meer"); await page.locator("#meerZoek").fill(""); await tegels(page).locator('a[href="#deel/later-lezen"]').dispatchEvent("contextmenu");
  await app.locator("[data-weg]").click(); await expect(app.locator("[data-erbij]")).toBeVisible(); await expect(page.locator("#melding")).toContainText("Later lezen is weggehaald");
  await page.locator("#melding button").click(); await expect(app.locator("[data-weg]")).toBeVisible();
});

test("de winkel licht een paar apps uit, en op de pagina van een app zie je hoe hij eruitziet", async ({ page }) => {
  await naar(page, "meer/winkel"); const car = page.locator(".app-carrousel"); await expect(car).toBeVisible(); await expect(car.locator(".app-kaart").first()).toBeVisible();
  await expect(car.locator(".app-kaart .app-plaat .tegel").first()).toBeVisible(); await expect(car.locator(".app-kaart img")).toHaveCount(0);
  const eersteStip = await car.locator(".app-stippen [aria-selected=true]").getAttribute("aria-label"); await car.getByRole("button", { name: "Volgende" }).click();
  await expect.poll(async () => car.locator(".app-stippen [aria-selected=true]").getAttribute("aria-label")).not.toBe(eersteStip);
  await car.locator(".app-kaart .app-plaat").first().click(); const kijk = page.locator("#appBeeldDlg"); await expect(kijk).toBeVisible(); await expect(kijk.locator("img")).toHaveJSProperty("naturalWidth", 585);
  await kijk.getByRole("button", { name: "Hele scherm" }).click(); await expect.poll(() => page.evaluate(() => !!document.fullscreenElement || document.querySelector("#appBeeldDlg")?.matches(":modal"))).toBe(true);
  await kijk.getByRole("button", { name: "Sluiten" }).click(); await expect(kijk).toBeHidden(); await vensterDicht(page);
  await car.locator(".app-kaart a").first().click(); await expect(page.locator("#meerApp h2")).toBeVisible();
  await expect(page.locator("#meerApp .app-plaat-groot .tegel")).toBeVisible(); await expect(page.locator("#meerApp .app-beelden")).toHaveCount(0);
  await page.locator("#meerApp [data-beelden]").click(); await expect(page.locator("#meerApp .app-beelden img").first()).toBeVisible(); await expect(page.locator("#meerApp .app-beelden img").first()).toHaveJSProperty("naturalWidth", 585);
  await page.locator("#meerApp .app-beeld").first().click(); await expect(kijk).toBeVisible(); await kijk.getByRole("button", { name: "Sluiten" }).click(); await expect(kijk).toBeHidden(); await vensterDicht(page);
  await page.setViewportSize({ width: 1280, height: 800 }); await naar(page, "meer/winkel"); await expect(page.locator(".app-carrousel .app-kaart .app-plaat").first()).toBeVisible();
  await naar(page, "meer/later-lezen"); await page.locator("#meerApp [data-beelden]").click(); await expect(page.locator("#meerApp .app-beelden img")).toHaveCount(2); await expect(page.locator("#meerApp .app-beelden img").nth(1)).toBeVisible();
});

test("een app in de balk zetten vanaf zijn pagina, ook als de balk vol is", async ({ page }) => {
  await naar(page, "meer/taken"); const knop = page.locator('#meerApp [data-wat="balk"]'); await expect(knop).not.toBeChecked(); await knop.click();
  // Vol: je kiest welke knop ervoor weggaat. Toch niet, dan blijft alles zoals het was.
  const dlg = page.locator("#indelingDlg"); await expect(dlg.locator("[data-ruil]")).toHaveCount(5); await dlg.locator("[data-sluit]").click(); await expect(knop).not.toBeChecked(); expect(await balk(page)).not.toContain("taken");
  await knop.click(); await dlg.locator('[data-ruil="fotos"]').click(); await expect(knop).toBeChecked(); await expect.poll(() => balk(page)).toEqual(["vandaag", "mail", "agenda", "taken", "bestanden", "meer"]);
  await knop.click(); await expect(knop).not.toBeChecked(); await expect.poll(() => balk(page)).toEqual(["vandaag", "mail", "agenda", "bestanden", "meer"]);
});

test("Instellingen zit achter het tandwiel, ook op de computer, en oude adressen werken nog", async ({ page }) => {
  await naar(page, "vandaag"); await page.locator("#kopTandwiel").click(); await expect(page.locator("#schermTitel")).toHaveText("Instellingen"); await expect(page.locator("#beginList")).toContainText("Mijn cloud"); await expect(page.locator('#beginList a[href="#taken"]')).toHaveCount(0);
  for (const [oud, nieuw] of [["instellingen/meer", "instellingen"], ["instellingen/voorkeuren", "instellingen"], ["instellingen/uitbreidingen", "meer"], ["instellingen/apps", "meer/anderen"], ["deel/pdf", "meer/pdf"], ["thuis", "meer/thuis"]]) { await naar(page, oud!); await expect.poll(() => page.evaluate(() => location.hash), oud).toBe(`#${nieuw}`); }
  await page.setViewportSize({ width: 1280, height: 800 }); await naar(page, "vandaag"); expect((await balk(page)).at(-1)).toBe("meer");
  await page.locator("#kopTandwiel").click(); await expect(page.locator("#kopTandwiel")).toHaveAttribute("aria-current", "page"); await expect(page.locator(".tabs .active:visible")).toHaveCount(0); await expect(page.locator("#beginList")).toBeVisible();
});

test("iemand anders in de cloud ziet alleen wat de eigenaar aanbiedt", async ({ page, browser, request }) => {
  expect((await request.post("/api/users", { headers: kop, data: { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false } })).ok()).toBeTruthy();
  await naar(page, "meer/pdf"); await page.locator("#meerApp [data-erbij]").click(); const anderen = page.locator('#meerApp [data-wat="anderen"]'); await expect(anderen).toBeChecked();
  const c = await browser.newContext({ viewport: { width: 390, height: 780 } }), sanne = await c.newPage(); sanne.on("pageerror", (e) => fouten.push(e.message)); await inloggen(sanne, "sanne", "sanne-password");
  await naar(sanne, "meer"); await expect(tegels(sanne).locator('a[href="#deel/pdf"]')).toBeVisible();
  await naar(sanne, "meer/pdf"); await sanne.locator("#meerApp [data-weg]").click(); await expect(sanne.locator("#meerApp [data-erbij]")).toBeVisible(); await expect(sanne.locator('[data-wat="anderen"]')).toHaveCount(0);
  await anderen.click(); await expect(anderen).not.toBeChecked(); await expect(page.locator("#meerApp [data-weg]")).toBeVisible(); // voor de eigenaar zelf blijft hij
  await naar(sanne, "meer"); await sanne.reload(); await naar(sanne, "meer/pdf"); await expect(sanne.locator("#meerApp")).toContainText("Deze app is er niet in jouw cloud");
  await c.close();
});
