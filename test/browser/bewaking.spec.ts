import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset"); await request.post("/__test/bewaking");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("bewaking op de telefoon: kort scherm, verloop, onderbrekingen en opnieuw starten na een vraag", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator("#kopTandwiel").click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/mijncloud"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/onderhoud"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/loopt"]').click();
  const root = page.locator('[data-blok="bewaking"]');
  await expect(root.locator('[role="meter"]')).toHaveCount(3); await expect(root.locator(".meer-status")).toBeVisible();
  expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThanOrEqual(1.25);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon.png` });

  await root.locator("summary", { hasText: "Verloop" }).click();
  await expect(root.locator("#bewaakGrafiek > p").first()).toContainText("hoogste");
  await root.locator(".veld").hover({ position: { x: 100, y: 60 } }); await expect(root.locator(".tip b")).toHaveText(/^\d+%$/);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-verloop.png` });
  await root.locator("#bewaakPeriode").selectOption("maand"); await root.locator("#bewaakMaat").selectOption("schijf");
  await expect(root.locator(".bewaak-tabel tbody tr")).toHaveCount(29);

  await root.locator("summary", { hasText: "Bereikbaar" }).click(); await expect(root).toContainText("was 2 keer weg"); await expect(root).toContainText("21 minuten");
  await root.locator("summary", { hasText: "Nu laten doen" }).click();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-laten.png` });
  await root.getByRole("button", { name: "Nu controleren" }).click(); await expect(root.locator('[role="status"]').first()).toHaveText("Alles is opnieuw gecontroleerd.");
  page.once("dialog", (d) => void d.dismiss()); await root.getByRole("button", { name: "Herstarten" }).click();
  await expect(root.getByRole("button", { name: "Herstarten" })).toBeEnabled(); expect((await (await request.get("/__test/herstarts")).json()).herstarts).toBe(0);
  page.once("dialog", (d) => void d.accept()); await root.getByRole("button", { name: "Herstarten" }).click();
  await expect(root.locator('[role="status"]').first()).toContainText("start opnieuw");
  await expect.poll(async () => (await (await request.get("/__test/herstarts")).json()).herstarts).toBe(1);
  if (process.env.SCHERM) { await page.setViewportSize({ width: 1100, height: 900 }); await page.reload(); await expect(root.locator(".bewaak-plot")).toBeVisible(); await page.screenshot({ path: `${process.env.SCHERM}/computer.png`, fullPage: true }); }
  expect(errors).toEqual([]);
});

/** Een cloud met meer servers, die zich bijwerkt en iets vraagt. */
async function drukkeCloud(page: Page) {
  const nu = Date.now(), d = { vragen: [{ id: "herstarten:x", titel: "UpCloud Frankfurt opnieuw starten?", tekst: "Hij antwoordt al tien minuten niet.", sinds: nu }] };
  const onderhoud = () => ({ cluster: true, stand: "regel", acties: [{ id: "bijwerken", wijze: "stil", na: 0 }], github: null, vragen: d.vragen });
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true } }));
  await page.route("**/api/onderhoud", (r) => r.fulfill({ json: onderhoud() })); await page.route("**/api/onderhoud/antwoord", (r) => { d.vragen = []; return r.fulfill({ json: onderhoud() }); });
  await page.route("**/api/cluster/voortgang*", (r) => r.fulfill({ json: { cluster: true, versie: "1.299", loopt: null, eerder: [], aantal: 0, straks: { klaar: "1.300", komt: "1.300", om: nu, wijze: "auto", wacht: null, volgt: null, mislukt: null, kijken: null } } }));
}

test.describe("bewaking en onderhoud op één scherm", () => {
  test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } }); // de nagebootste antwoorden

  test("een vraag van je cloud staat bovenaan, en elk oud adres opent zijn blok", async ({ page }) => {
    const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await drukkeCloud(page); await page.reload();
    const naar = (h: string) => page.evaluate((x) => { location.hash = x; }, `#instellingen/${h}`), blok = (id: string) => page.locator(`[data-blok="${id}"]`), open = page.locator(".menu-binnen > details.fold[open]"), meters = page.locator(".bewaak-meters"), vraag = page.locator("#bewaakVraag a");
    await naar("loopt"); await expect(page.locator("#schermTitel")).toHaveText("Bewaking en onderhoud"); await expect(vraag).toContainText("UpCloud Frankfurt opnieuw starten?"); await page.locator("#appMenuKnop").click(); await expect(page.locator("#appMenu [data-ververs]")).toBeVisible(); await page.keyboard.press("Escape");
    await expect(blok("voortgang").locator("summary").first()).toContainText("Staat klaar"); await expect(blok("achtergrond").locator("summary").first()).toContainText("Niets"); await expect(blok("vanzelf").locator("summary").first()).toContainText("1 vraag");
    await expect(open).toHaveCount(0); expect(await schermen(page)).toBeLessThanOrEqual(1.15);

    // Een blok open: de meters en de kopjes van Bewaking gaan even weg. Terug bij het overzicht staan ze er weer.
    for (const [id, tekst] of [["voortgang", "Versie 1.300 staat klaar"], ["achtergrond", "Er loopt nu niets"], ["vanzelf", "Regel het voor mij"]] as const) {
      await naar(id); await expect(blok(id)).toHaveAttribute("open", ""); await expect(blok(id)).toContainText(tekst); await expect(open).toHaveCount(1); await expect(meters).toBeHidden(); await expect(blok("bewaking").getByText("Verloop")).toBeHidden(); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
    }
    await naar("bewaking"); await expect(open).toHaveCount(0); await expect(meters).toBeVisible();

    await vraag.click(); await expect(blok("vanzelf")).toHaveAttribute("open", ""); await blok("vanzelf").getByRole("button", { name: "Ja" }).click();
    await naar("loopt"); await expect(meters).toBeVisible(); await expect(vraag).toHaveCount(0); await expect(blok("vanzelf").locator("summary").first()).not.toContainText("vraag"); expect(errors).toEqual([]);
  });

  test("je cloud is net even weg als de app opent: de blokken komen er alsnog bij", async ({ page }) => {
    await drukkeCloud(page); let weg = true; await page.route("**/api/cluster/status", (r) => (weg ? r.fulfill({ status: 502, body: "weg" }) : r.fulfill({ json: { enabled: true } })));
    await page.reload(); await page.goto("/#instellingen/loopt"); await expect(page.locator(".bewaak-meters")).toBeVisible(); await expect(page.locator('[data-blok="voortgang"]')).toBeHidden();
    weg = false; await expect(page.locator('[data-blok="voortgang"]')).toBeVisible({ timeout: 15_000 });
  });

  test("op de computer staat alles onder elkaar, met de updates erbij", async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 850 }); await drukkeCloud(page); await page.reload(); await page.goto("/#instellingen/voortgang");
    await expect(page.getByRole("heading", { name: /^Updates/ })).toBeInViewport(); await expect(page.getByRole("button", { name: "Nu bijwerken" })).toBeVisible();
    for (const naam of ["Verloop", "Bereikbaar", "Nu laten doen", "Op de achtergrond", "Wat je cloud zelf doet"]) await expect(page.locator('[data-sec="loopt"]').getByRole("heading", { name: naam }).first()).toBeVisible();
  });
});
