import { test, expect } from "@playwright/test";
import { antwoord, openOp } from "./toestel.js";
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
      // Niet op het uitloggen wachten: daarna laadt de pagina opnieuw, en dan is er niemand meer om dit af te ronden.
      void bij(api).catch(() => {}); setTimeout(() => document.querySelector<HTMLButtonElement>("#logout")!.click(), ms);
    }, wacht);
    await expect(page.locator("#app")).toBeHidden(); await expect(page.locator("#loginForm")).toBeVisible(); await page.waitForTimeout(400); expect(await vakken(), `na ${wacht} ms`).toEqual([]);
  }
});

test("de leeslijst komt vanzelf op het toestel, ook zonder Later lezen te openen", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, { basis } = await (await request.post("/__test/luisteren")).json();
  await request.put("/api/uitbreidingen/later-lezen", { headers, data: { aan: true } }); await request.post("/api/later-lezen", { headers, data: { url: `${basis}/lang/1` } });
  await page.goto("/"); await page.evaluate(() => localStorage.setItem("later-lezen-mee", "1")); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await expect.poll(async () => (await antwoord(page, "/later-lezen-bewaard/lijst"))?.length, { timeout: 20_000 }).toBe(1);
});

test("duurt uitloggen even, dan komt het inlogscherm pas als dat klaar is", async ({ page, request }) => {
  await request.post("/__test/reset"); await openOp(page, "taken");
  // Een trage cloud: het antwoord op uitloggen blijft uit, en intussen hoort een vraag op de achtergrond al dat je niet meer bent ingelogd.
  await page.evaluate(() => {
    const echt = window.fetch; Object.assign(window, { oud: true });
    window.fetch = async (u, o) => { const r = await echt(u, o); if (String(u).endsWith("/api/logout")) await new Promise((klaar) => { addEventListener("verder", klaar, { once: true }); dispatchEvent(new Event("uitgelogd")); }); if (r.status === 401) document.documentElement.dataset.nee = "1"; return r; };
    addEventListener("uitgelogd", () => dispatchEvent(new Event("online"))); document.querySelector<HTMLButtonElement>("#logout")!.click();
  });
  await expect(page.locator("html[data-nee]")).toBeAttached(); await page.waitForTimeout(300);
  await expect(page.locator("#loginForm")).toBeHidden(); await expect(page.locator("#app")).toBeHidden();
  await page.evaluate(() => dispatchEvent(new Event("verder"))); await expect(page.locator("#loginForm")).toBeVisible();
  expect(await page.evaluate(() => (window as any).oud)).toBeUndefined();
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
