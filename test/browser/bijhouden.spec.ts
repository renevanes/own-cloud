import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

test.use({ serviceWorkers: "block" }); // anders gaan de vragen buiten page.route om
test.beforeEach(({ page }) => page.addInitScript(volgLaden));
const LANG = "Gezamenlijke agenda van Burgemeester van der Heijden-Oosterhuis";
/** Wat er buiten zijn kader loopt op dit scherm. */
const buiten = (page: Page) => page.evaluate(`(async () => await ${meet})()`);

test("agenda en contacten bijhouden: inloggen bij Google, kiezen, overnemen en opruimen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => void d.accept());
  await request.post("/__test/reset"); const { geheim } = await (await request.post("/__test/drive")).json(); await request.post("/__test/google-account"); await page.setViewportSize({ width: 390, height: 780 });
  await page.addInitScript(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => { (window as unknown as { geplakt: string }).geplakt = t; } } }); });
  await page.goto("/#instellingen/bijhouden"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="bijhouden"]'), dlg = page.locator("#bijhoudenDlg"), geplakt = () => page.evaluate(() => (window as unknown as { geplakt: string }).geplakt);
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.KIJK}/bij-${n}.png` }); } };
  await foto("leeg"); await scherm.locator("[data-koppel]").click(); await expect(dlg.locator("[data-dienst]")).toHaveCount(10); await foto("diensten");
  await dlg.locator("[data-telefoon]").click(); await expect(page).toHaveURL(/instellingen\/telefoon$/); await page.goBack(); await scherm.locator("[data-koppel]").click();
  const kop = page.locator("#koppelDlg"); await dlg.locator("[data-dienst=google-agenda]").click(); await expect(kop.locator(".howto li")).toHaveCount(5); await foto("stappen"); await kop.locator("[name=id]").fill("client-1"); await kop.locator("[name=geheim]").fill(geheim); await kop.locator("button.primary").click();
  const toestemming = async () => { const { url } = await (await request.post("/__test/drive-ja", { data: { adres: await kop.locator("a.google-knop").getAttribute("href") } })).json(); await kop.locator("[name=code]").fill(/<h2>([\d ]+)<\/h2>/.exec(await (await request.get(url)).text())![1]); await kop.locator("button.primary").click(); await expect(kop).toBeHidden(); };
  await toestemming(); await expect(scherm).toContainText("Gevonden: 2 agenda's, 1 adresboek, 2 takenlijsten.", { timeout: 15_000 }); await foto("gevonden");

  await scherm.locator("button[data-kies]").click(); await expect(dlg.locator("[name=plek]:checked")).toHaveCount(4); await foto("kiezen"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden();
  await expect(scherm).toContainText("Voor het laatst gekeken om", { timeout: 15_000 }); await foto("binnen"); expect(await buiten(page)).toEqual([]);
  // Ook te zien bij Agenda zelf, waar je er niets in kunt wijzigen.
  await page.goto("/#agenda"); await expect(page.getByText("Tandarts").first()).toBeVisible({ timeout: 15_000 }); await page.locator("#dayList [data-agendas]").first().click(); const agendas = page.locator("#gezinDlg"); await expect(agendas).toContainText("Wordt vanzelf bijgehouden"); await foto("agendas");
  await agendas.locator("li", { hasText: "Privé" }).locator("[data-meer]").click(); await expect(agendas).toContainText("Komt van Google, ik@voorbeeld.test"); await foto("agenda"); await agendas.locator('a[href="#instellingen/bijhouden"]').click(); await expect(scherm).toBeVisible();
  if (await agendas.isVisible()) await page.keyboard.press("Escape");

  await scherm.locator("[data-lijst]").click(); await foto("lijst"); await dlg.locator("[data-plek]", { hasText: "Privé" }).click(); await expect(dlg).toContainText("3 afspraken"); await foto("plek"); await dlg.locator("[data-overnemen]").click(); await expect(dlg).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("body")).toContainText("Dit is nu je eigen agenda"); await expect(scherm.locator("[data-kies]")).toContainText("1 adresboek, 2 takenlijsten");
  // Drive er later bij: de app bij Google is er al, dus alleen inloggen.
  await vensterDicht(page); await page.goto("/#instellingen/googledrive"); const drive = page.locator('.settings-sec[data-sec="googledrive"]'); await drive.locator("[data-koppel]").click(); await page.locator("#gdriveDlg [data-app]").click(); await expect(kop.locator("a.google-knop")).toBeVisible(); await foto("inloggen"); await toestemming();
  await expect(drive).toContainText("Er komen 4 bestanden mee", { timeout: 15_000 }); expect(fouten).toEqual([]);
});

test("agenda en contacten bijhouden: Nextcloud met een adres en een wachtwoord", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/reset"); const { adres } = await (await request.post("/__test/nextcloud")).json(); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#instellingen/bijhouden"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="bijhouden"]'), dlg = page.locator("#bijhoudenDlg"), kop = page.locator("#koppelDlg"), foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.KIJK}/nc-${n}.png` }); } };
  await scherm.locator("[data-koppel]").click(); await dlg.locator("[data-dienst=dav-nextcloud]").click(); await expect(kop.locator("[name=adres]")).toBeVisible(); await foto("formulier");
  await kop.locator("[name=adres]").fill(adres); await kop.locator("button.primary").click(); await expect(kop.locator("a.btn")).toHaveAttribute("href", /login\/v2\/flow/); await foto("inloggen"); await kop.locator('[data-act="sluit"]').click();
  // Nog niet ingelogd: weghalen, en het met een eigen app-wachtwoord doen.
  const { token } = await (await request.post("/api/login", { data: { password: "browser-test-password" } })).json(), headers = { authorization: `Bearer ${token}` }; for (const k of (await (await request.get("/api/koppelingen", { headers })).json()).koppelingen) await request.delete(`/api/koppelingen/${k.id}`, { headers });
  await scherm.locator("[data-koppel]").click(); await dlg.locator("[data-dienst=dav-nextcloud]").click(); await kop.locator("[name=adres]").fill(adres); await kop.locator("summary", { hasText: "app-wachtwoord" }).click(); await foto("zelf"); await kop.locator("[name=gebruiker]").fill("ik@voorbeeld.test"); await kop.locator("[name=wachtwoord]").fill("fout"); await kop.locator("button.primary").click(); await expect(kop.locator(".error")).toContainText("app-wachtwoord"); await foto("fout");
  await kop.locator("[name=wachtwoord]").fill("app-1234"); await kop.locator("button.primary").click(); await expect(kop).toBeHidden(); await expect(scherm).toContainText("Gevonden: 1 agenda, 1 adresboek.", { timeout: 15_000 });
  await scherm.locator("button[data-kies]").click(); await dlg.locator("button.primary").click(); await expect(scherm).toContainText("Voor het laatst gekeken om", { timeout: 15_000 }); await page.goto("/#contacten"); await expect(page.getByText("Karel Klein")).toBeVisible({ timeout: 15_000 });
  // Lange namen, en alles wat mis kan gaan tegelijk.
  const plek = (o: object) => ({ id: 1, soort: "agenda", naam: LANG, kleur: null, eigen: false, voorstel: true, aan: true, doel: 1, weg: true, wacht: false, gelukt: Date.now(), fout: "Dit staat daar niet meer. Wat hier al is, blijft staan.", mis: 12, aantal: 1234, hierWeg: 3, dubbel: LANG, ...o });
  await page.route("**/api/bijhouden", (r) => r.fulfill({ json: { reden: null, omgevingen: [{ id: 1, naam: LANG }, { id: 2, naam: "Werk" }], bronnen: [{ id: "x", naam: "Google, penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test", dienst: "Google", gekozen: true, lezen: false, stil: false, opnieuwAanmelden: true, fout: "De aanmelding geldt niet meer. Meld je opnieuw aan.", wissen: true, omgeving: null, plekken: [plek({}), plek({ id: 2, soort: "contacten", hierWeg: 1 }), plek({ id: 3, soort: "taken" })] }] } }));
  await page.setViewportSize({ width: 360, height: 780 }); await page.goto("/#instellingen/bijhouden"); await expect(scherm).toContainText("Bij 3 lukt het niet"); await foto("mis"); expect(await buiten(page)).toEqual([]);
  const past = () => dlg.evaluate((d) => d.scrollWidth <= d.clientWidth); await scherm.locator("[data-lijst]").click(); await foto("mis-lijst"); expect(await past()).toBe(true); await dlg.locator("[data-plek]").first().click(); await foto("mis-plek"); expect(await past()).toBe(true); await page.keyboard.press("Escape");
  await scherm.locator("[data-kies]").click(); await foto("mis-kiezen"); expect(await past()).toBe(true); expect(fouten).toEqual([]);
});
