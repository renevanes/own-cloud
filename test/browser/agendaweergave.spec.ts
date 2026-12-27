import { test, expect, type Page } from "@playwright/test";
import { buitenKader } from "../helpers/kaders.js";
import { schermen } from "../helpers/hoogte.js";

test.use({ serviceWorkers: "block" }); // anders gaan de vragen buiten page.route om

/** De weergaven van de agenda op elk formaat scherm, en weeknummers die niet meer bij een dag lijken te horen. Vandaag is zondag 27 december 2026. */
const errors: string[] = [], om = (d: number, u: number, m = 0) => new Date(2026, 11, d, u, m).getTime();
const AFSPRAKEN = [{ title: "Tandarts", start: om(27, 10), end: om(27, 11), location: "Dorpsstraat 1" }, { title: "Kort overleg over de verbouwing van de zolder", start: om(28, 9), end: om(28, 9, 30) }, { title: "Lunch met een heel lange naam erachter", start: om(28, 9), end: om(28, 10) },
  ...[8, 11, 13, 15, 16].map((u) => ({ title: `Bezoek ${u}`, start: om(30, u), end: om(30, u + 1) })), { title: "Wintersport", start: Date.UTC(2026, 11, 31), end: Date.UTC(2027, 0, 3), all_day: true }];
async function klaar(page: Page, request: any, width: number, height: number, gedrag: object = {}) {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message)); await page.clock.install({ time: new Date(2026, 11, 27, 12) });
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  for (const data of AFSPRAKEN) expect((await request.post("/api/events", { headers, data })).ok()).toBe(true);
  if (Object.keys(gedrag).length) expect((await request.put("/api/settings/agendagedrag", { headers, data: gedrag })).ok()).toBe(true);
  await page.setViewportSize({ width, height }); await page.goto("/#agenda"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#calTitle")).not.toBeEmpty();
}
const kies = async (page: Page, w: string) => { await page.locator("#calMode").click(); await page.locator(`#agendaWeergaveDlg [data-weergave=${w}]`).click(); await expect(page.locator("#tab-agenda")).toHaveAttribute("data-weergave", w); };
const titel = (page: Page) => page.locator("#calTitle");
const plaat = async (page: Page, naam: string) => { if (process.env.PLAAT) await page.screenshot({ path: `${process.env.PLAAT}/${naam}.png` }); };

for (const [width, height] of [[360, 640], [390, 844], [820, 1180], [1366, 768], [1920, 1080]]) test(`elke weergave past op ${width} bij ${height}`, async ({ page, request }) => {
  await klaar(page, request, width, height, { maand: "namen" }); const fout: string[] = [];
  for (const w of ["dag", "drie", "werkweek", "week", "maand", "jaar", "lijst"]) {
    await kies(page, w); await expect(page.locator("#calMode")).toHaveAccessibleName(/^Weergave: /); await plaat(page, `${width}-${w}`);
    fout.push(...(await page.evaluate(buitenKader)).map((x) => `${w}: ${x}`));
    const kort = await titel(page).evaluate((e) => e.scrollWidth - e.clientWidth); if (kort > 1) fout.push(`${w}: de titel past niet (${kort} px)`);
    if (w !== "lijst" && height > 700 && width < 1000) { const n = await schermen(page); if (n > 1.35) fout.push(`${w}: ${n.toFixed(2)} schermen lang`); }
  }
  expect(fout).toEqual([]); expect(errors).toEqual([]);
});

test("weeknummers: een eigen kolom, een tik opent de week, en uit is overal uit", async ({ page, request }) => {
  await klaar(page, request, 390, 844); const nr = page.locator("#calGrid .weeknr"), eerste = page.locator("#calGrid .day").first();
  await expect(nr).toHaveText(["49", "50", "51", "52", "53"]); await expect(page.locator("#calGrid .weeknr.nu")).toHaveText("52");
  // Links van de dagen, en nergens eroverheen.
  const a = (await nr.first().boundingBox())!, b = (await eerste.boundingBox())!; expect(a.x + a.width).toBeLessThanOrEqual(b.x + 0.5); expect(Math.abs(a.y - b.y)).toBeLessThan(1);
  await page.getByRole("button", { name: "Week 51 openen" }).click(); await expect(titel(page)).toHaveText("14 – 20 dec"); await expect(page.locator(".week-nr")).toContainText("51"); await expect(page.locator(".week-kolom")).toHaveCount(7);
  await kies(page, "drie"); await page.locator("#calToday").click(); await expect(page.locator(".week-nr b")).toHaveText(["52", "53"]);
  await kies(page, "lijst"); await expect(page.locator(".week-vlag")).toHaveText(["Week 52", "Week 53"]);
  await page.request.put("/api/settings/agendagedrag", { data: { weeknummers: "nee" } }); await page.reload(); await expect(page.locator("#dayList .dag").first()).toBeVisible(); await expect(page.locator(".week-vlag")).toHaveCount(0);
  await kies(page, "week"); await expect(page.locator(".week-kolom")).toHaveCount(7); await expect(page.locator(".week-nr")).toHaveCount(0); await kies(page, "maand"); await expect(page.locator("#calGrid .day").first()).toBeVisible(); await expect(nr).toHaveCount(0); await expect(page.locator("#calGrid .dow")).toHaveCount(7);
  expect(errors).toEqual([]);
});

test("van jaar naar maand naar dag, en de keuze blijft", async ({ page, request }) => {
  await klaar(page, request, 390, 844); await kies(page, "jaar"); await expect(titel(page)).toHaveText("2026"); await expect(page.locator(".jaar-maand")).toHaveCount(12);
  await expect(page.locator(".jaar-dagen .iets")).toHaveText(["27", "28", "30", "31"]); await page.locator("#calNext").click(); await expect(titel(page)).toHaveText("2027"); await expect(page.locator(".jaar-dagen .iets")).toHaveText(["1", "2"]);
  await page.locator(".jaar-maand").nth(2).click(); await expect(titel(page)).toHaveText("maart 2027"); await kies(page, "dag"); await expect(titel(page)).toHaveText("ma 1 mrt");
  await page.locator("#calToday").click(); await expect(titel(page)).toHaveText("zo 27 dec"); await expect(page.locator(".week-kolom")).toHaveCount(1); await expect(page.locator(".week-kolom .week-ev")).toContainText("10:00 – 11:00 · Dorpsstraat 1");
  // De week staat erboven: een tik gaat naar die dag, en een pijl bladert per dag door.
  await page.getByRole("button", { name: "woensdag 23 december" }).click(); await expect(titel(page)).toHaveText("wo 23 dec"); await expect(page.locator(".week-kop .sel")).toContainText("23"); await page.locator("#calPrev").click(); await expect(titel(page)).toHaveText("di 22 dec");
  await page.reload(); await expect(page.locator(".week-kolom")).toHaveCount(1); await kies(page, "werkweek"); await expect(page.locator(".week-kop button")).toHaveCount(5); await page.locator(".week-kop button").first().click(); await expect(page.locator("#calMode")).toContainText("Dag"); expect(errors).toEqual([]);
});

test("de maand past zich aan het scherm aan: stippen, namen, en op een groot scherm de dag ernaast", async ({ page, request }) => {
  await klaar(page, request, 390, 844); const ev = page.locator("#calGrid .ev").first(), hoog = async () => (await ev.boundingBox())!.width;
  expect(await hoog()).toBeLessThan(8); await page.setViewportSize({ width: 820, height: 1180 }); expect(await hoog()).toBeGreaterThan(60);
  await page.setViewportSize({ width: 390, height: 844 }); await page.request.put("/api/settings/agendagedrag", { data: { maand: "namen" } }); await page.reload(); await expect(ev).toBeVisible(); expect(await hoog()).toBeGreaterThan(30);
  await page.setViewportSize({ width: 1366, height: 768 }); await page.reload(); await expect(page.locator('#calGrid .day[data-ms="' + new Date(2026, 11, 30).getTime() + '"]')).toContainText("+2");
  await page.setViewportSize({ width: 1920, height: 1080 }); await page.reload(); await expect(ev).toBeVisible(); const m = (await page.locator("#calGrid").boundingBox())!, l = (await page.locator("#dayList").boundingBox())!;
  expect(l.x).toBeGreaterThan(m.x + m.width); expect(m.height).toBeGreaterThan(700); expect(errors).toEqual([]);
});

test("lukt het ophalen niet, dan blijft de weergave die je zag", async ({ page, request }) => {
  await klaar(page, request, 390, 844); await expect(page.locator("#calGrid .day").first()).toBeVisible(); await page.route("**/api/events?*", (r) => r.fulfill({ status: 500, json: { error: "Even niet" } }));
  await page.locator("#calMode").click(); await page.locator("#agendaWeergaveDlg [data-weergave=jaar]").click(); await expect(page.locator("#melding")).toBeVisible(); await expect(page.locator("#calGrid")).toBeVisible(); await expect(page.locator("#calMode")).toHaveText("Maand");
  await page.unroute("**/api/events?*"); await page.locator("#calNext").click(); await expect(titel(page)).toHaveText("januari 2027"); await page.reload(); await expect(page.locator("#calGrid .day").first()).toBeVisible();
});

test("in het Engels werken alle weergaven ook", async ({ page, request, baseURL }) => {
  await page.context().addCookies([{ name: "taal", value: "en", url: baseURL! }]); await klaar(page, request, 390, 844); await expect(page.locator("#calGrid .day").first()).toBeVisible();
  for (const [w, naam, wat] of [["dag", "Day", ".week-kolom"], ["drie", "3 days", ".week-kolom"], ["werkweek", "Work week", ".week-kolom"], ["jaar", "Year", ".jaar-maand"], ["lijst", "List", "#dayList .dag"], ["week", "Week", ".week-kolom"], ["maand", "Month", "#calGrid .day"]]) { await kies(page, w); await expect(page.locator("#calMode")).toHaveText(naam); await expect(page.locator(wat).first()).toBeVisible(); }
  await page.getByRole("button", { name: "Open week 51" }).click(); await expect(page.locator("#calPrev")).toHaveAccessibleName("Previous week"); expect(errors).toEqual([]);
});
