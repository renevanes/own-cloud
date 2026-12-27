/** Een nieuwe lijst, agenda of adresboek maken zonder verbinding, en er meteen iets in zetten. */
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { ADRES } from "./adres.js";
let auth: Record<string, string>, errors: string[];
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const haal = async (r: APIRequestContext, pad: string) => (await r.get(pad, { headers: auth })).json();
const storing = (page: Page, soort: "" | "fout") => page.request.post("/__test/storing", { data: { soort } });
const bijwerken = async (page: Page) => { await naar(page, "instellingen/offline"); const dicht = page.locator("details:not([open]):has(#syncOffline) > summary"); await expect(page.locator("#syncOffline")).toBeAttached(); if (await dicht.count()) await dicht.click(); await page.locator("#syncOffline").click(); };
const bijgewerkt = (page: Page) => expect(page.locator("#offlineWacht")).toContainText("Alles is bijgewerkt", { timeout: 20_000 });
const past = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
async function begin(page: Page) {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await expect.poll(() => page.evaluate(async () => { for (const n of await caches.keys()) if (n.startsWith("eigen-private-") && (await (await caches.open(n)).keys()).some((k) => /\/api\/photos\?/.test(k.url))) return true; return false; }), { timeout: 30_000 }).toBe(true);
}
const taak = async (page: Page, titel: string) => { await page.locator("#taskForm input[name=titel]").fill(titel); await page.locator("#taskForm input[name=titel]").press("Enter"); await expect(page.locator("#taskList")).toContainText(titel); };
const lijstVan = async (page: Page, knop: "#taskListNew" | "#taskListEdit", naam: string) => { await page.locator(knop).click(); await page.locator("#taskDlg [name=naam]").fill(naam); await page.locator("#taskDlg button.primary").click(); await expect(page.locator("#taskView option:checked")).toContainText(naam); };
test.beforeEach(async ({ request }) => { auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; });
test.afterEach(async ({ page }) => { await storing(page, ""); expect(errors).toEqual([]); });

for (const hoe of ["storing", "offline"] as const) test(`een nieuwe lijst met taken, een andere naam, en een lijst die toch weg mag (${hoe})`, async ({ page, request, context }) => {
  const bestaand = await (await request.post("/api/taken/lijsten", { headers: auth, data: { naam: "Huis" } })).json(); await request.post("/api/taken", { headers: auth, data: { titel: "Gras maaien" } });
  await begin(page); if (hoe === "storing") await storing(page, "fout"); else await context.setOffline(true);
  await naar(page, "taken"); await lijstVan(page, "#taskListNew", "Boodschappen"); await expect(page.locator("#taskList")).not.toContainText("Gras maaien");
  await taak(page, "Melk"); await taak(page, "Brood"); await expect(page.locator("#taskView option:checked")).toContainText("2"); await past(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lijst-offline-${hoe}.png` });
  // Een bestaande taak erin zetten, en de lijst een andere naam geven.
  await page.locator("#taskView").selectOption("alles"); await page.locator("#taskList [data-open]", { hasText: "Gras maaien" }).click(); await page.locator("#taskDlg [name=lijst]").selectOption({ label: "Boodschappen" }); await page.locator("#taskDlg button.primary").click(); await expect(page.locator("#taskDlg")).toBeHidden();
  await page.locator("#taskView").selectOption((await page.locator("#taskView option", { hasText: "Boodschappen" }).getAttribute("value"))!); await expect(page.locator("#taskList")).toContainText("Gras maaien");
  await lijstVan(page, "#taskListEdit", "Winkel");
  // Een lijst die je hier maakte mag ook weer weg; de taken blijven. Een lijst die al in je cloud staat gaat pas weg met verbinding.
  await lijstVan(page, "#taskListNew", "Vergissing"); await taak(page, "Toch bewaren"); await page.locator("#taskListEdit").click(); await page.locator("#taskDlg [data-weg]").click(); await expect(page.locator("#taskView")).not.toContainText("Vergissing"); await expect(page.locator("#taskList")).toContainText("Toch bewaren");
  await page.locator("#taskView").selectOption(String(bestaand.id)); await page.locator("#taskListEdit").click(); await page.locator("#taskDlg [data-weg]").click(); await expect(page.locator("#taskDlg .error")).toContainText("Dit kan zodra er weer verbinding is."); await page.locator("#taskDlg [data-close]").first().click();
  // Opnieuw openen: alles staat er nog.
  await page.reload(); await naar(page, "taken"); await expect(page.locator("#taskView")).toContainText("Winkel", { timeout: 20_000 }); await expect(page.locator("#taskView")).not.toContainText("Boodschappen");
  await naar(page, "instellingen/offline"); await expect(page.locator("#offlineWacht")).toContainText("Takenlijst"); await past(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wacht-${hoe}.png` });
  await naar(page, "taken"); await page.locator("#taskView").selectOption((await page.locator("#taskView option", { hasText: "Winkel" }).getAttribute("value"))!);

  // Het open scherm blijft op je nieuwe lijst staan als hij in je cloud komt.
  if (hoe === "offline") await context.setOffline(false); else await storing(page, "");
  await expect.poll(async () => (await haal(request, "/api/taken/lijsten")).map((l: any) => l.naam).sort(), { timeout: 30_000 }).toEqual(["Huis", "Mijn taken", "Winkel"]);
  await expect(page.locator("#taskView option:checked")).toContainText("Winkel"); await expect(page.locator("#taskList")).toContainText("Brood"); await taak(page, "Kaas");
  await bijwerken(page); await bijgewerkt(page);
  const lijsten = await haal(request, "/api/taken/lijsten"), winkel = lijsten.find((l: any) => l.naam === "Winkel"), taken = (await haal(request, "/api/taken")).items;
  expect(taken.filter((t: any) => t.lijst === winkel.id).map((t: any) => t.titel).sort()).toEqual(["Brood", "Gras maaien", "Kaas", "Melk"]); expect(taken.map((t: any) => t.titel)).toHaveLength(5); expect(taken.find((t: any) => t.titel === "Toch bewaren").lijst).toBe(null);
});

test("een nieuwe agenda met een afspraak en een nieuw adresboek met een contact", async ({ page, request, context }) => {
  await begin(page); await context.setOffline(true); await naar(page, "agenda"); const dlg = page.locator("#gezinDlg");
  await page.locator("[data-agendas]:visible").first().click(); await dlg.locator("[data-nieuw]").click(); await dlg.locator("[name=name]").fill("Voetbal"); await dlg.locator("[name=color]").nth(3).check({ force: true }); await dlg.locator("button.primary").click(); await expect(dlg).toContainText("Voetbal"); await dlg.locator("[data-close]").first().click();
  await page.locator("#newEvent").click(); await page.locator("#eventForm [name=title]").fill("Training"); await page.locator("#eventForm [name=calendar_id]").selectOption({ label: "Voetbal" }); await page.locator("#eventForm button.primary").last().click(); await expect(page.locator("#dayList")).toContainText("Training"); await past(page);
  await naar(page, "contacten"); await page.locator("#contactGroepen [data-boek-nieuw]").click(); await page.locator("#adresboekDlg [name=naam]").fill("Elftal"); await page.locator("#adresboekDlg button.primary").click(); await expect(page.locator('#contactGroepen [aria-pressed="true"]')).toContainText("Elftal");
  await page.locator(".contact-bar button").click(); await expect(page.locator("#contactForm [name=boek] option:checked")).toHaveText("Elftal"); await page.locator("#contactForm [name=name]").fill("Trainer"); await page.locator("#contactForm button.primary").click(); await expect(page.locator("#contactList")).toContainText("Trainer"); await past(page);

  await context.setOffline(false); await expect.poll(async () => (await haal(request, "/api/contacts")).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('#contactGroepen [aria-pressed="true"]')).toContainText("Elftal"); await expect(page.locator("#contactList")).toContainText("Trainer"); await bijwerken(page); await bijgewerkt(page);
  const agenda = (await haal(request, "/api/calendars")).filter((a: any) => a.name === "Voetbal"), boek = (await haal(request, "/api/adresboeken")).filter((b: any) => b.naam === "Elftal"), nu = new Date().setHours(0, 0, 0, 0);
  expect(agenda).toHaveLength(1); expect(boek).toHaveLength(1); expect((await haal(request, "/api/contacts"))[0]).toMatchObject({ name: "Trainer", boek: boek[0].id });
  expect((await haal(request, `/api/events?from=${nu}&to=${nu + 3 * 864e5}`)).map((e: any) => [e.title, e.calendar_id])).toEqual([["Training", agenda[0].id]]);
});

test("een agenda die je weer weggooit, neemt zijn afspraken mee", async ({ page, request, context }) => {
  await begin(page); await context.setOffline(true); await naar(page, "agenda"); const dlg = page.locator("#gezinDlg");
  await page.locator("[data-agendas]:visible").first().click(); await dlg.locator("[data-nieuw]").click(); await dlg.locator("[name=name]").fill("Proef"); await dlg.locator("button.primary").click(); await expect(dlg.locator("li", { hasText: "Proef" })).toBeVisible(); await dlg.locator("[data-close]").first().click();
  await page.locator("#newEvent").click(); await page.locator("#eventForm [name=title]").fill("Hoort weg"); await page.locator("#eventForm [name=calendar_id]").selectOption({ label: "Proef" }); await page.locator("#eventForm button.primary").last().click(); await expect(page.locator("#dayList")).toContainText("Hoort weg");
  await page.locator("[data-agendas]:visible").first().click(); await dlg.locator("li", { hasText: "Proef" }).locator("[data-meer]").click(); await dlg.locator("[data-act=remove]").click(); await expect(dlg).toContainText("Agenda's"); await expect(dlg).not.toContainText("Proef"); await dlg.locator("[data-close]").first().click(); await expect(page.locator("#dayList")).not.toContainText("Hoort weg");
  await context.setOffline(false); await bijwerken(page); await bijgewerkt(page); expect((await haal(request, "/api/calendars")).map((a: any) => a.name)).not.toContain("Proef"); const nu = new Date().setHours(0, 0, 0, 0); expect(await haal(request, `/api/events?from=${nu}&to=${nu + 3 * 864e5}`)).toEqual([]);
});

test("het eerste in een nieuwe omgeving kan ook zonder verbinding", async ({ page, request, context }) => {
  const [prive, werk] = (await (await request.post("/api/omgevingen/begin", { headers: auth, data: {} })).json()).lijst;
  await begin(page); await context.setOffline(true);
  const kies = async (naam: string) => { await page.locator("[data-omgeving-knop]:visible").click(); await page.locator("dialog[open]").getByRole("button", { name: naam, exact: true }).click(); };
  await naar(page, "taken"); await kies(werk.naam); await taak(page, "Offerte sturen"); await taak(page, "Klant bellen");
  await naar(page, "agenda"); await page.locator("#newEvent").click(); await page.locator("#eventForm [name=title]").fill("Overleg"); await page.locator("#eventForm button.primary").last().click(); await expect(page.locator("#dayList")).toContainText("Overleg");
  await kies(prive.naam); await expect(page.locator("#dayList")).not.toContainText("Overleg"); await naar(page, "taken"); await expect(page.locator("#taskList")).not.toContainText("Offerte sturen");
  await context.setOffline(false); await bijwerken(page); await bijgewerkt(page);
  expect((await haal(request, `/api/taken?omgeving=${werk.id}`)).items.map((t: any) => t.titel).sort()).toEqual(["Klant bellen", "Offerte sturen"]); const { dingen } = await haal(request, "/api/omgevingen");
  for (const soort of ["takenlijst", "agenda"]) expect(dingen[soort].filter((d: any) => d.omgeving === werk.id), soort).toHaveLength(1);
});
