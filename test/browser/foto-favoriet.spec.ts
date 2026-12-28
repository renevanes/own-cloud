import { test, expect } from "@playwright/test";

test("een favoriet kiezen en de foto meteen sluiten: hij komt niet vanzelf weer open", async ({ page, request }) => {
  await request.post("/__test/reset"); await request.post("/__test/faces");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  let door = () => {}; const wacht = new Promise<void>((r) => { door = r; });
  await page.context().route("**/api/photos/*", async (r) => { if (r.request().method() === "PATCH") await wacht; await r.continue(); });
  await page.goto("/#fotos"); await page.locator("#photoGrid .ph").first().click(); const dlg = page.locator("#photoDlg"); await expect(dlg).toBeVisible();
  await page.locator("#pvFav").click(); await page.locator("#pvClose").click(); await expect(dlg).toBeHidden();
  const klaar = page.waitForResponse((r) => r.request().method() === "PATCH"); door(); await (await klaar).finished(); await page.waitForTimeout(200); await expect(dlg).toBeHidden();
});
