import { expect, test } from "@playwright/test";
import { naar, openOp } from "./toestel.js";

/** De weg naar de uitleg op de openbare site (web/features/uitleg.js): bij elk scherm de goede pagina, en niets over wie je bent. */
const SITE = "https://renevanes.github.io/own-cloud/";
test.beforeEach(({ request }) => request.post("/__test/reset"));

for (const [naam, maat] of [["computer", { width: 1280, height: 768 }], ["telefoon", { width: 360, height: 740 }]] as const) test(`${naam}: de uitleg achter de naam van de app volgt het scherm waar je bent`, async ({ page }) => {
  await page.setViewportSize(maat); await page.goto("/"); await expect(page.locator(".login-hulp")).toHaveAttribute("href", `${SITE}hulp-inloggen.html`); await openOp(page, "mail"); const uitleg = page.locator("#appUitleg");
  for (const [scherm, pagina, tekst] of [["mail", "hulp-mail", "Uitleg over Mail"], ["bestanden", "hulp-bestanden", "Uitleg over Bestanden"], ["instellingen/agendakeuzes", "hulp-agenda", "Uitleg over dit scherm"], ["instellingen/toestellen", "hulp-beveiliging", "Uitleg over dit scherm"], ["instellingen/mailgedrag", "hulp-mail", "Uitleg over dit scherm"], ["meer/tekenen", "hulp-tekenen", "Uitleg over dit scherm"], ["nodes", "hulp-servers", "Uitleg over Servers"]] as const) {
    await naar(page, scherm); await page.locator("#appMenuKnop").click(); await expect(uitleg).toBeVisible(); await expect(uitleg).toHaveText(tekst); await expect(uitleg).toHaveAttribute("href", `${SITE}${pagina}.html`); await expect(uitleg).toHaveAttribute("target", "_blank"); await page.keyboard.press("Escape"); await expect(page.locator("#appMenu")).toBeHidden();
  }
});

test("ook bij Hulp en op de pagina van een app", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 }); await openOp(page, "vandaag");
  await naar(page, "instellingen/hulp"); await expect(page.getByRole("link", { name: "Uitleg en filmpjes" })).toHaveAttribute("href", `${SITE}hulp.html`);
  await naar(page, "meer/papieren"); await expect(page.locator("#meerApp").getByRole("link", { name: "Uitleg" })).toHaveAttribute("href", `${SITE}hulp-papieren.html`);
});

test.describe("in het Engels", () => {
  test.use({ locale: "en-GB" });
  test("dan is de uitleg dat ook", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 768 }); await page.goto("/"); await expect(page.locator(".login-hulp")).toHaveAttribute("href", `${SITE}en/hulp-inloggen.html`);
    await openOp(page, "agenda"); await page.locator("#appMenuKnop").click(); await expect(page.locator("#appUitleg")).toHaveAttribute("href", `${SITE}en/hulp-agenda.html`);
  });
});
