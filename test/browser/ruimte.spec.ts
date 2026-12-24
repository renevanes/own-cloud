import { test, expect, type Page } from "@playwright/test";
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
let kop: { authorization: string };
test.beforeEach(async ({ request, page }) => {
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.goto("/#vandaag"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
const inBeeld = async (page: Page, kiezer: string) => { const b = (await page.locator(kiezer).boundingBox())!; expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(360); expect(b.y + b.height).toBeLessThanOrEqual(740); return b; };

test("een geopende foto vult het scherm; gegevens komen achter een knop en een tik haalt de knoppen weg", async ({ page, request }) => {
  await request.post("/__test/faces"); await page.goto("/#fotos"); await page.locator("#photoGrid .ph").first().tap();
  await expect(page.locator("#photoAnnotations")).toBeHidden(); expect((await page.locator("#pvMedia").boundingBox())!.height).toBe(740);
  await page.locator("#pvGegevens").tap(); await expect(page.locator("#photoTagsForm input")).toBeVisible(); await expect(page.locator(".foto-over")).toContainText("juni 2026");
  await page.locator("#pvGegevens").tap(); await expect(page.locator("#photoAnnotations")).toBeHidden();
  await page.locator("#pvMedia").tap(); await expect(page.locator("#pvClose")).toBeHidden();
  await page.locator("#pvMedia").tap(); await page.locator("#pvClose").tap(); await expect(page.locator("#photoDlg")).toBeHidden();
});

test("een open notitie heeft het hele scherm en Terug brengt de balken terug", async ({ page, request }) => {
  const n = await (await request.post("/api/notities", { headers: kop, data: { titel: "Lijstje", tekst: "Melk" } })).json();
  await page.goto(`/#notities/${n.id}`); await expect(page.locator("#noteTitle")).toHaveValue("Lijstje");
  await expect(page.locator(".bovenbalk")).toBeHidden(); await expect(page.locator(".topbar")).toBeHidden();
  expect((await page.locator("#noteText").boundingBox())!.height).toBeGreaterThan(580);
  await page.locator("#noteClose").tap(); await expect(page.locator(".topbar")).toBeVisible(); await expect(page.locator(".bovenbalk")).toBeVisible();
});

test("afspraak en taak: opslaan, sluiten en verwijderen blijven in beeld, en bekijken opent geen toetsenbord", async ({ page, request }) => {
  const start = new Date().setHours(12, 0, 0, 0);
  await request.post("/api/events", { headers: kop, data: { title: "Tandarts", start, end: start + 36e5, all_day: false } });
  await request.post("/api/taken", { headers: kop, data: { titel: "Band plakken" } });
  await page.goto("/#agenda"); await page.locator("#dayList .item", { hasText: "Tandarts" }).tap();
  await expect(page.locator("#eventDlg")).toBeVisible();
  for (const k of ["button[value=save]", "button[value=cancel]", "#deleteEvent"]) expect((await inBeeld(page, `#eventDlg ${k}`)).y).toBeLessThan(20);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H3");
  await page.locator("#eventDlg button[value=cancel]").tap(); await expect(page.locator("#eventDlg")).toBeHidden();
  const plus = await inBeeld(page, "#newEvent"), titel = await inBeeld(page, "#calTitle"); expect(Math.abs(plus.y + plus.height / 2 - titel.y - titel.height / 2)).toBeLessThan(4); // één regel
  await page.goto("/#taken"); await page.locator("#taskList [data-open]").first().tap(); await expect(page.locator("#taskDlg")).toBeVisible();
  for (const k of [".primary", "[data-close]", "[data-weg]"]) await inBeeld(page, `#taskDlg ${k}`);
  await page.locator("#taskDlg [name=titel]").fill("Band geplakt"); await page.locator("#taskDlg .primary").tap(); await expect(page.locator("#taskList")).toContainText("Band geplakt");
});
