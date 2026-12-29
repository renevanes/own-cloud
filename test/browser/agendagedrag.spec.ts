import { test, expect, type Page } from "@playwright/test";
import { appInstellingen } from "./toestel.js";

/** Agenda zoals jij het kiest: de keuzes achter het tandwiel, en wat er dan verandert. */
let kop: Record<string, string>;
const NIETS = Object.fromEntries(["duur", "herinnering", "weergave", "begin", "weeknummers", "taken"].map((k) => [k, null]));
const zet = (page: Page, data: object) => page.request.put("/api/settings/agendagedrag", { headers: kop, data });
const veld = (page: Page, naam: string) => page.locator(`[data-sec=agendagedrag] [name=${naam}]`);
const form = (page: Page, naam: string) => page.locator(`#eventForm [name=${naam}]`);
const duur = async (page: Page) => (Date.parse(await form(page, "end").inputValue()) - Date.parse(await form(page, "start").inputValue())) / 6e4;
test.beforeEach(async ({ request, page }) => {
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await zet(page, NIETS);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#agenda"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#calGrid .day").first()).toBeVisible();
});
test.afterEach(async ({ page }) => { await zet(page, NIETS); });

test("een nieuwe afspraak heeft jouw duur en herinnering", async ({ page }) => {
  await page.locator("#newEvent").click(); expect(await duur(page)).toBe(60); await expect(form(page, "reminder_min")).toHaveValue(""); await page.keyboard.press("Escape"); await expect(page.locator("#eventDlg")).toBeHidden();
  await appInstellingen(page); await page.locator("[data-sec=agendagedrag] summary", { hasText: "Nieuwe afspraak" }).click();
  await veld(page, "duur").selectOption("30"); await expect(page.locator("[data-sec=agendagedrag] [role=status]")).toHaveText("Opgeslagen.");
  await veld(page, "herinnering").selectOption("10"); await expect.poll(async () => (await (await page.request.get("/api/me", { headers: kop })).json()).user.agendagedrag).toEqual({ duur: "30", herinnering: "10" });
  await page.goto("/#agenda"); await page.locator("#newEvent").click(); expect(await duur(page)).toBe(30); await expect(form(page, "reminder_min")).toHaveValue("10");
  // Een hele dag krijgt hem niet, en terug weer wel; wat je zelf koos blijft staan.
  await form(page, "all_day").check(); await expect(form(page, "reminder_min")).toHaveValue(""); await form(page, "all_day").uncheck(); await expect(form(page, "reminder_min")).toHaveValue("10");
  await form(page, "reminder_min").selectOption("60"); await form(page, "all_day").check(); await expect(form(page, "reminder_min")).toHaveValue("60");
});

test("een bestaande afspraak zonder herinnering houdt er geen", async ({ page }) => {
  await zet(page, { herinnering: "30" }); const start = new Date(); start.setHours(12, 0, 0, 0);
  await page.request.post("/api/events", { headers: kop, data: { title: "Kapper", start: start.getTime(), end: start.getTime() + 36e5, all_day: false } });
  await page.reload(); await page.locator("#dayList", { hasText: "Kapper" }).getByText("Kapper").click();
  await expect(form(page, "title")).toHaveValue("Kapper"); await expect(form(page, "reminder_min")).toHaveValue("");
});

test("snel toevoegen op Vandaag neemt duur en herinnering over", async ({ page }) => {
  await zet(page, { duur: "45", herinnering: "60" }); await page.goto("/#vandaag"); await page.reload();
  const klaar = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/events"));
  await page.locator("#tab-vandaag form input").first().fill("morgen 15 uur tandarts"); await page.keyboard.press("Enter");
  const b = (await klaar).postDataJSON(); expect(b.end - b.start).toBe(45 * 6e4); expect(b.reminder_min).toBe(60);
});

test("de agenda opent met de gekozen weergave en het gekozen uur, zonder weeknummers als je dat wilt", async ({ page }) => {
  await expect(page.locator("#calGrid .weeknr").first()).toBeAttached();
  await zet(page, { weeknummers: "nee" }); await page.reload(); await expect(page.locator("#calGrid .day").first()).toBeVisible(); await expect(page.locator("#calGrid .weeknr")).toHaveCount(0);
  await zet(page, { weergave: "week", begin: "9" }); await page.reload(); await expect(page.locator("#calWeek")).toBeVisible();
  const uur = await page.locator(".week-uren").evaluate((e) => e.scrollTop / (e.querySelector(".week-vlak")!.clientHeight / 24)); expect(Math.round(uur)).toBe(9);
});

test("taken staan alleen in de agenda als je dat wilt, en alles kan terug naar standaard", async ({ page }) => {
  const d = new Date(), datum = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  await page.request.post("/api/taken", { headers: kop, data: { titel: "Band plakken", datum } });
  await page.reload(); await expect(page.locator("#dayList")).toContainText("Band plakken");
  await zet(page, { taken: "nee" }); await page.reload(); await expect(page.locator("#dayList")).toContainText("Geen afspraken"); await expect(page.locator("#dayList")).not.toContainText("Band plakken");
  await page.goto("/#instellingen/agendagedrag"); await page.locator("[data-sec=agendagedrag] [data-standaard]").click();
  await page.goto("/#agenda"); await expect(page.locator("#dayList")).toContainText("Band plakken");
});
