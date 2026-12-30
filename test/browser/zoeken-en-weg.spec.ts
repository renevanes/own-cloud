/** Wie iets zoekt en meteen naar een ander scherm gaat, ziet dat scherm. Het zoeken dat nog moest beginnen hield het tegen, en dan bleef het leeg. */
import { test, expect, type Page } from "@playwright/test";

const stuur = (page: Page, method: string, url: string, body: object) => page.evaluate(async ([m, u, b]) => {
  const r = await fetch(u as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text());
}, [method, url, body] as const);

for (const [app, lijst, naar, maak, staat] of [
  ["tickets", "werk", "instellen", { titel: "Wifi weg", soort: "storing" }, "Afgesproken tijden"],
  ["apparaten", "alles", "instellen", { naam: "Laptop", soort: "computer" }, "Overnemen wat je cloud al kent"],
] as const) test(`${app}: zoeken en meteen verder naar een ander scherm`, async ({ page, request }) => {
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 390, height: 780 });
  // Inloggen zonder de app te openen: anders kent hij het pakket voor een bedrijf nog niet.
  await page.goto("/"); await stuur(page, "POST", "/api/login", { password: "browser-test-password" }); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" }); await stuur(page, "POST", `/api/${app}`, maak);
  await page.goto(`/#deel/${app}/${lijst}`); await page.reload(); const vak = page.locator(`[data-deel=${app}]`); await expect(vak.locator("[name=q]")).toBeVisible();
  // Het volgende scherm krijgt zijn gegevens pas als het zoeken (na 250 ms) had moeten beginnen.
  await page.context().route(`**/api/${app}/stand`, async (r) => { await new Promise((k) => setTimeout(k, 700)); await r.continue(); });
  await page.evaluate(([a, n]) => { const q = document.querySelector<HTMLInputElement>(`[data-deel=${a}] [name=q]`)!; q.value = "wifi"; q.dispatchEvent(new Event("input", { bubbles: true })); location.hash = `#deel/${a}/${n}`; }, [app, naar] as const);
  await expect(vak.locator(".ds-vak")).toContainText(staat);
});
