import { test, expect } from "@playwright/test";

test("op een laptop zijn alle knoppen in de zijbalk te zien, ook op een laag scherm", async ({ page, request }) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const balk = page.locator(".tabs"), knoppen = balk.locator("button:visible");
  for (const height of [900, 768, 650]) {
    await page.setViewportSize({ width: 1366, height }); expect(await knoppen.count()).toBeGreaterThan(8);
    expect(await balk.evaluate((e) => e.scrollHeight - e.clientHeight), `${height} hoog`).toBeLessThanOrEqual(0);
    // Elke knop heeft zijn icoon en zijn woord binnen de knop, en niets ligt over de volgende heen.
    expect(await knoppen.evaluateAll((k) => k.filter((x, i) => { const r = x.getBoundingClientRect(), t = x.querySelector("span")!.getBoundingClientRect(); return t.bottom > r.bottom + 1 || (k[i + 1] && r.bottom > k[i + 1].getBoundingClientRect().top + 1); }).map((x) => x.textContent))).toEqual([]);
  }
  // Past het toch niet, dan blijven Meer en Instellingen staan en is de laatste te halen door te schuiven.
  await page.setViewportSize({ width: 1366, height: 480 }); for (const vast of ["meer", "instellingen"]) await expect(balk.locator(`[data-tab="${vast}"]`)).toBeInViewport();
  await balk.locator('[data-tab="contacten"]').click(); await expect(page.locator("#tab-contacten")).toBeVisible();
});
