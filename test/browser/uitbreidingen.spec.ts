import { test, expect, type Page } from "@playwright/test";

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
/** Op de telefoon staat de winkel per blad; blader tot de app erbij staat. */
async function zie(page: Page, id: string) {
  const rij = page.locator(`#meerList .winkel [data-id="${id}"]`);
  for (let i = 0; i < 20 && !(await rij.count()); i++) { const verder = page.locator('#meerList [data-blad="1"]:enabled'); if (!(await verder.count())) break; await verder.click(); }
  return rij;
}

test("een uitbreiding aanzetten: pas dan is er een knop, en pas bij openen wordt hij geladen", async ({ page }) => {
  const open = page.locator('#meerList .menu-apps a[href="#deel/proefscherm"]'), rij = page.locator('#meerList [data-id="proefscherm"]');
  const blad = (naam: string) => page.locator("#meerTabs").getByRole("link", { name: naam }).click();
  await page.locator('.tabs [data-tab="meer"]').click(); await expect(open).toHaveCount(0); await blad("Winkel"); await page.locator('#meerList [data-soort="luisteren"]').click(); await zie(page, "proefscherm"); await expect(rij).toContainText("Proef");
  await rij.getByRole("button", { name: "Proefscherm toevoegen" }).click(); await expect(rij.getByRole("link", { name: "Proefscherm openen" })).toBeFocused(); await blad("Apps"); await expect(open).toBeVisible();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/uitbreidingen.png` });
  expect(gevraagd).toEqual([]);
  await open.click();
  const deel = page.locator('[data-deel="proefscherm"].deel'); await expect(deel).toContainText("Open:"); await expect(deel.locator("p")).toHaveCSS("color", "rgb(1, 2, 3)");
  await expect(page.locator("#schermTitel")).toHaveText("Proefscherm"); expect(gevraagd.sort()).toEqual(["css", "js"]);
  await page.evaluate(() => { location.hash = "deel/proefscherm/een/twee"; }); await expect(deel).toContainText("Open: een/twee");
  await page.locator('.tabs [data-tab="mail"]').click(); expect(await page.evaluate(() => (window as any).weggegaan)).toBe(true); await expect(page.locator("#tab-deel")).toBeHidden();
  // Ook meteen vanaf een adres, en in de balk van de telefoon.
  await page.goto("/#deel/proefscherm/direct"); await page.reload(); await expect(deel).toContainText("Open: direct");
});

test("wat uit staat opent niet: je komt op de pagina van die app, en proefapps kun je verbergen", async ({ page }) => {
  await page.evaluate(() => { location.hash = "deel/proefscherm"; }); await expect(page).toHaveURL(/#meer\/proefscherm$/); await expect(page.locator("#meerApp h2")).toHaveText("Proefscherm");
  expect(gevraagd).toEqual([]);
  await page.evaluate(() => { location.hash = "meer/winkel"; }); const soort = page.locator('#meerList [data-soort="luisteren"]'); await soort.click(); await expect(await zie(page, "proefscherm")).toBeVisible();
  // Proefapps laat je weg bij Soort gebruik.
  await page.evaluate(() => { location.hash = "instellingen/gebruik"; }); const proef = page.locator('.settings-sec[data-sec="gebruik"] [data-proef]'); await proef.uncheck(); await expect(proef).toBeFocused();
  await page.evaluate(() => { location.hash = "meer/winkel"; }); await expect(page.locator("#meerList .winkel li").first()).toBeVisible(); await expect(soort).toHaveCount(0); await expect(page.locator('#meerList [data-id="proefscherm"]')).toHaveCount(0);
  await page.locator("#meerZoek").fill("proefgeheim"); await expect(page.locator("#meerList [data-id]")).toHaveCount(1); await expect(page.locator("#meerList [data-id]")).toContainText("Proefgeheim");
});
