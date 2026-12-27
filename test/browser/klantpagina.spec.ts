import { test, expect, type Page } from "@playwright/test";
import { meet, meetVenster, volgLaden } from "../helpers/kaders.js";

const LANG = "Aannemersbedrijf Van der Zwaluwenburg-Hoogendoorn en Zonen B.V.", NU = new Date().toISOString().slice(0, 10);
const kiek = async (p: Page, n: string) => { if (process.env.KIJK) await p.waitForTimeout(400), await p.screenshot({ path: `${process.env.KIJK}/klantpagina-${n}.png`, fullPage: true }); expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n} past op het scherm`).toBe(true); expect(await p.evaluate(meet), n).toEqual([]); };

test("een klantpagina op de telefoon: maken, je klant geeft akkoord en vraagt iets, jij antwoordt en trekt de link in", async ({ page, request, browser }) => {
  test.setTimeout(120_000); const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(volgLaden);
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, zend = async (m: "post" | "put" | "patch", url: string, data: object = {}) => { const r = await request[m](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await zend("put", "/api/gebruik", { soort: "zelfstandige" }); await zend("put", "/api/facturen/bedrijf", { naam: "Studio Rene", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  const k = await zend("post", "/api/klanten", { naam: LANG, plaats: "Dorpsstraat 1, 1234 AB Zeist" }), regels = [{ tekst: "Ontwerp", aantal: 100000, eenheid: "uur", prijs: 9000, btw: "hoog" }];
  const o = await zend("post", "/api/offertes", { klant: k.id }); await zend("patch", `/api/offertes/${o.id}`, { regels }); await zend("post", `/api/offertes/${o.id}/klaar`, { vandaag: NU });
  const f = await zend("post", "/api/facturen", { klant: k.id }); await zend("patch", `/api/facturen/${f.id}`, { regels }); await zend("post", `/api/facturen/${f.id}/definitief`, { vandaag: NU });
  await zend("post", "/api/bestanden/map", { naam: "Tekeningen voor de verbouwing van de hele begane grond", map: null });

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/#werk/klant/${k.id}/pagina`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const dlg = page.locator("#werkDlg"), klaar = async () => { await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); };
  // Links staan nog uit: de eigenaar zet ze hier één keer aan.
  await page.locator('[data-kdoe="aanzetten"]').click(); await kiek(page, "aanzetten"); await dlg.locator("[name=password]").fill("browser-test-password"); await klaar();
  await kiek(page, "leeg"); await page.locator('[data-kdoe="maak"]').click(); await expect(dlg.locator("[name=kies]:checked")).toHaveCount(2); await kiek(page, "maken"); await klaar();
  await expect(page.locator("#klantErop li")).toHaveCount(2); await expect(page.locator(".klant-link")).toContainText("Nog niet geopend"); await kiek(page, "gemaakt");

  // Een hele map erbij, met de knop in het venster.
  await page.locator('[data-kdoe="erbij"]').click(); await kiek(page, "erbij"); await dlg.locator('[data-uit="map"]').click(); const map = page.locator("#bijlageDlg"); await map.locator("[data-map]", { hasText: "Tekeningen" }).click(); await map.locator("[data-klaar]").click(); await expect(page.locator("#klantErop li")).toHaveCount(3);
  await page.locator('[data-kdoe="instellen"]').click(); await dlg.locator("[name=tekst]").fill("Fijn dat je er bent. Hier staat alles over de verbouwing."); await kiek(page, "instellen"); await klaar();

  const url = new URL((await (await request.get(`/api/klanten/${k.id}/pagina`, { headers })).json()).pagina.link).pathname;
  const klant = await browser.newPage({ viewport: { width: 320, height: 640 }, locale: "nl-NL" }); await klant.addInitScript(volgLaden); await klant.goto(url); await expect(klant.locator("h1")).toHaveText("Studio Rene"); await expect(klant.locator("body")).toContainText("Fijn dat je er bent"); await kiek(klant, "klant");
  await klant.locator(".knop", { hasText: "Reageren" }).click(); await kiek(klant, "offerte"); await klant.locator("[name=naam]").fill("Jan"); await klant.locator('[value="ja"]').click(); await expect(klant.locator("body")).toContainText("akkoord gegaan"); await klant.getByRole("link", { name: "Terug" }).click(); await expect(klant.locator("section").first()).not.toContainText("Offerte");
  await klant.locator("summary", { hasText: "Bestanden" }).click({ trial: true }); await klant.getByRole("link", { name: /Tekeningen/ }).click(); await expect(klant.locator("body")).toContainText("Deze map is leeg"); await kiek(klant, "map"); await klant.getByRole("link", { name: "Terug" }).click();
  await klant.getByRole("link", { name: "Stel een vraag" }).click(); await klant.locator("[name=naam]").fill("Jan"); await klant.locator("[name=tekst]").fill("Wanneer kunnen jullie beginnen?"); await klant.locator("button", { hasText: "Versturen" }).click(); await expect(klant.getByRole("status")).toContainText("Je vraag is verstuurd"); await kiek(klant, "vraag");

  // Bij jou staat de vraag er vanzelf.
  await expect(page.locator("#klantVragen")).toContainText("Wanneer kunnen jullie beginnen?", { timeout: 20_000 }); await kiek(page, "vraag-bij-jou"); await page.locator("#klantVragen button").click(); await dlg.locator("[name=antwoord]").fill("In maart."); await kiek(page, "antwoord"); await klaar();
  await klant.goto(`${url}/vraag`); await expect(klant.locator("body")).toContainText("In maart."); const en = await browser.newPage({ viewport: { width: 320, height: 640 }, locale: "en-GB" }); await en.addInitScript(volgLaden); await en.goto(url); await expect(en.locator("body")).toContainText("Ask a question"); await kiek(en, "klant-en"); await en.close();
  // Jouw eigen bezoek is een voorbeeld.
  await page.goto(url); await expect(page.locator(".voorbeeld")).toContainText("Zo ziet je klant het"); await kiek(page, "voorbeeld"); await page.locator(".voorbeeld a").click(); await expect(page.locator(".klant-link")).toContainText("keer geopend");

  // In het Engels past alles ook, met elk venster open.
  await page.goto("/#instellingen/weergave"); await page.locator("select[name=taal]").selectOption("en"); await expect(page.locator("html")).toHaveAttribute("lang", "en"); await page.goto(`/#werk/klant/${k.id}/pagina`); await expect(page.locator(".klant-link")).toContainText("Works until"); await kiek(page, "en");
  for (const knop of ["erbij", "link", "instellen", "vragen"].map((d) => `[data-kdoe="${d}"]`).concat("#klantErop button")) expect(await meetVenster(page, knop)).toEqual([]);
  await page.goto("/#instellingen/weergave"); await page.locator("select[name=taal]").selectOption("nl"); await expect(page.locator("html")).toHaveAttribute("lang", "nl"); await page.goto(`/#werk/klant/${k.id}/pagina`);

  // Vanaf de factuur zelf, eraf halen, een wachtwoord erop en intrekken.
  await page.locator('#klantErop button', { hasText: "Factuur" }).click(); await dlg.locator("[data-weg]").click(); await expect(page.locator("#klantErop li")).toHaveCount(2); await page.goto(`/#werk/factuur/${f.id}`); await page.locator("[data-opklantpagina]").click(); await expect(page.getByText("Staat op de klantpagina.")).toBeVisible();
  await page.goto(`/#werk/klant/${k.id}/pagina`); await expect(page.locator("#klantErop li")).toHaveCount(3); await page.locator('[data-kdoe="link"]').click(); await dlg.locator("[name=wachtwoord]").fill("appeltaart"); await kiek(page, "link"); await klaar(); await expect(page.locator(".klant-link")).toContainText("met wachtwoord"); await klant.goto(url); await expect(klant.locator("body")).toContainText("Wachtwoord nodig"); await klant.locator("[name=wachtwoord]").fill("appeltaart"); await klant.locator("button").click(); await expect(klant.locator("h1")).toHaveText("Studio Rene");
  page.on("dialog", (d) => d.accept()); await page.locator('[data-kdoe="link"]').click(); await dlg.locator("[data-weg]").click(); await expect(page.locator(".klant-link")).toContainText("Er is geen link"); await kiek(page, "ingetrokken"); await klant.goto(url); await expect(klant.locator("body")).toContainText("Deze link werkt niet"); expect(fouten).toEqual([]);
});
