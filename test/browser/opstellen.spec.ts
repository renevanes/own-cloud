import { test, expect } from "@playwright/test";

test.beforeEach(async ({ request, page }) => {
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/#mail"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#messages li[data-id]")).toHaveCount(1);
});

test("nieuw bericht vult op de telefoon het hele scherm, met icoontjes op de knoppen, en de terugknop bewaart en sluit", async ({ page }) => {
  const dlg = page.locator("#composeDlg"), f = page.locator("#composeForm");
  await page.locator("#composeFab").click(); await expect(dlg).toBeVisible();
  await expect.poll(async () => dlg.boundingBox()).toEqual({ x: 0, y: 0, width: 360, height: 740 });
  // Alles staat in beeld zonder schuiven, en niets ligt eroverheen (ook niet het icoon van de assistent).
  for (const naam of ["Sluiten", "Bewaren", "Later versturen", "Versturen"]) {
    const knop = f.getByRole("button", { name: naam, exact: true }); await expect(knop).toBeInViewport({ ratio: 1 }); await expect(knop.locator("svg")).toHaveCount(1);
  }
  await expect(f.locator("button:not(:has(svg))")).toHaveCount(0);
  expect(await f.evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight])).toEqual([0, 0]);
  expect((await f.locator("textarea").boundingBox())!.height).toBeGreaterThan(350);
  expect(await page.evaluate(() => { const z = document.querySelector("#assistentKnop")?.getBoundingClientRect(); return !z?.width || !!document.elementFromPoint(z.x + z.width / 2, z.y + z.height / 2)?.closest("#composeDlg"); })).toBe(true);
  // Met opmaak past het ook.
  await f.getByRole("button", { name: "Opmaak" }).click(); await expect(f.getByRole("button", { name: "Vet" })).toBeInViewport();
  expect(await f.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  // De terugknop van de telefoon sluit het scherm, je blijft in de mail en je tekst staat bij Concepten.
  await f.locator("[name=subject]").fill("Even weg"); await page.goBack(); await expect(dlg).toBeHidden(); await expect(page.locator("#tab-mail")).toBeVisible();
  await page.locator("#mailSearch").getByRole("button", { name: "Mappen" }).click(); await page.locator('[data-kind="drafts"]').click(); await expect(page.locator("#mailToolsDialog")).toContainText("Even weg");
  await page.locator("#mailToolsDialog [data-open]").click(); await expect(f.locator("[name=subject]")).toHaveValue("Even weg");
  await f.getByRole("button", { name: "Sluiten" }).click(); await expect(dlg).toBeHidden();
});

test("bijlagen kiezen: ze staan meteen in de lijst, er kan er een bij en er kan er een weg", async ({ page }) => {
  const f = page.locator("#composeForm"), lijst = f.locator(".opstel-bijlagen > span"), bestand = (name: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from("Hallo") });
  await page.locator("#messages li[data-id]").click(); await page.locator('[data-act="reply"]').click(); await expect(page.locator("#composeDlg")).toBeVisible();
  const kies = async (...namen: string[]) => { const kiezer = page.waitForEvent("filechooser"); await f.getByRole("button", { name: "Bijlage", exact: true }).click(); await (await kiezer).setFiles(namen.map(bestand)); };
  await kies("een.txt", "twee <b>.txt"); await expect(lijst).toHaveText(["een.txt", "twee <b>.txt"]);
  await kies("drie.txt"); await expect(lijst).toHaveCount(3);
  await f.getByRole("button", { name: "een.txt verwijderen" }).click(); await expect(lijst).toHaveText(["twee <b>.txt", "drie.txt"]);
  await f.locator("[name=to]").fill("owner@browser.test"); await f.locator("[name=subject]").fill("Met bijlagen"); await page.locator("#sendBtn").click(); await expect(page.locator("#composeDlg")).toBeHidden();
  await page.locator("#reader [data-act=back]").click(); await page.locator("#messages li", { hasText: "Met bijlagen" }).click({ timeout: 20_000 });
  await expect(page.locator("#reader .atts a")).toHaveCount(2); await expect(page.locator("#reader .atts")).toContainText("drie.txt");
});

test("op de computer blijft nieuw bericht een venster", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 }); await page.locator("#compose").click();
  await expect.poll(async () => (await page.locator("#composeDlg").boundingBox())!.width).toBe(620);
  await expect(page.locator(".opstel-kop")).toBeHidden(); await expect(page.locator("#composeForm h3")).toBeVisible();
});
