import { expect, test } from "@playwright/test";
import { naar, openOp } from "./toestel.js";

/** De weg naar de uitleg op de openbare site (web/features/uitleg.js): bij elk scherm de goede pagina, en niets over wie je bent. */
const SITE = "https://renevanes.github.io/own-cloud/";
test.beforeEach(({ request }) => request.post("/__test/reset"));

test("computer: het vraagteken in de zijbalk volgt het scherm waar je bent", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 768 }); await openOp(page, "mail");
  const knop = page.locator(".uitleg-balk"); await expect(knop).toBeInViewport({ ratio: 1 }); await expect(knop).toHaveAttribute("href", `${SITE}hulp-mail.html`); await expect(knop).toHaveAttribute("target", "_blank");
  for (const [scherm, pagina] of [["bestanden", "hulp-bestanden"], ["instellingen/toestellen", "hulp-beveiliging"], ["instellingen/mailgedrag", "hulp-mail"], ["meer/tekenen", "hulp-tekenen"], ["nodes", "hulp-servers"]]) { await naar(page, scherm); await expect(knop).toHaveAttribute("href", `${SITE}${pagina}.html`); }
});

test("telefoon: bij instellingen in de kop, op de pagina van een app, bij Hulp en bij het inloggen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 }); await page.goto("/"); await expect(page.locator(".login-hulp")).toHaveAttribute("href", `${SITE}hulp-inloggen.html`);
  await openOp(page, "vandaag"); const kop = page.locator("#kopUitleg"); await expect(page.locator("#kopTandwiel")).toBeVisible(); await expect(kop).toBeHidden();
  await naar(page, "instellingen/agendakeuzes"); await expect(kop).toBeVisible(); await expect(kop).toHaveAttribute("href", `${SITE}hulp-agenda.html`); await expect(page.locator("#kopTandwiel")).toBeHidden();
  await naar(page, "instellingen/hulp"); await expect(page.getByRole("link", { name: "Uitleg en filmpjes" })).toHaveAttribute("href", `${SITE}hulp.html`);
  await naar(page, "meer/papieren"); await expect(page.locator("#meerApp").getByRole("link", { name: "Uitleg" })).toHaveAttribute("href", `${SITE}hulp-papieren.html`);
});

test.describe("in het Engels", () => {
  test.use({ locale: "en-GB" });
  test("dan is de uitleg dat ook", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 768 }); await page.goto("/"); await expect(page.locator(".login-hulp")).toHaveAttribute("href", `${SITE}en/hulp-inloggen.html`);
    await openOp(page, "agenda"); await expect(page.locator(".uitleg-balk")).toHaveAttribute("href", `${SITE}en/hulp-agenda.html`);
  });
});
