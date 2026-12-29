import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
test.use({ viewport: { width: 390, height: 780 } });

const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/compliance-${naam}.png` })); };
/** Steekt er in dit vak iets uit? */
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));
async function open(page: Page) {
  await page.request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/compliance");
  const root = page.locator('.settings-sec[data-sec="compliance"]'), dlg = page.locator("#complianceDlg");
  await expect(root.locator(".meer-status")).toContainText("onderwerpen geregeld");
  const blok = (naam: string) => root.locator("details.fold", { has: page.locator("summary", { hasText: naam }) }), groep = async (naam: string) => { if (!(await root.locator("details.fold details.fold").first().isVisible())) await root.locator("details.fold > summary", { hasText: "Onderwerpen" }).click(); await root.locator("details.fold details.fold > summary", { hasText: naam }).click(); };
  return { root, dlg, groep, blok, dicht: async () => { await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page); } };
}

test("een onderwerp vastleggen met het voorstel dat klaarstaat", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { root, dlg, blok, groep, dicht } = await open(page);
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "begin");
  await groep("Beleid en afspraken"); await shot(page, "afspraken"); expect(await past(page, '.settings-sec[data-sec="compliance"]')).toEqual([]);
  await expect(blok("Beleid en afspraken").last()).toContainText("0 van 5");
  await root.locator('[data-onderwerp="kader"]').click(); await expect(dlg.locator("textarea")).toHaveValue(/Wij beschermen de gegevens/); await shot(page, "onderwerp"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dlg.locator("textarea").fill("Rene beslist, en legt het elk jaar opnieuw vast."); await dlg.getByRole("button", { name: "Vastleggen" }).click();
  await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); await expect(dlg.locator(".sv-merk").first()).toHaveText("Geregeld");
  await dlg.getByText("Waar dit bij hoort").click(); await expect(dlg).toContainText("ISO 27001: Hoofdstuk 4"); await dlg.getByRole("button", { name: "Geschiedenis" }).click(); await expect(dlg.locator("[data-geschiedenis]")).toContainText("Rene beslist"); await shot(page, "vastgelegd");
  await dicht(); await expect(blok("Beleid en afspraken").last()).toContainText("1 van 5");
  // Een onderwerp dat je cloud zelf meet: daar valt alleen bewust van af te wijken.
  await groep("Wie erbij kan"); await root.locator('[data-onderwerp="inloggen"]').click(); await expect(dlg).toContainText("Je hebt nog geen tweede inlogstap."); await expect(dlg.locator("textarea")).toBeHidden(); await shot(page, "inloggen");
  await dlg.getByText("Dit bewust zo laten").click(); await dlg.locator("textarea").fill("Alleen thuis in gebruik."); await dlg.getByRole("button", { name: "Vastleggen" }).click(); await expect(dlg.locator(".sv-merk").first()).toHaveText("Aanvaard"); await dicht();
  expect(errors).toEqual([]);
});

test("een datalek opschrijven en een risico nakijken", async ({ page }) => {
  const { root, dlg, blok, dicht } = await open(page);
  await blok("Lijsten en stukken").locator("summary").click(); await shot(page, "lijsten"); await root.locator('[data-lijst="voorvallen"]').click(); await expect(dlg).toContainText("Er staat nog niets in deze lijst.");
  await dlg.getByRole("button", { name: "Voorval opschrijven" }).click(); await dlg.getByLabel("Wat is er gebeurd?").fill("Mail naar de verkeerde klant"); await shot(page, "voorval"); await dlg.getByRole("button", { name: "Opslaan" }).click();
  await expect(dlg.locator("[data-rij]")).toContainText(/Meld dit binnen 7\d uur/); await expect(dlg.locator("[data-rij] .sv-merk")).toHaveText("Let op"); await shot(page, "voorvallen");
  await dlg.locator("[data-rij]").click(); await dlg.getByLabel("Kan het mensen schaden?").selectOption("nee"); await dlg.getByLabel("Is het afgerond?").selectOption("ja"); await expect(dlg.getByRole("button", { name: "Weghalen" })).toHaveCount(0); await dlg.getByRole("button", { name: "Opslaan" }).click();
  await expect(dlg.locator("[data-rij] .sv-merk")).toHaveText("Afgerond"); await dicht();
  await root.locator('[data-lijst="risicos"]').click(); await expect(dlg.locator("[data-rij]")).toHaveCount(13); await shot(page, "risicos"); await dlg.locator('[data-rij="wachtwoord"]').click(); await expect(dlg).toContainText("Dit is een voorstel van je cloud."); await shot(page, "risico");
  expect(await past(page, "#complianceDlg")).toEqual([]); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg.locator('[data-rij="wachtwoord"] .sv-merk')).toHaveText("Hoog"); await dicht();
});

test("normen kiezen, een maatregel overslaan en het dossier maken", async ({ page }) => {
  const { root, dlg, blok, dicht } = await open(page);
  await blok("Normen en wetten").locator("summary").click(); await shot(page, "normen"); await root.locator('[data-norm="nen7510"]').click(); await shot(page, "norm"); await dlg.getByLabel("Hier willen we aan voldoen").check(); await expect(root.locator('[data-norm="nen7510"]')).toContainText("Gekozen"); await dicht();
  await root.locator('[data-norm="cra"]').click(); await expect(dlg).toContainText("Hier zorgt de maker van Eigen Cloud voor."); await dicht();
  await blok("Lijsten en stukken").locator("summary").click(); await root.locator("[data-iso]").click(); await dlg.locator("summary", { hasText: "Techniek" }).click(); await shot(page, "iso"); await dlg.locator('[data-nr="8.30"]').click(); await dlg.locator("textarea").fill("Wij laten geen software maken."); await shot(page, "maatregel");
  await dlg.getByRole("button", { name: "Niet van toepassing" }).click(); await expect(dlg.locator('[data-nr="8.30"] .sv-merk')).toHaveText("Niet van toepassing"); expect(await past(page, "#complianceDlg")).toEqual([]); await dicht();
  await blok("Dossier voor een auditor").locator("summary").click(); await root.getByRole("button", { name: "Dossier maken" }).click(); await shot(page, "dossier"); await dlg.getByLabel("Zet er een slot op").uncheck();
  const download = page.waitForEvent("download"); await dlg.getByRole("button", { name: "Downloaden" }).click(); expect((await download).suggestedFilename()).toMatch(/^dossier-\d{4}-\d\d-\d\d\.zip$/); await dicht();
});
