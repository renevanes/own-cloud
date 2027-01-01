import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { volgLaden } from "../helpers/kaders.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
import { past } from "./toestel.js";

const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/rechten-${naam}.png` })); };
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
let kop: Record<string, string>, ids: Record<string, number>;
test.use({ viewport: { width: 390, height: 780 } });
test.beforeEach(async ({ request, page }) => {
  const { token } = await (await request.post("/__test/reset")).json(); kop = { authorization: `Bearer ${token}` }; ids = {};
  for (const name of ["Sanne", "Tim"]) ids[name] = (await (await request.post("/api/users", { headers: kop, data: { name, localpart: name.toLowerCase(), password: `${name.toLowerCase()}-password` } })).json()).user.id;
  ids.winkel = (await (await request.post("/api/groepen", { headers: kop, data: { naam: "Winkel", leden: [{ id: ids.Tim }] } })).json()).id;
  await page.addInitScript(volgLaden);
});

test("de eigenaar zet een app uit voor één persoon, geeft een rol en maakt er zelf een", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await login(page, "owner", "browser-test-password"); await page.goto("/#instellingen/beschermen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/rechten"]').click();
  const root = page.locator('.settings-sec[data-sec="rechten"]'), dlg = page.locator("#rechtenDlg"), punt = (id: string) => dlg.locator(`[data-punt="${id}"]`);
  await expect(root.locator(`[data-wie="${ids.Sanne}"]`)).toContainText("Lid"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "scherm"); await past(page, "scherm");
  await root.locator(`[data-wie="${ids.Sanne}"]`).click(); await expect(dlg.locator("h3")).toHaveText("Sanne"); await shot(page, "persoon");
  await dlg.locator("summary", { hasText: "Apps" }).click(); await punt("app-fotos").uncheck(); await expect(dlg.getByRole("status")).toHaveText("Opgeslagen."); await expect(punt("app-fotos")).toBeFocused(); await expect(dlg.locator(".recht", { hasText: "Foto's" }).first()).toContainText("Apart gekozen"); await shot(page, "apps"); await past(page, "persoon");
  await dlg.locator('[name="rol"]').selectOption("mail-agenda"); await expect(dlg).toContainText("De andere apps staan uit."); await expect(punt("app-bestanden")).not.toBeChecked(); await expect(dlg.locator('[name="tot"]')).toHaveCount(0);
  await dlg.locator('[name="rol"]').selectOption("betaler"); await dlg.locator('[name="tot"]').fill(`${new Date().getFullYear() + 1}-12-31`); await dlg.locator('[name="tot"]').blur(); await expect(dlg.getByRole("status")).toHaveText("Opgeslagen."); await dlg.locator("summary", { hasText: "Meekijken" }).click(); await expect(punt("recht-kosten")).toBeChecked(); await shot(page, "rol");
  await dlg.getByRole("button", { name: "Alles weer volgens de rol" }).click(); await expect(dlg.getByRole("button", { name: "Alles weer volgens de rol" })).toHaveCount(0);
  await dlg.getByRole("button", { name: "Klaar" }).click(); await vensterDicht(page); await expect(root.locator(`[data-wie="${ids.Sanne}"]`)).toContainText("Betaler tot en met");
  // Een eigen rol, om te beginnen met wat een andere rol mag.
  await root.locator("summary", { hasText: "Rollen" }).click(); await shot(page, "rollen"); await root.getByRole("button", { name: "Nieuwe rol" }).click(); await dlg.getByLabel("Naam").fill("Stagiair"); await dlg.getByLabel("Begin met").selectOption("tijdelijk"); await shot(page, "nieuw"); await dlg.getByRole("button", { name: "Maken" }).click();
  await expect(dlg.locator("h3")).toHaveText("Stagiair"); await punt("app-kluis").uncheck(); await expect(dlg.getByRole("status")).toHaveText("Opgeslagen."); await dlg.locator("summary", { hasText: "Delen, mailen" }).click(); await expect(punt("koppelen")).not.toBeChecked(); await shot(page, "eigenrol"); await past(page, "eigen rol"); await dlg.getByRole("button", { name: "Klaar" }).click(); await vensterDicht(page);
  await root.locator("summary", { hasText: "Groepen" }).click(); await root.locator(`[data-wie="${ids.winkel}"]`).click(); await dlg.locator('[name="rol"]').selectOption({ label: "Stagiair" }); await expect(dlg).toContainText("bepaal alleen jij wie er in deze groep zit"); await shot(page, "groep"); await dlg.getByRole("button", { name: "Klaar" }).click(); await vensterDicht(page);
  await page.goto(`/#instellingen/rechten/${ids.Tim}`); await expect(dlg.locator("h3")).toHaveText("Tim"); await dlg.locator("summary", { hasText: "Apps" }).click(); await expect(dlg.locator(".recht", { hasText: "Kluis" }).first()).toContainText("Door de groep Winkel"); await dlg.getByRole("button", { name: "Klaar" }).click(); await vensterDicht(page);
  await root.locator("summary", { hasText: "Rollen" }).click(); await root.locator("[data-rol^=eigen]").click(); await dlg.getByRole("button", { name: "Verwijderen" }).click(); await expect(dlg.getByRole("status")).toContainText("Deze rol is nog van Winkel");
  await dlg.getByRole("button", { name: "Klaar" }).click(); await vensterDicht(page); await root.locator('[data-wie="iedereen"]').click(); await dlg.locator("summary", { hasText: "Apps" }).click(); await expect(dlg.locator('[name="rol"], [data-punt="apps-overig"]')).toHaveCount(0); await shot(page, "iedereen");
  expect(errors).toEqual([]);
});

test("wie iets niet mag ziet het niet, ook niet als de app al openstond", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const zet = (wie: number, data: unknown) => request.put(`/api/rechten/van/${wie}`, { headers: kop, data });
  await login(page, "sanne", "sanne-password"); await page.goto("/#fotos"); await expect(page.locator('.tabs [data-tab="fotos"]')).toBeVisible(); await expect(page.locator("#assistentKnop")).toBeVisible();
  await zet(ids.Sanne, { rol: "mail-agenda" }); await expect(page.locator('.tabs [data-tab="fotos"]')).toBeHidden({ timeout: 20_000 }); await expect(page.locator("#tab-meer")).toBeVisible(); await expect(page.locator("#assistentKnop")).toBeHidden();
  await expect(page.locator('#meerList [data-tegel="mail"]')).toBeVisible(); await expect(page.locator('#meerList [data-tegel="bestanden"], #meerList [data-tegel="kluis"]')).toHaveCount(0); await shot(page, "meer");
  await page.goto("/#vandaag"); await expect(page.locator('#tab-vandaag [data-blok="agenda"]')).toBeVisible(); await expect(page.locator('#tab-vandaag [data-blok="taken"]')).toBeHidden(); await expect(page.locator("#tab-vandaag .error:visible")).toHaveCount(0); await shot(page, "vandaag");
  await page.goto("/#bestanden"); await expect(page.locator("#tab-meer")).toBeVisible(); await expect(page.getByRole("status").filter({ hasText: "Deze app staat voor jou uit." })).toBeVisible();
  await page.goto("/#instellingen/perapp"); const lijst = page.locator('.settings-sec:not([hidden])'); await expect(lijst.locator('a[href="#instellingen/mailkeuzes"]')).toBeVisible(); await expect(lijst.locator('a[href="#instellingen/fotokeuzes"], a[href="#instellingen/assistent"]')).toHaveCount(0);
  await page.goto("/#instellingen/ik"); await expect(lijst.locator('a[href="#instellingen/rechten"]')).toHaveCount(0); await lijst.locator('a[href="#instellingen/watmag"]').click(); const mij = page.locator('.settings-sec[data-sec="watmag"]');
  await expect(mij).toContainText("Je rol is Alleen mail en agenda."); await mij.locator("summary", { hasText: "Dit doe je zelf" }).click(); await expect(mij).toContainText("Je eigen oude mail ophalen"); await mij.locator("summary", { hasText: "Dit vraag je de eigenaar" }).click(); await expect(mij).toContainText("Mensen toevoegen, de maandgrens bevestigen en de volle kluis horen bij de eigenaar."); await expect(mij.locator('a[href="#instellingen/hulp"]')).toBeVisible(); await mij.locator("summary", { hasText: "Dit staat voor jou uit" }).click(); await expect(mij).toContainText("Foto's"); await shot(page, "watmag"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await expect(page.getByText("Probleem kopiëren")).toHaveCount(0); await past(page, "wat jij mag");
  await zet(ids.Sanne, { rol: "lid" }); await expect(page.locator('.tabs [data-tab="fotos"]')).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test("een controleur kijkt mee zonder iets te kunnen wijzigen", async ({ page, request }) => {
  await request.put(`/api/rechten/van/${ids.Sanne}`, { headers: kop, data: { rol: "controleur" } }); await login(page, "sanne", "sanne-password"); await page.goto("/#instellingen/ik"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/rechten"]').click();
  const root = page.locator('.settings-sec[data-sec="rechten"]'), dlg = page.locator("#rechtenDlg"); await root.locator(`[data-wie="${ids.Tim}"]`).click(); await dlg.locator("summary", { hasText: "Apps" }).click(); await expect(dlg.locator('[data-punt="app-mail"]')).toBeDisabled(); await expect(dlg.locator('[name="rol"]')).toBeDisabled();
  await dlg.getByRole("button", { name: "Klaar" }).click(); await vensterDicht(page); await root.locator("summary", { hasText: "Rollen" }).click(); await expect(root.getByRole("button", { name: "Nieuwe rol" })).toHaveCount(0);
});
