import { test, expect } from "@playwright/test";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block" });

test("soevereiniteit op de telefoon: kort scherm, vergelijken en feiten met bron", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, nodes: [{ id: "a", provider: "upcloud", country: "NL", status: "ready" }], stores: [{ name: "upcloud-europe-1", purpose: "replica" }, { name: "scaleway-nl-ams", purpose: "backup" }], dns: [] } }));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/soevereiniteit");
  const root = page.locator('.settings-sec[data-sec="soevereiniteit"]');
  await expect(root.locator(".sv-stand")).toContainText("Europees, let op"); await expect(root).toContainText("Servers, Opslag");
  const schermen = () => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  expect(await schermen()).toBeLessThan(1.15); await shot("nu");
  await root.locator("summary", { hasText: "Vergelijk aanbieders" }).click();
  await expect(root.locator("[data-vergelijk] li").filter({ visible: true })).toHaveCount(6); expect(await schermen()).toBeLessThan(1.3); await shot("vergelijk");
  const zoek = root.locator("details[open] input[type=search]"), gevonden = root.locator("[data-vergelijk] li").filter({ visible: true });
  await zoek.fill("amazon"); await expect(gevonden).toHaveCount(1); await expect(root.locator('[data-soev="aws"]')).toContainText("Buiten de EU");
  await zoek.fill("zweden europees"); await expect(gevonden.filter({ hasText: "Safespring" })).toHaveCount(1); await expect(gevonden.filter({ hasText: "Scaleway" })).toHaveCount(0);
  await zoek.fill("bestaat niet"); await expect(gevonden).toHaveCount(0); await expect(root).toContainText("Niets gevonden");
  // Van wie de eigenaar niet te vinden is, staat dat er ook.
  await zoek.fill("cloudscale"); await gevonden.locator("button").click(); await expect(page.locator("dialog[open]")).toContainText("Eigenaar: Onbekend"); await shot("onbekend"); await page.getByRole("button", { name: "Sluiten" }).click();
  await zoek.fill("exoscale");
  await root.locator("details[open] [data-soev=exoscale]").click();
  const dlg = page.locator("dialog[open]"); await expect(dlg).toContainText("América Móvil 60,9%"); await expect(dlg.locator("a").first()).toHaveAttribute("href", /^https:/); await shot("exoscale");
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await expect(dlg).toHaveCount(0);
  await root.locator("summary", { hasText: "Ook van afhankelijk" }).click(); await root.getByRole("button", { name: /GitHub/ }).click(); await expect(dlg).toContainText("Als het wegvalt"); await shot("github"); await page.keyboard.press("Escape");
  await root.locator("summary", { hasText: "Hoe we meten" }).click(); await shot("meten");
  if (process.env.SCHERM) { await page.setViewportSize({ width: 1100, height: 1000 }); await page.reload(); await expect(root.locator(".sv-stand")).toBeVisible(); await shot("computer"); }
  expect(errors).toEqual([]);
});
