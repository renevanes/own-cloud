import { test, expect, type Page } from "@playwright/test";

const open = async (page: Page, onderwerp: string) => { await page.locator("#messages li", { hasText: onderwerp }).click(); await expect(page.locator("#reader h2")).toHaveText(onderwerp); };
test.beforeEach(async ({ request, page }) => {
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await request.post("/__test/groep");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/#mail"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#messages li[data-id]")).toHaveCount(2);
});

test("een geopend bericht vult het scherm: de tekst begint hoog en de balken komen terug na Terug", async ({ page }) => {
  const balken = page.locator(".bovenbalk, #app > .topbar");
  await open(page, "Etentje");
  for (const b of await balken.all()) await expect(b).toBeHidden();
  // Met een bijlage erbij blijft ruim driekwart van het scherm over, zonder opzij te schuiven.
  expect((await page.locator("#reader pre").boundingBox())!.y).toBeLessThan(740 / 4);
  expect(await page.locator("#reader").evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await expect(page.locator("#reader .atts a")).toBeInViewport({ ratio: 1 });
  // De knoppen blijven staan als je door een lang bericht schuift.
  await page.locator("#reader pre").evaluate((e) => { e.textContent = "Regel\n".repeat(200); });
  await page.locator("#reader").evaluate((e) => { e.scrollTop = 1500; }); await expect(page.locator("#reader [data-act=reply]")).toBeInViewport({ ratio: 1 });
  await page.locator("#reader [data-act=back]").click(); await expect(page.locator(".bovenbalk")).toBeVisible(); await expect(page.locator("#app > .topbar")).toBeVisible();
  // Een opgemaakte mail loopt van rand tot rand.
  await open(page, "Header safety"); const vak = (await page.locator("#reader iframe").boundingBox())!;
  expect([vak.x, vak.width]).toEqual([0, 360]); expect(vak.y).toBeLessThan(740 / 4);
});

test("een tik op de afzender toont de adressen en de knop voor een label, en klapt weer in", async ({ page }) => {
  await open(page, "Etentje"); const regel = page.locator("#reader .lees-kort"), meta = page.locator("#reader .meta"), label = page.locator("#reader [data-act=label]");
  await expect(regel).toContainText("Anna de Vries"); await expect(meta).toBeHidden(); await expect(label).toBeHidden();
  await regel.click(); await expect(regel).toHaveAttribute("aria-expanded", "true"); await expect(meta).toContainText("piet@outside.test"); await expect(meta).toBeVisible(); await expect(label).toBeVisible();
  await regel.click(); await expect(meta).toBeHidden();
  // Een volgend bericht begint weer ingeklapt.
  await regel.click(); await page.locator("#reader [data-act=back]").click(); await open(page, "Header safety"); await expect(meta).toBeHidden();
});

test("op de computer blijft een bericht zoals het was", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 }); await open(page, "Etentje");
  await expect(page.locator("#reader .lees-kort")).toBeHidden(); await expect(page.locator("#reader .meta")).toBeVisible(); await expect(page.locator("#reader [data-act=label]")).toBeVisible(); await expect(page.locator("#app > .topbar")).toBeVisible();
});
