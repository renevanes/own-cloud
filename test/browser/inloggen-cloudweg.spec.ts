/** Was je cloud even weg bij het openen, en log je daarna zelf in, dan laadt de app niet alsnog opnieuw terwijl je al bezig bent. */
import { test, expect } from "@playwright/test";

test("na een storing zelf inloggen: de app begint niet nog een keer", async ({ page, request }) => {
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.clock.install();
  let begonnen = 0; page.on("request", (r) => { if (r.url().endsWith("/api/me")) begonnen++; });
  await page.context().route("**/api/me", (r) => r.fulfill({ status: 503, json: { error: "even weg" } }), { times: 1 });
  await page.goto("/"); await expect(page.locator("#loginError")).toContainText("niet bereikbaar");
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  expect(begonnen).toBe(2);
  await page.clock.runFor(12_000); await page.waitForTimeout(300); // na tien tellen zou hij het opnieuw proberen
  expect(begonnen).toBe(2);
});
