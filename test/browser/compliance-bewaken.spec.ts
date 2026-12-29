import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
test.use({ viewport: { width: 390, height: 780 } });

const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/bewaken-${naam}.png` })); };
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));
async function open(page: Page) {
  await page.request.post("/__test/reset"); await page.request.post("/__test/bewaken");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/compliance"); const root = page.locator('.settings-sec[data-sec="compliance"]'), dlg = page.locator("#complianceDlg"); await expect(root.locator(".meer-status")).toContainText("onderwerpen geregeld");
  return { root, dlg, lijsten: () => root.locator("details.fold > summary", { hasText: "Lijsten en stukken" }).click(), dicht: async () => { await dlg.getByRole("button", { name: "Sluiten" }).last().click(); await vensterDicht(page); } };
}

test("nieuws over lekken nakijken, en zelf woorden toevoegen", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); const { root, dlg, lijsten, dicht } = await open(page);
  await lijsten(); await expect(root.locator("[data-lekken]")).toContainText("2 berichten om na te kijken"); await root.locator("[data-lekken]").click(); await expect(dlg.locator("[data-vink]")).toHaveCount(2); await dlg.locator("summary", { hasText: "Google Chrome" }).click(); await expect(dlg.getByRole("link", { name: "Lees het hele bericht" }).first()).toHaveAttribute("href", /advisories\.ncsc\.nl/); await shot(page, "lekken"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dlg.locator('[data-vink="NCSC-2026-0002"]').uncheck(); await dlg.getByRole("button", { name: "Bijgewerkt" }).click(); await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); await expect(dlg.locator("[data-vink]")).toHaveCount(1);
  await dlg.locator("[data-vink]").uncheck(); await dlg.getByRole("button", { name: "Raakt ons niet" }).click(); await expect(dlg.locator("[role=alert]")).toHaveText("Zet eerst een vinkje bij een bericht"); await dlg.locator("[data-vink]").check(); await dlg.getByRole("button", { name: "Raakt ons niet" }).click(); await expect(dlg.getByText("Er is nu niets om na te kijken.")).toBeVisible();
  await dlg.locator("summary", { hasText: "Al nagekeken" }).click(); await expect(dlg.getByText(/^Bijgewerkt, door/)).toBeVisible(); await dlg.locator("summary", { hasText: "Waar je cloud op let" }).click(); await dlg.getByLabel("Ook letten op").fill("Adobe Acrobat"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); await dlg.locator("summary", { hasText: "Waar je cloud op let" }).click(); await expect(dlg.getByText(/Adobe Acrobat\.$/)).toBeVisible(); await shot(page, "woorden"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dicht(); await expect(root.locator("[data-lekken]")).not.toContainText("berichten"); expect(errors).toEqual([]);
});

test("iets opvallends opschrijven als voorval, met de logboeken erbij", async ({ page }) => {
  const { root, dlg, dicht } = await open(page), taak = root.locator('.cp-taken [data-taak^="signaal:"]'); await expect(taak).toContainText("40 keer vergeefs ingelogd"); await taak.click(); await shot(page, "signaal"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await dlg.getByRole("button", { name: "Opschrijven als voorval" }).click(); await expect(dlg.locator("h3")).toHaveText("Veel mislukte pogingen om in te loggen"); await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); const bewijs = dlg.locator("[data-bewijs]"); await expect(bewijs.locator(".fold-state")).toHaveText("1");
  await bewijs.locator("summary").click(); await shot(page, "bewijs"); expect(await past(page, "#complianceDlg")).toEqual([]); await expect(bewijs.getByRole("link", { name: "Downloaden" })).toHaveAttribute("href", /\/api\/compliance\/bewijs\//); await bewijs.getByRole("button", { name: "Logboeken nu bewaren" }).click(); await expect(bewijs.locator(".fold-state")).toHaveText("2");
  await dlg.getByRole("button", { name: "Terug" }).click(); await dicht(); await expect(taak).toHaveCount(0);
});

test("een verwerkersovereenkomst voor een klant, ingevuld door je cloud", async ({ page }) => {
  const { root, dlg, lijsten, dicht } = await open(page); await lijsten(); await root.locator("[data-verwerker]").click(); await expect(dlg.getByRole("link", { name: "Ondertekenen bekijken" })).toHaveAttribute("href", "#meer/tekenen"); await shot(page, "verwerker"); expect(await past(page, "#complianceDlg")).toEqual([]); await dicht();
  await page.evaluate(() => fetch("/api/uitbreidingen/tekenen", { method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ aan: true }) })); await page.reload(); await expect(root.locator(".meer-status")).toContainText("onderwerpen geregeld");
  await lijsten(); await root.locator("[data-verwerker]").click(); await dlg.getByRole("link", { name: "Overeenkomst maken" }).click(); const el = page.locator(".te-contract"); await expect(el.locator("[name=soort]")).toHaveValue("verwerker"); await expect(el.locator("[name=bedrag]")).toHaveCount(0); await expect(el.locator("[name=eind]")).toHaveCount(0); await shot(page, "contract"); expect(await past(page, ".te-contract")).toEqual([]);
  await el.getByLabel("Naam van de ander").fill("Bakkerij Jansen"); await el.locator("[name=opdracht]").fill("De loonadministratie, met namen en salarissen"); await el.getByRole("button", { name: "Tekst aanpassen" }).click(); await expect(page.locator("#teTekst")).toHaveValue(/artikel|Beveiliging[\s\S]*Iedereen logt in met een eigen account/); await shot(page, "tekst");
  await page.keyboard.press("Escape"); await el.locator("summary", { hasText: "Opzeggen, betalen en gegevens" }).click(); await el.getByLabel("Jouw naam of bedrijf").fill("Proefbedrijf"); await el.getByRole("button", { name: "Contract maken" }).click(); await expect(page.locator(".te-stuk")).toContainText("Bakkerij Jansen"); await shot(page, "stuk");
});
