/** Toestellen: afsluiten vanaf een ander toestel, en wat er dan met de browser gebeurt die dicht ging. */
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { bewaard, klaargezet, naar, past } from "./toestel.js";
import { volgLaden } from "../helpers/kaders.js";

const inloggen = async (page: Page, user: string, password: string) => {
  await page.goto("/"); const wie = page.locator("#loginUser"); if (user !== "owner") await expect(wie).toBeVisible(); if (await wie.isVisible()) await wie.fill(user); // het veld komt pas als de cloud zei dat er meer mensen zijn
  await page.locator("#password").fill(password); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
};
const ander = async (browser: Browser, opties = {}) => { const page = await (await browser.newContext({ baseURL: ADRES, locale: "nl-NL", timezoneId: "Europe/Amsterdam", ...opties })).newPage(); await page.addInitScript(volgLaden); return page; };
/** De proefserver begint met een inlog die van geen browser is; die telt hier niet mee. Hij gaat weg vóór er iemand inlogt: anders vraagt een pagina die nog laadt net iets met de inlog van daarvoor. */
const begin = async (request: APIRequestContext) => { const { token } = await (await request.post("/__test/reset")).json(); expect((await request.post("/api/logout", { headers: { authorization: `Bearer ${token}` } })).ok()).toBeTruthy(); };
const sec = (page: Page) => page.locator('[data-blok="toestellen"]'), ieders = (page: Page) => page.locator('.settings-sec[data-sec="ieders"]');
/** Een uitklapblok openen, ook als de lijst net opnieuw wordt getekend. */
const blok = (page: Page, naam: string) => expect(async () => { const d = sec(page).locator(`details[data-fold="${naam}"]`); if (!(await d.evaluate((e) => (e as HTMLDetailsElement).open, undefined, { timeout: 1000 }))) await d.locator("summary").click({ timeout: 1000 }); await page.waitForTimeout(150); expect(await d.evaluate((e) => (e as HTMLDetailsElement).open, undefined, { timeout: 1000 })).toBe(true); }).toPass({ timeout: 15_000 });

test("een ander toestel afsluiten: het wist zich en zegt wie het deed", async ({ page, browser, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await begin(request);
  await page.setViewportSize({ width: 390, height: 780 }); await page.addInitScript(volgLaden); await inloggen(page, "owner", "browser-test-password");
  const laptop = await ander(browser), fouten: string[] = []; laptop.on("pageerror", (e) => fouten.push(e.message)); await inloggen(laptop, "owner", "browser-test-password");
  // Op de laptop staat iets bewaard om zonder verbinding te openen, en er wacht nog een wijziging.
  await laptop.evaluate(async () => { localStorage.setItem("iets-van-mij", "1"); await (indexedDB.open("kluis", 1), null); });
  await expect.poll(async () => { await laptop.evaluate(() => navigator.serviceWorker.ready); return laptop.evaluate(() => !!navigator.serviceWorker.controller); }).toBe(true);
  await naar(laptop, "#instellingen/offline"); const off = laptop.locator('.settings-sec[data-sec="offline"]'); await off.locator("input[type=checkbox]").first().check(); await off.locator("button.primary").first().click();
  await expect.poll(async () => (await bewaard(laptop)).length).toBeGreaterThan(0);

  await naar(page, "#instellingen/toestellen"); await expect(sec(page)).toContainText("Dit apparaat"); const rij = sec(page).locator("[data-toestel]"); await expect(rij).toHaveCount(2); await past(page, "Toestellen");
  const laptopRij = rij.filter({ hasNotText: "Dit apparaat" }); await expect(laptopRij).toContainText("laatst gebruikt"); await laptopRij.click(); const dlg = page.locator("#toestelDlg");
  await dlg.locator("[name=naam]").fill("Laptop thuis"); await dlg.getByRole("button", { name: "Naam bewaren" }).click(); await expect(laptopRij).toContainText("Laptop thuis");
  await laptopRij.click(); await dlg.locator("[name=kwijt]").check(); await expect(dlg.locator("#toestelKwijt")).toBeVisible(); await past(page, "Toestel afsluiten"); await dlg.locator("[name=kwijt]").uncheck();
  await dlg.locator("[data-afsluiten]").click(); await expect(sec(page)).toContainText("Laptop thuis is afgesloten."); await blok(page, "Afgesloten"); await expect(sec(page)).toContainText("wordt gewist zodra het weer verbinding heeft");

  await naar(laptop, "#mail"); await laptop.reload(); await expect(laptop.locator("#loginDicht")).toContainText(/Dit apparaat is op \d+ \w+ afgesloten door /);
  expect(await bewaard(laptop)).toEqual([]); expect(await laptop.evaluate(async () => [localStorage.getItem("iets-van-mij"), (await indexedDB.databases()).some((d) => d.name === "kluis")])).toEqual([null, false]);
  expect((await laptop.context().cookies()).filter((c) => ["session", "toestel"].includes(c.name))).toEqual([]); await expect(laptop.locator("#app")).toBeHidden();
  await expect(sec(page)).toContainText("· gewist"); // de lijst loopt vanzelf mee
  // Opnieuw inloggen kan gewoon, en daarna is het bericht weg.
  await inloggen(laptop, "owner", "browser-test-password"); await laptop.context().clearCookies(); await laptop.reload(); await expect(laptop.locator("#loginForm")).toBeVisible(); await expect(laptop.locator("#loginDicht")).toBeHidden();
  await naar(page, "#instellingen/beveiliging"); await expect(page.locator("#mfaForm")).toBeVisible(); await expect(rij.first()).toBeHidden(); // de tweede stap open, en Toestellen op hetzelfde scherm dicht
  expect([...errors, ...fouten]).toEqual([]); await laptop.context().close();
});

test("de eigenaar en een ander: pas te zien als die ander het goed vindt", async ({ page, browser, request }) => {
  await begin(request); await page.setViewportSize({ width: 390, height: 780 }); await page.addInitScript(volgLaden); await inloggen(page, "owner", "browser-test-password");
  const namen = ["José", "Tim", ...Array.from({ length: 10 }, (_, i) => `Collega ${i + 1}`)];
  await page.evaluate(async (l) => { for (const [i, name] of l.entries()) await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ name, localpart: `lid${i}`, password: "wachtwoord-van-lid-1" }) }); }, namen);
  const jose = await ander(browser, { viewport: { width: 390, height: 780 } }); await inloggen(jose, "lid0", "wachtwoord-van-lid-1");

  await naar(page, "#instellingen/ieders"); await expect(ieders(page).locator("#toestelMensen li")).toHaveCount(10); await ieders(page).locator("[data-meer]").click(); await expect(ieders(page).locator("#toestelMensen li")).toHaveCount(12);
  await ieders(page).locator("#toestelZoek").fill("jose"); await expect(ieders(page).locator("#toestelMensen li")).toHaveText(/José\s*Beheert de eigen toestellen zelf/); await expect(ieders(page).locator("[data-mens]")).toHaveCount(0); await past(page, "Ieders toestellen");
  await naar(jose, "#instellingen/toestellen"); await blok(jose, "Wie dit mag zien"); await sec(jose).locator("#toestelKeuze").check(); await expect(sec(jose)).toContainText("Bewaard."); await past(jose, "Toestellen van een lid");

  await naar(page, "#instellingen"); await naar(page, "#instellingen/ieders"); await ieders(page).locator("#toestelZoek").fill("jose"); await expect(ieders(page).locator("[data-mens]")).toContainText("1 toestel"); await ieders(page).locator("[data-mens]").click();
  const mens = page.locator("#toestelMensDlg"); await expect(mens.locator("[data-toestel]")).toHaveCount(1); await expect(mens).toContainText("laatst gebruikt op"); await past(page, "Toestellen van José"); await mens.locator("[data-toestel]").click();
  await expect(page.locator("#toestelDlg [name=naam]")).toHaveCount(0); await page.locator("#toestelDlg [data-afsluiten]").click(); await expect(mens).toContainText("is afgesloten."); await expect(mens).toContainText("Nergens ingelogd."); await mens.locator("[data-dicht]").click();
  await naar(jose, "#agenda"); await expect(jose.locator("#loginDicht")).toContainText("afgesloten door"); await jose.context().close();
  await naar(page, "#instellingen/logboek"); await expect(page.locator('.settings-sec[data-sec="logboek"]')).toContainText("sloot een toestel van José af");
});

test("de app wist alles terwijl de pagina op de achtergrond nog leeft: daarna gewoon weer verbinden", async ({ page, request }) => {
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await begin(request); await inloggen(page, "owner", "browser-test-password"); await klaargezet(page);
  // Zoals Clouds.koppelLos: de cookies en wat de pagina's bewaarden gaan weg, maar de service worker loopt nog.
  await page.goto("about:blank"); const cdp = await page.context().newCDPSession(page); await cdp.send("Storage.clearDataForOrigin", { origin: ADRES, storageTypes: "indexeddb,local_storage" }); await cdp.detach(); await page.context().clearCookies();
  await inloggen(page, "owner", "browser-test-password"); await klaargezet(page); expect((await bewaard(page)).length).toBeGreaterThan(0);
});

test("ververst iemand terwijl het toestel zich wist, dan gaat het wissen verder en staat er wie het afsloot", async ({ page, browser, request }) => {
  await begin(request); await page.addInitScript(volgLaden); await inloggen(page, "owner", "browser-test-password");
  const laptop = await ander(browser); await inloggen(laptop, "owner", "browser-test-password");
  await expect.poll(async () => { await laptop.evaluate(() => navigator.serviceWorker.ready); return laptop.evaluate(() => !!navigator.serviceWorker.controller); }).toBe(true);
  await laptop.evaluate(async () => { localStorage.setItem("iets-van-mij", "1"); await new Promise((r) => { const d = indexedDB.open("kluis", 1); d.onsuccess = () => { d.result.close(); r(null); }; }); });
  await laptop.evaluate(() => { caches.keys = () => new Promise(() => {}); }); // het wissen blijft halverwege steken
  await naar(page, "#instellingen/toestellen"); await sec(page).locator("[data-toestel]").filter({ hasNotText: "Dit apparaat" }).click(); await page.locator("#toestelDlg [data-afsluiten]").click(); await expect(sec(page)).toContainText("is afgesloten.");
  await laptop.evaluate(() => { location.hash = "#mail"; }); await expect.poll(() => laptop.evaluate(() => document.body.style.visibility)).toBe("hidden"); await laptop.waitForTimeout(1000);
  await laptop.reload(); await expect(laptop.locator("#loginDicht")).toContainText("afgesloten door");
  expect(await laptop.evaluate(async () => [localStorage.getItem("iets-van-mij"), (await indexedDB.databases()).some((d) => d.name === "kluis")])).toEqual([null, false]); await laptop.context().close();
});
