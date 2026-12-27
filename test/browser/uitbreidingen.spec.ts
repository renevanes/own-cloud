import { test, expect } from "@playwright/test";

const fouten: string[] = [], gevraagd: string[] = [];
test.beforeEach(async ({ context, page, request }) => {
  fouten.length = gevraagd.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/reset"); await request.post("/__test/uitbreiding");
  await context.route("**/uitbreidingen/proefscherm.*", (r) => {
    const js = r.request().url().endsWith(".js"); gevraagd.push(js ? "js" : "css");
    return r.fulfill({ contentType: js ? "text/javascript" : "text/css", body: js ? `export const onderdeel = { stijl: true, maak: ({ root, esc }) => { root.innerHTML = "<h2>Proefscherm</h2><p></p>"; return { show: (sub) => { root.lastChild.textContent = "Open: " + esc(sub); }, leave: () => { window.weggegaan = true; } }; } };` : "[data-deel=proefscherm] p { color: rgb(1, 2, 3); }" });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => expect(fouten).toEqual([]));

test("een uitbreiding aanzetten: pas dan is er een knop, en pas bij openen wordt hij geladen", async ({ page }) => {
  await page.locator('.tabs [data-tab="instellingen"]').click(); await expect(page.locator('#meerList a[href="#deel/proefscherm"]')).toHaveCount(0);
  await page.locator('#meerList a[href="#instellingen/uitbreidingen"]').click();
  const root = page.locator('.settings-sec[data-sec="uitbreidingen"]'), schakel = root.locator('[data-deel="proefscherm"]');
  await root.locator('[data-pakket="luisteren"]').click(); await expect(root).toContainText("Proef"); await expect(schakel).not.toBeChecked();
  await schakel.check(); await expect(root.locator('a[href="#deel/proefscherm"]')).toBeVisible(); await expect(schakel).toBeFocused();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/uitbreidingen.png` });
  expect(gevraagd).toEqual([]);
  await page.locator('.tabs [data-tab="instellingen"]').click(); await page.locator('#meerList a[href="#deel/proefscherm"]').click();
  const deel = page.locator('[data-deel="proefscherm"].deel'); await expect(deel).toContainText("Open:"); await expect(deel.locator("p")).toHaveCSS("color", "rgb(1, 2, 3)");
  await expect(page.locator("#schermTitel")).toHaveText("Proefscherm"); expect(gevraagd.sort()).toEqual(["css", "js"]);
  await page.evaluate(() => { location.hash = "deel/proefscherm/een/twee"; }); await expect(deel).toContainText("Open: een/twee");
  await page.locator('.tabs [data-tab="mail"]').click(); expect(await page.evaluate(() => (window as any).weggegaan)).toBe(true); await expect(page.locator("#tab-deel")).toBeHidden();
  // Ook meteen vanaf een adres, en in de balk van de telefoon.
  await page.goto("/#deel/proefscherm/direct"); await page.reload(); await expect(deel).toContainText("Open: direct");
});

test("wat uit staat opent niet, en proefonderdelen kun je verbergen", async ({ page }) => {
  await page.evaluate(() => { location.hash = "deel/proefscherm"; }); await expect(page.locator("#tab-deel")).toContainText("staat uit");
  expect(gevraagd).toEqual([]);
  await page.locator('#tab-deel a[href="#instellingen/uitbreidingen"]').click();
  const root = page.locator('.settings-sec[data-sec="uitbreidingen"]'); await expect(root.locator('[data-pakket="luisteren"]')).toBeVisible();
  await root.locator("[data-proef]").uncheck(); await expect(root.locator('[data-pakket="luisteren"]')).toHaveCount(0); await root.locator('[data-blad="1"]').click(); await expect(root).toContainText("Proefgeheim");
});
