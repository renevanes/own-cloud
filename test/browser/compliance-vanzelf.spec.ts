import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
test.use({ viewport: { width: 390, height: 780 } });

const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/vanzelf-${naam}.png` })); };
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));
async function open(page: Page) {
  await page.request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/compliance"); const root = page.locator('.settings-sec[data-sec="compliance"]'), dlg = page.locator("#complianceDlg"); await expect(root.locator(".meer-status")).toContainText("onderwerpen geregeld");
  const blok = (naam: string) => root.locator("details.fold", { has: page.locator("summary", { hasText: naam }) }), groep = async (naam: string) => { if (!(await root.locator("details.fold details.fold").first().isVisible())) await root.locator("details.fold > summary", { hasText: "Onderwerpen" }).click(); await root.locator("details.fold details.fold > summary", { hasText: naam }).click(); };
  return { root, dlg, groep, blok, dicht: async () => { await dlg.getByRole("button", { name: "Sluiten" }).last().click(); await vensterDicht(page); } };
}

test("van taak naar privacyverklaring op een openbare pagina", async ({ page, context }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); const { root, dlg, dicht } = await open(page);
  await expect(root.locator(".cp-taken [data-taak]")).toHaveCount(3); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "begin");
  await root.locator("[data-taken]").click(); await expect(dlg).toContainText("Staat klaar"); await shot(page, "taken"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dlg.locator('[data-taak="lijst:verwerkingen"]').click(); await expect(dlg.locator("[data-vink]").first()).toBeChecked(); await dlg.locator("summary").first().click(); await shot(page, "akkoord"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dlg.getByRole("button", { name: "Dit klopt" }).click(); await dlg.locator('[data-taak="stuk:privacyverklaring"]').click();
  await expect(dlg.locator("textarea")).toHaveValue(/Wat jij mag/); await shot(page, "verklaring"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dlg.locator("textarea").evaluate((el: HTMLTextAreaElement) => { el.value = el.value.replace(/\[[^\]]+\]/g, "Testbedrijf"); }); await dlg.getByRole("button", { name: "Vastleggen" }).click(); await expect(dlg.locator(".form-msg")).toHaveText("Vastgelegd.");
  await dlg.getByLabel("Iedereen kan hem lezen").check(); await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); await dlg.getByLabel("Mensen kunnen daar iets vragen").check(); await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); await shot(page, "openbaar");
  // Iemand van buiten leest hem en stelt een vraag.
  const buiten = await context.browser()!.newPage({ viewport: { width: 390, height: 780 } }); await buiten.goto(new URL("/d/privacy", page.url()).href); await expect(buiten.locator("h1")).toHaveText("Privacyverklaring"); await buiten.getByLabel("Je naam").fill("Anja Voorbeeld"); await buiten.getByLabel("Je mailadres").fill("anja@klant.example"); if (process.env.SCHERM) await buiten.screenshot({ path: `${process.env.SCHERM}/vanzelf-buiten.png`, fullPage: true });
  await buiten.getByRole("button", { name: "Versturen" }).click(); await expect(buiten.locator("h1")).toHaveText("Je vraag is binnen"); await buiten.close(); await dicht();
  await page.reload(); await expect(root.locator(".cp-taken [data-taak]").first()).toContainText("Beantwoord de vraag van Anja Voorbeeld"); await root.locator(".cp-taken [data-taak]").first().click(); await expect(dlg).toContainText("Binnengekomen via je openbare pagina"); await shot(page, "vraag");
  await dlg.getByRole("button", { name: "Opzoeken en antwoorden" }).click(); await dlg.getByRole("button", { name: "Antwoord klaarzetten" }).click(); await expect(dlg.locator("textarea")).toHaveValue(/Beste Anja Voorbeeld,/); await expect(dlg).toContainText("Kijk eerst of het echt deze persoon is."); await shot(page, "antwoord"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dlg.getByRole("button", { name: "Openen in Mail" }).click(); await expect(page.locator("#composeDlg, dialog[open] [name=to]").last()).toBeVisible(); await expect(page.locator("dialog[open] [name=subject]")).toHaveValue("Je vraag over je gegevens"); expect(errors).toEqual([]);
});

test("kiezen hoe zelfstandig je cloud is, en de AI die niets doet zonder model", async ({ page }) => {
  const { root, dlg, blok, groep, dicht } = await open(page); await blok("Wat je cloud zelf doet").locator("summary").click(); await shot(page, "zelf"); expect(await past(page, '.settings-sec[data-sec="compliance"]')).toEqual([]);
  await root.locator('[data-zelf="lijsten"]').click(); await expect(dlg.getByLabel("Staat klaar, jij keurt goed")).toBeChecked(); await dlg.getByLabel("Gaat vanzelf").check(); await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); await shot(page, "lijsten"); await dicht(); await expect(root.locator('[data-zelf="lijsten"]')).toContainText("Gaat vanzelf");
  await root.locator("[data-ai]").click(); await expect(dlg.getByLabel("Je eigen AI")).toBeChecked(); await shot(page, "ai"); await dicht(); await root.locator("[data-gedaan]").click(); await expect(dlg).toContainText("Nog niets."); await dicht();
  await groep("Afspraken"); await root.locator('[data-onderwerp="kader"]').click(); await dlg.getByText("Hulp van AI").click(); await dlg.getByLabel("Wat moet erin of anders?").fill("Noem het papieren archief"); await dlg.getByRole("button", { name: "Schrijven" }).click(); await expect(dlg.locator(".cp-ai [role=alert]")).toContainText("taalmodel"); await shot(page, "hulp"); expect(await past(page, "#complianceDlg")).toEqual([]);
});

test("een datalek: de melding staat klaar, en melden telt meteen", async ({ page }) => {
  const { root, dlg, blok } = await open(page); await blok("Lijsten en stukken").locator("summary").click(); await root.locator('[data-lijst="voorvallen"]').click(); await dlg.getByRole("button", { name: "Voorval opschrijven" }).click(); await dlg.getByLabel("Wat is er gebeurd?").fill("Mail naar de verkeerde klant"); await dlg.getByRole("button", { name: "Opslaan" }).click();
  await dlg.locator("[data-rij]").click(); await dlg.getByRole("button", { name: "Melding voorbereiden" }).click(); await expect(dlg.locator('[data-tekst="ap"]')).toHaveValue(/Mail naar de verkeerde klant/); await shot(page, "melding"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dlg.getByRole("button", { name: "Gemeld", exact: true }).click(); await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); await expect(dlg.getByLabel("Gemeld bij de Autoriteit Persoonsgegevens op")).not.toHaveValue("");
});
