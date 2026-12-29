import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
test.use({ viewport: { width: 390, height: 780 } });

const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/iso-${naam}.png` })); };
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));
async function open(page: Page) {
  await page.request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/compliance"); const root = page.locator('.settings-sec[data-sec="compliance"]'), dlg = page.locator("#complianceDlg"); await expect(root.locator(".meer-status")).toContainText("onderwerpen geregeld");
  return { root, dlg, lijsten: () => root.locator("details.fold > summary", { hasText: "Lijsten en stukken" }).click(), dicht: async () => { await dlg.getByRole("button", { name: "Sluiten" }).last().click(); await vensterDicht(page); } };
}

test("afspraken vastleggen, aanzetten voor iedereen, en ze zelf lezen, leren en melden", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); const { root, dlg, lijsten, dicht } = await open(page);
  await lijsten(); await shot(page, "lijsten"); expect(await past(page, '.settings-sec[data-sec="compliance"]')).toEqual([]); await root.locator("[data-samen]").click(); await expect(dlg.getByLabel("Aan voor iedereen")).toBeDisabled(); await dlg.getByRole("button", { name: "De afspraken lezen" }).click();
  await expect(dlg.locator("textarea").first()).toHaveValue(/Veilig werken/); await shot(page, "afspraken"); expect(await past(page, "#complianceDlg")).toEqual([]); await dlg.getByRole("button", { name: "Vastleggen" }).click(); await expect(dlg.locator(".form-msg")).toHaveText("Vastgelegd.");
  await dlg.getByRole("button", { name: "Wie ging er akkoord?" }).click(); await dlg.getByLabel("Aan voor iedereen").check(); await expect(dlg.locator(".form-msg")).toHaveText("Opgeslagen."); await expect(dlg.getByText("Nog niet akkoord")).toBeVisible(); await shot(page, "samen"); expect(await past(page, "#complianceDlg")).toEqual([]); await dicht();
  await page.goto("/#instellingen/veiligwerken"); const vw = page.locator('.settings-sec[data-sec="veiligwerken"]'), vd = page.locator("#veiligDlg"); await expect(vw.locator("[data-les]")).toHaveCount(6); await shot(page, "veiligwerken"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '.settings-sec[data-sec="veiligwerken"]')).toEqual([]);
  await vw.locator("[data-afspraken]").click(); await shot(page, "lezen"); await vd.getByRole("button", { name: "Gelezen en akkoord" }).click(); await vensterDicht(page); await expect(vw.locator(".form-msg")).toHaveText("Bedankt. Je bent akkoord."); await expect(vw.locator("[data-afspraken]")).toContainText("Klaar");
  await vw.locator('[data-les="nepmail"]').click(); await vd.locator('[name="v0"][value="0"]').check(); await vd.locator('[name="v1"][value="2"]').check(); await vd.getByRole("button", { name: "Nakijken" }).click(); await expect(vd.locator('[data-uitslag="0"]')).toContainText("Niet goed."); await shot(page, "les"); expect(await past(page, "#veiligDlg")).toEqual([]);
  await vd.locator('[name="v0"][value="1"]').check(); await vd.getByRole("button", { name: "Nakijken" }).click(); await vd.getByRole("button", { name: "Volgende les" }).click(); await expect(vd.locator("h3")).toHaveText("Wachtwoorden en inloggen"); await vd.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page); await expect(vw.locator('[data-les="nepmail"]')).toContainText("Klaar");
  await vw.locator("[data-melden]").click(); await vd.getByLabel("Waar gaat het om?").selectOption("verkeerd"); await vd.getByLabel("Wat is er gebeurd?").fill("Lijst naar verkeerde klant"); await shot(page, "melden"); expect(await past(page, "#veiligDlg")).toEqual([]);
  await vd.getByRole("button", { name: "Melden", exact: true }).click(); await vensterDicht(page); await expect(vw).toContainText("In behandeling"); await shot(page, "gemeld");
  await page.goto("/#instellingen/compliance"); await expect(root.locator(".cp-taken [data-taak]").first()).toContainText("Lijst naar verkeerde klant"); expect(errors).toEqual([]);
});

test("nalopen wie erbij kan, en een verbeterpunt opschrijven", async ({ page }) => {
  const { root, dlg, lijsten, dicht } = await open(page), anja = await page.evaluate(async () => (await (await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Anja", localpart: "anja", password: "anja-wachtwoord-1", invite: false }) })).json()).user);
  await lijsten(); await root.locator("[data-toegang]").click(); await expect(dlg.locator("[data-vink]").first()).toBeChecked(); await shot(page, "toegang"); expect(await past(page, "#complianceDlg")).toEqual([]);
  await expect(dlg.locator('[data-vink="mens:1"]')).toBeDisabled(); await dlg.locator(`[data-vink="mens:${anja.id}"]`).uncheck(); await dlg.getByRole("button", { name: "Zo klopt het" }).click(); await expect(dlg.getByText("Trek dit nog in")).toBeVisible(); await expect(dlg.getByText("Anja")).toBeVisible(); await shot(page, "nagelopen"); await dicht(); await expect(root.locator("[data-toegang]")).toContainText("Laatst gedaan op");
  await root.locator('[data-lijst="verbeteringen"]').click(); await dlg.getByRole("button", { name: "Verbeterpunt opschrijven" }).click(); await dlg.getByLabel("Wat kan er beter?").fill("Reserveplan voor stroomuitval"); await shot(page, "punt"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg.locator("[data-rij]")).toContainText("Reserveplan voor stroomuitval");
  await dlg.locator("[data-rij]").click(); await expect(dlg.locator("[data-weg]")).toHaveCount(0); await dlg.getByRole("button", { name: "Terug" }).click(); await dicht(); await root.locator('[data-lijst="doelen"]').click(); await expect(dlg.locator("[data-rij]")).toHaveCount(6); await shot(page, "doelen"); expect(await past(page, "#complianceDlg")).toEqual([]); await dicht();
  await root.locator('[data-lijst="bezittingen"]').click(); await expect(dlg.locator("[data-rij]").first()).toBeVisible(); await shot(page, "bezittingen"); expect(await past(page, "#complianceDlg")).toEqual([]);
});
