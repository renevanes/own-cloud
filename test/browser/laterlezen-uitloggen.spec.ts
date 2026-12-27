import { test, expect } from "@playwright/test";
import { antwoord } from "./toestel.js";
test("uitloggen terwijl de leeslijst wordt bijgewerkt laat niets achter op dit toestel", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, { basis } = await (await request.post("/__test/luisteren")).json();
  await request.put("/api/uitbreidingen/later-lezen", { headers, data: { aan: true } }); for (const n of [1, 2, 3]) await request.post("/api/later-lezen", { headers, data: { url: `${basis}/lang/${n}` } });
  await page.goto("/"); await page.evaluate(() => localStorage.setItem("later-lezen-mee", "1"));
  const vakken = () => page.evaluate(async () => (await caches.keys()).filter((n) => n.startsWith("eigen-private-")));
  // Het uitloggen valt telkens op een ander moment van het bijwerken.
  for (const wacht of [0, 15, 40, 90]) {
    await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
    await page.evaluate(async (ms) => {
      await navigator.serviceWorker.ready; const { bij } = await import("/uitbreidingen/later-lezen/mee.js" as string), api = async (u: string) => { const r = await fetch(u); if (!r.ok) throw Object.assign(new Error(), { status: r.status }); return r.json(); };
      void bij(api).catch(() => {}); await new Promise((r) => setTimeout(r, ms)); document.querySelector<HTMLButtonElement>("#logout")!.click();
    }, wacht);
    await expect(page.locator("#loginForm")).toBeVisible(); await page.waitForTimeout(400); expect(await vakken(), `na ${wacht} ms`).toEqual([]);
  }
});

test("de leeslijst komt vanzelf op het toestel, ook zonder Later lezen te openen", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, { basis } = await (await request.post("/__test/luisteren")).json();
  await request.put("/api/uitbreidingen/later-lezen", { headers, data: { aan: true } }); await request.post("/api/later-lezen", { headers, data: { url: `${basis}/lang/1` } });
  await page.goto("/"); await page.evaluate(() => localStorage.setItem("later-lezen-mee", "1")); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await expect.poll(async () => (await antwoord(page, "/later-lezen-bewaard/lijst"))?.length, { timeout: 20_000 }).toBe(1);
});
