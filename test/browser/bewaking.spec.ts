import { test, expect } from "@playwright/test";
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset"); await request.post("/__test/bewaking");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("bewaking op de telefoon: kort scherm, verloop, onderbrekingen en opnieuw starten na een vraag", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator('[data-tab="instellingen"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/mijncloud"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/onderhoud"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/bewaking"]').click();
  const root = page.locator('.settings-sec[data-sec="bewaking"]');
  await expect(root.locator('[role="meter"]')).toHaveCount(3); await expect(root.locator(".meer-status")).toBeVisible();
  expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThanOrEqual(1.25);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon.png` });

  await root.locator("summary", { hasText: "Verloop" }).click();
  await expect(root.locator("#bewaakGrafiek > p").first()).toContainText("hoogste");
  await root.locator(".veld").hover({ position: { x: 100, y: 60 } }); await expect(root.locator(".tip b")).toHaveText(/^\d+%$/);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-verloop.png` });
  await root.locator("#bewaakPeriode").selectOption("maand"); await root.locator("#bewaakMaat").selectOption("schijf");
  await expect(root.locator(".bewaak-tabel tbody tr")).toHaveCount(29);

  await root.locator("summary", { hasText: "Bereikbaar" }).click(); await expect(root).toContainText("was 2 keer weg"); await expect(root).toContainText("21 minuten");
  await root.locator("summary", { hasText: "Onderhoud" }).click();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-onderhoud.png` });
  await root.getByRole("button", { name: "Nu controleren" }).click(); await expect(root.locator('[role="status"]').first()).toHaveText("Alles is opnieuw gecontroleerd.");
  page.once("dialog", (d) => void d.dismiss()); await root.getByRole("button", { name: "Herstarten" }).click();
  await expect(root.getByRole("button", { name: "Herstarten" })).toBeEnabled(); expect((await (await request.get("/__test/herstarts")).json()).herstarts).toBe(0);
  page.once("dialog", (d) => void d.accept()); await root.getByRole("button", { name: "Herstarten" }).click();
  await expect(root.locator('[role="status"]').first()).toContainText("start opnieuw");
  await expect.poll(async () => (await (await request.get("/__test/herstarts")).json()).herstarts).toBe(1);
  if (process.env.SCHERM) { await page.setViewportSize({ width: 1100, height: 900 }); await page.reload(); await expect(root.locator(".bewaak-plot")).toBeVisible(); await page.screenshot({ path: `${process.env.SCHERM}/computer.png`, fullPage: true }); }
  expect(errors).toEqual([]);
});
