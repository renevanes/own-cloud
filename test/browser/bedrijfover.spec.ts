import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { schermen } from "../helpers/hoogte.js";

test.use({ serviceWorkers: "block", viewport: { width: 360, height: 740 } }); // anders gaan de vragen buiten page.route om
test.beforeEach(({ page }) => page.addInitScript(volgLaden));
const buiten = (page: Page) => page.evaluate(`(async () => await ${meet})()`), LANG = "Coöperatieve Vereniging van Burgemeester van der Heijden-Oosterhuis";
const foto = async (page: Page, n: string) => { if (process.env.KIJK) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.KIJK}/bedrijf-${n}.png` }); } };
/** Hoe lang het scherm is zoals je het opent. `buiten` klapt alles open, en "Hangt samen met" blijft dan open staan als het scherm zelf zich opnieuw tekent. */
const kort = async (page: Page) => { await page.locator(".verband details").evaluateAll((l) => { for (const d of l) (d as HTMLDetailsElement).open = false; }); expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await buiten(page)).toEqual([]); };
const logIn = async (page: Page) => { await page.goto("/#instellingen/bedrijfover"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
/** Een venster dat dichtgaat doet een stap terug in de geschiedenis: wacht daarop voordat je zelf ergens heen gaat of opnieuw laadt. */
const rust = (page: Page) => expect.poll(() => page.evaluate(() => history.state?.venster ?? null)).toBeNull();

test("een heel bedrijf overzetten: akkoord van de beheerder, kiezen, ophalen en afronden", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => void d.accept());
  await request.post("/__test/reset"); const { dienst } = await (await request.post("/__test/bedrijf-over", { data: { knop: true } })).json(); await logIn(page);
  const scherm = page.locator('.settings-sec[data-sec="bedrijfover"]'), dlg = page.locator("#bedrijfoverDlg"), klik = (naam: string) => scherm.getByRole("button", { name: naam, exact: true }).click();
  await expect(scherm.locator('a[href="https://aanbieder.test/privacy"]')).toBeVisible(); await foto(page, "begin"); await kort(page);

  // Bij Microsoft inloggen, op de pagina van de aanbieder nakijken voor welke cloud het is, en akkoord geven.
  await klik("Inloggen bij Microsoft"); await foto(page, "akkoord"); const los = await page.context().newPage(), ja = async (adres: string | null) => (await (await request.post("/__test/bedrijf-over-ja", { data: { adres } })).json()).naar as string;
  await los.goto(await ja(await dlg.locator("a.btn").getAttribute("href"))); await expect(los.locator(".cloud")).toHaveText(/^cloud\.klant\d+\.test$/); await los.goto(await ja(await los.locator("a.knop").getAttribute("href"))); expect(los.url()).toContain(dienst);
  await dlg.locator("[name=code]").fill(await los.locator(".code").innerText()); await los.close(); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden();

  // Eerst kiezen: er is nog niets opgehaald.
  await expect(scherm).toContainText("Er is nog niets opgehaald", { timeout: 20_000 }); await foto(page, "kiezen"); await kort(page);
  await scherm.locator("[data-open=mensen]").click(); const lijst = dlg.locator(".bedrijf-lijst > li"); await expect(lijst).toHaveCount(4); await foto(page, "mensen");
  await dlg.locator("input[type=search]").fill("noor"); await expect(lijst).toHaveCount(1); await lijst.locator("[data-mee]").uncheck(); await expect(lijst).toContainText("Komt niet mee"); await dlg.locator("input[type=search]").fill("");
  await lijst.filter({ hasText: "Info" }).locator("[data-meer]").click(); await dlg.locator("[value=postvak]").check(); await expect(dlg.locator("[name=lokaal]")).toHaveValue("info"); await foto(page, "keuze"); await dlg.locator("button.primary").click(); await expect(lijst.filter({ hasText: "Info" })).toContainText("Gedeeld postvak info@");
  await lijst.filter({ hasText: "Eva" }).locator("[data-meer]").click(); await dlg.locator("[value=bestaand]").check(); await dlg.locator("button.primary").click(); await expect(lijst.filter({ hasText: "Eva" })).toContainText("Komt bij"); await dlg.locator("[data-sluit]").click();
  await scherm.locator("[data-open=schijven]").click(); await expect(lijst).toContainText("Komt niet mee"); await lijst.locator("[data-mee]").check(); await expect(lijst).toContainText("Nieuwe groep, met wie er daar bij kon (1)"); await foto(page, "schijven"); await dlg.locator("[data-sluit]").click();
  await scherm.locator("[data-open=delen]").click(); await dlg.locator("[name=vanaf]").selectOption({ index: 2 }); await foto(page, "delen"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await expect(scherm.locator("[data-open=delen]")).toContainText("mail vanaf");

  // Beginnen: wie nieuw is krijgt een link, en daarna loopt het vanzelf.
  await expect(scherm.locator("[data-open=mensen]")).toContainText("3 van 4 mensen"); await klik("Overzetten beginnen"); const links = page.locator("#veelDlg"); await expect(links).toContainText("Jan Smit"); await expect(links.locator("[data-kopie]")).toHaveCount(1); await links.locator("button.primary").click();
  // In het echt kijkt de cloud elke halve minuut verder; hier vraagt de proef erom.
  const verder = (tekst: string) => expect(async () => { await request.post("/__test/bedrijf-over-ronde"); await expect(scherm).toContainText(tekst, { timeout: 3500 }); }).toPass({ timeout: 25_000 });
  await verder("Alles is binnen"); await expect(scherm).toContainText("Hier staan nu 4 mails en 2 bestanden."); await foto(page, "binnen"); await kort(page);
  await scherm.locator("[data-open=mensen]").click(); await expect(lijst.filter({ hasText: "Jan" })).toContainText("2 mails"); await foto(page, "stand"); await dlg.locator("[data-sluit]").click();

  // De eigenaar kwam zelf ook mee en ziet dat, net als ieder ander.
  await rust(page);
  await page.goto("/#instellingen/overgezet"); const mijn = page.locator('.settings-sec[data-sec="overgezet"]'); await expect(mijn).toContainText("eva@bakkerij.test"); await expect(mijn).toContainText("1 mail"); await foto(page, "mijn"); await kort(page);
  await page.goto("/#instellingen/bedrijfover"); await klik("Afronden"); await verder("is overgezet: 3 mensen"); await foto(page, "klaar"); await kort(page); expect(fouten).toEqual([]);
});

test("zonder de knop van een aanbieder: zelf aanmelden, en stoppen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => void d.accept());
  await request.post("/__test/reset"); const { tenant, app, geheim } = await (await request.post("/__test/bedrijf-over", { data: {} })).json(); await logIn(page);
  const scherm = page.locator('.settings-sec[data-sec="bedrijfover"]'); await expect(scherm).toContainText("Inloggen met één knop kan nog niet"); await expect(scherm.locator("[data-inloggen]")).toHaveCount(0); await foto(page, "zonder");
  await scherm.locator("summary", { hasText: "Zelf aanmelden" }).click(); await foto(page, "zelf"); expect(await buiten(page)).toEqual([]);
  await scherm.locator("[name=tenant]").fill(tenant); await scherm.locator("[name=id]").fill(app); await scherm.locator("[name=geheim]").fill("fout-geheim-1"); await scherm.locator("[data-eigen] button.primary").click(); await expect(scherm.locator("[data-eigen] .error")).not.toBeEmpty();
  await scherm.locator("[name=geheim]").fill(geheim); await scherm.locator("[data-eigen] button.primary").click(); await expect(scherm).toContainText("Er is nog niets opgehaald", { timeout: 20_000 });
  await scherm.locator("button[data-stop]").click(); await expect(scherm).toContainText("is gestopt"); expect(fouten).toEqual([]);
});

test("lange namen en alles wat mis kan gaan past, ook in het Engels", async ({ page, request }) => {
  await request.post("/__test/reset"); await request.post("/__test/bedrijf-over", { data: {} });
  const mens = (id: number, o: object) => ({ id, naam: LANG, adres: "penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test", uit: false, doel: "nieuw", lokaal: "penningmeester.oudercommissie", hier: null, stand: "", fout: null, leest: false, mail: { hier: 0, nog: 0, mis: 0 }, bestanden: null, ...o });
  const mensen = [mens(1, {}), mens(2, { doel: "bestaand", hier: { id: 1, naam: LANG, adres: "" } }), mens(3, { doel: "postvak" }), mens(4, { doel: "niet", uit: true }), mens(5, { stand: "bezig", fout: "Het postvak van deze persoon kan nu niet worden gelezen. We proberen het later vanzelf opnieuw." }), mens(6, { stand: "bezig", mail: { hier: 123456, nog: 65432, mis: 1 }, bestanden: { hier: 98765, nog: 4321 } }), mens(7, { stand: "klaar" })];
  await page.route("**/api/bedrijfover/mensen?*", (r) => r.fulfill({ json: { meer: true, wie: [{ id: 1, naam: LANG, adres: "penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test" }], mensen } }));
  await page.route("**/api/bedrijfover/schijven?*", (r) => r.fulfill({ json: { meer: true, groepen: [{ id: 9, naam: LANG }], schijven: [{ id: 1, naam: LANG, grootte: 1, leden: 123, doel: "nieuw", groep: null, groepId: null, stand: "", fout: null, bestanden: null }, { id: 2, naam: LANG, grootte: 1, leden: 0, doel: "groep", groep: LANG, groepId: 9, stand: "bezig", fout: "Hier kan de cloud nu niet bij.", bestanden: null }] } }));
  await page.route("**/api/bedrijfover", (r) => r.fulfill({ json: { reden: null, via: { privacy: "https://aanbieder.test/privacy" }, rechten: ["User.Read.All", "GroupMember.Read.All", "Sites.Read.All"], domein: "basisscholengemeenschap.voorbeeld.test", stand: { naam: LANG, stand: "loopt", delen: { mail: true, agenda: true, contacten: true, taken: true, bestanden: true, vanaf: "2020-02-03" }, kan: { mail: true, agenda: true, contacten: false, taken: false, bestanden: true }, mist: ["contacten", "taken"], tot: Date.now() + 864e5, gelezen: 1, gemaakt: 1, gestart: 1, binnen: null, afronden: null, klaar: null, fout: "Microsoft weigert de toegang. Laat de beheerder nog een keer akkoord geven.", opnieuw: true, via: "dienst", mensen: { alle: 1234, mee: 1200, nieuw: 1, wacht: 12, bezig: 3, klaar: 1, mis: 12, mail: 1 }, schijven: { alle: 123, mee: 100, wacht: 1, bezig: 1, klaar: 0 }, mail: { hier: 1234567, nog: 7654321, mis: 123 }, bestanden: { hier: 1234567, nog: 7654321, mis: 0 } } } }));
  await logIn(page); const scherm = page.locator('.settings-sec[data-sec="bedrijfover"]'), dlg = page.locator("#bedrijfoverDlg"), past = () => dlg.evaluate((d) => d.scrollWidth <= d.clientWidth);
  for (const taal of ["nl", "en"]) {
    await rust(page); await page.context().addCookies([{ name: "taal", value: taal, url: page.url() }]); await page.reload(); await expect(scherm.locator("[data-open=mensen]")).toBeVisible(); await foto(page, `mis-${taal}`); expect(await buiten(page)).toEqual([]);
    for (const wat of ["mensen", "schijven"]) { await scherm.locator(`[data-open=${wat}]`).click(); await expect(dlg.locator(".bedrijf-lijst > li").first()).toBeVisible(); await foto(page, `mis-${wat}-${taal}`); expect(await past()).toBe(true); await dlg.locator("[data-meer]").first().click(); await foto(page, `mis-${wat}-keuze-${taal}`); expect(await past()).toBe(true); await dlg.locator("[data-sluit]").click(); }
    await scherm.locator("[data-open=delen]").click(); await foto(page, `mis-delen-${taal}`); expect(await past()).toBe(true); await dlg.locator("[data-sluit]").click();
  }
});

test("de aanbieder zet het open bij Aanbod, en ziet wat hij bij Microsoft moet instellen", async ({ page }) => {
  const { proefDienst } = await import("../helpers/dienst.js"), d = await proefDienst({ BROKER_PRIVACY_URL: "https://aanbieder.test/privacy" });
  try {
    const eva = d.medewerker("eigenaar", "Eva").auth; await page.addInitScript((t) => sessionStorage.setItem("eigen-dienst-staff", t), eva.replace("Staff ", "")); await page.goto(`${d.url}/beheer/#/aanbod`);
    const vak = page.locator("#microsoftBedrijf"); await expect(vak.locator("[data-terug]")).toHaveValue(`${d.url}/microsoft/terug`); await page.locator("summary", { hasText: "Een bedrijf overzetten" }).click(); await expect(vak).toContainText("Mail.Read"); if (process.env.KIJK) await vak.screenshot({ path: `${process.env.KIJK}/bedrijf-aanbod.png` });
    await vak.locator("[name=stand]").selectOption("proef"); await vak.locator("[name=proef]").fill("bakkerij.test"); await vak.locator("[name=id]").fill("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"); await vak.locator("[name=geheim]").fill("geheim-van-microsoft"); await vak.locator("button.primary").click();
    await expect(vak.locator("[name=geheim]")).toHaveAttribute("placeholder", "Ongewijzigd"); await expect(vak.locator("[name=geheim]")).toHaveValue(""); await page.reload(); await expect(vak.locator("[name=proef]")).toHaveValue("bakkerij.test"); expect(await page.content()).not.toContain("geheim-van-microsoft");
  } finally { await d.stop(); }
});
