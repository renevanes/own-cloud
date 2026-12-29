import { test, expect, type APIRequestContext } from "@playwright/test";
import sharp from "sharp";
import { appInstellingen, ververs } from "./toestel.js";
let auth: { authorization: string };
test.beforeEach(async ({ request, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
let tint = 0;
/** Alsof je telefoon een foto naar de cloud stuurt, terwijl de app ergens anders openstaat. */
const foto = async (request: APIRequestContext, dag: number) => {
  tint++;
  const buffer = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: tint % 250, g: (tint * 7) % 250, b: 90 } } }).png().toBuffer();
  const r = await request.post("/api/photos/upload", { headers: auth, multipart: { lastModified: String(Date.UTC(2026, 5, 1) + dag * 864e5), file: { name: `f${tint}.png`, mimeType: "image/png", buffer } } });
  expect(r.ok()).toBe(true);
};

test("nieuwe foto's, taken en afspraken verschijnen vanzelf, zonder te verversen", async ({ page, request }) => {
  test.setTimeout(90_000);
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const wacht = { timeout: 15_000 };
  await foto(request, 1);
  await page.locator('[data-tab="fotos"]').click(); await expect(page.locator("#photoGrid .ph")).toHaveCount(1);
  // De foto die er al stond blijft staan en wordt niet opnieuw opgehaald.
  await page.locator("#photoGrid .ph").evaluate((el) => { (el as any).merk = true; });
  await foto(request, 2);
  await expect(page.locator("#photoGrid .ph")).toHaveCount(2, wacht);
  expect(await page.locator("#photoGrid .ph").evaluateAll((els) => els.map((el) => !!(el as any).merk))).toEqual([false, true]);
  // Terug op een scherm dat al eens open was: meteen bij.
  await page.locator('[data-tab="agenda"]').click(); await expect(page.locator("#calGrid .day").first()).toBeVisible();
  await page.locator('[data-tab="taken"]').click(); await expect(page.locator("#taskList")).toContainText("Geen open taken");
  const [agenda] = await (await request.get("/api/calendars", { headers: auth })).json(), nu = new Date().setHours(12, 0, 0, 0);
  expect((await request.post("/api/events", { headers: auth, data: { title: "Tandarts", start: nu, end: nu + 36e5, calendar_id: agenda.id } })).ok()).toBe(true);
  await request.post("/api/taken", { headers: auth, data: { titel: "Melk halen" } });
  await expect(page.locator("#taskList")).toContainText("Melk halen", wacht);
  await page.locator('[data-tab="agenda"]').click(); await expect(page.locator("#dayList")).toContainText("Tandarts", { timeout: 4000 });
  expect(fouten).toEqual([]);
});

test("de knop haalt meteen alles op, en je blijft staan waar je was", async ({ page, request }) => {
  test.setTimeout(120_000); // negen foto's die elk vanzelf binnenkomen duren al bijna drie kwart minuut
  await page.setViewportSize({ width: 360, height: 700 });
  for (let i = 1; i <= 40; i++) await foto(request, i);
  await page.locator('[data-tab="fotos"]').click(); await expect(page.locator("#photoGrid .ph")).toHaveCount(40);
  const tab = page.locator("#tab-fotos");
  await tab.evaluate((el) => { el.scrollTop = 500; });
  const plek = () => page.locator("#photoGrid .ph").evaluateAll((els) => { const el = els.find((e) => (e as any).merk)!; return Math.round(el.getBoundingClientRect().top); });
  await page.locator("#photoGrid .ph").nth(20).evaluate((el) => { (el as any).merk = true; });
  const was = await plek();
  for (let i = 41; i <= 46; i++) await foto(request, i);
  await ververs(page); await expect(page.locator("#photoGrid .ph")).toHaveCount(46, { timeout: 5000 }); await expect(page.locator("#melding")).toContainText("bijgewerkt");
  expect(Math.abs(await plek() - was)).toBeLessThan(3);
  // Ook als ze één voor één vanzelf binnenkomen: elke rij van drie erbij schuift niets weg.
  for (let i = 47; i <= 55; i++) { await foto(request, i); await expect(page.locator("#photoGrid .ph")).toHaveCount(i, { timeout: 15_000 }); }
  expect(Math.abs(await plek() - was)).toBeLessThan(3);
  // Mail: ook daar, en op een scherm zonder lijst is de knop er niet.
  await page.locator('[data-tab="mail"]').click(); await expect(page.locator("#messages li").first()).toBeVisible();
  await request.post("/__test/mail", { data: { subject: "Net binnen" } });
  await ververs(page); await expect(page.locator("#messages")).toContainText("Net binnen", { timeout: 5000 });
  expect(await page.locator(".bovenbalk").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await appInstellingen(page); await expect(page.locator("#schermTitel")).toHaveText("Instellingen van Mail"); await page.locator("#appMenuKnop").click(); await expect(page.locator("#appMenu")).toBeVisible(); await expect(page.locator("#appMenu [data-ververs]")).toBeHidden();
});
