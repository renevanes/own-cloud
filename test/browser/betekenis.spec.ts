/** Notities zoeken op betekenis: aanzetten onder het zoekveld, zoeken in andere woorden, en weer uitzetten. */
import { test, expect, type Page } from "@playwright/test";

const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
test("telefoon: aanzetten, zoeken in andere woorden, en uitzetten", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => fetch("/api/notities", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ titel: "Ideeën voor papa", tekst: "Voor zijn verjaardag een boek over schepen." }) }).then((r) => { if (!r.ok) throw new Error(String(r.status)); }));
  await page.evaluate(() => { location.hash = "#notities"; });
  const items = page.locator("#noteList li:not(.files-empty)"), regel = page.locator("#betekenisRegel"); await expect(items).toHaveCount(1); await expect(regel).toBeHidden();
  await page.locator("#noteSearch").fill("cadeau kopen"); await expect(items).toHaveCount(0); await expect(regel).toContainText("andere woorden"); await foto(page, "betekenis-uit");
  await regel.getByRole("button", { name: "Aanzetten" }).click(); await expect(regel.getByRole("button")).toHaveCount(0);
  await request.post("/__test/lees-notities");
  await page.locator("#noteSearch").fill("een cadeau"); await expect(items).toHaveCount(1); await foto(page, "betekenis-aan");
  await page.evaluate(() => { location.hash = "#instellingen/notitiekeuzes"; }); await page.getByRole("link", { name: "Notities zoeken op betekenis" }).click();
  const scherm = page.locator('[data-sec="betekenis"].settings-sec'); await expect(scherm.getByRole("status")).toHaveText("Al je notities zijn gelezen."); await foto(page, "betekenis-scherm");
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThan(5);
  await scherm.getByRole("button", { name: "Uitzetten" }).click(); await expect(scherm.getByRole("button", { name: "Aanzetten" })).toBeVisible();
  expect(errors).toEqual([]);
});
