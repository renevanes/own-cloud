import { test, expect, type Page } from "@playwright/test";

/** Ga vlak voordat de app zijn eerste scherm opent ergens heen: dan staat het adres er al, maar komt het bericht erover pas na het openen. Zonder dit gebeurt dat in één op de twintig keer. */
const start = async (page: Page, daarna = "") => {
  await page.addInitScript((d) => {
    const w = window as any, echt = window.fetch; let eerste = true; w.keren = 0;
    addEventListener("hashchange", () => { w.bericht = (w.bericht ?? 0) + 1; });
    window.fetch = async (...a: Parameters<typeof fetch>) => {
      const pad = new URL(a[0] instanceof Request ? a[0].url : String(a[0]), location.href).pathname; if (pad === "/api/gmail") w.keren++;
      const r = await echt(...a); if (pad !== "/api/omgevingen" || !eerste) return r;
      eerste = false; await new Promise((k) => setTimeout(k, 500)); // alles ervoor is dan binnen: hierna gaat het eerste scherm open
      const lees = r.json.bind(r); r.json = async () => { const uit = await lees(); location.hash = "instellingen/gmail"; if (d) setTimeout(() => { location.hash = d; }, 60); return uit; }; return r;
    };
  }, daarna);
  await page.request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#vandaag");
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
};
const open = (page: Page) => page.locator(".settings-sec:not([hidden])");

test("ga je ergens heen terwijl de app opstart, dan gaat dat scherm één keer open en niet nog eens over je keuze heen", async ({ page }) => {
  await start(page); await expect(open(page)).toHaveAttribute("data-sec", "gmail"); await expect.poll(() => page.evaluate(() => (window as any).bericht)).toBe(1);
  expect(await page.evaluate(() => (window as any).keren)).toBe(1);
  // Daarna werkt alles zoals altijd: ergens anders heen en terug opent het scherm opnieuw.
  await page.evaluate(() => { location.hash = "instellingen/mail"; }); await expect(open(page)).toHaveAttribute("data-sec", "mail");
  await page.goBack(); await expect(open(page)).toHaveAttribute("data-sec", "gmail"); await expect.poll(() => page.evaluate(() => (window as any).keren)).toBe(2);
});

test("ga je meteen daarna nog ergens anders heen, dan kom je daar ook", async ({ page }) => {
  await start(page, "instellingen/mail"); await expect(open(page)).toHaveAttribute("data-sec", "mail"); expect(new URL(page.url()).hash).toBe("#instellingen/mail");
});
