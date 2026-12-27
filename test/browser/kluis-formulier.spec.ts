import { expect, test, type Page } from "@playwright/test";
import { kluisMaken, nepApp } from "../helpers/kluisscherm.js";
import { aanvraag, lees } from "../helpers/formulierpdf.js";
let auth: Record<string, string>;
test.beforeEach(async ({ request, context, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers: auth, data: { soort: "gezin" } }); await nepApp(context, auth); await page.setViewportSize({ width: 390, height: 780 });
});
const knop = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const past = async (page: Page, wat: string) => expect(await page.evaluate(() => [document.documentElement.scrollHeight / innerHeight, document.documentElement.scrollWidth / innerWidth].map((x) => Math.round(x * 100) / 100)), wat).toEqual([1, 1]);
async function persoon(page: Page, v: Record<string, string>, relatie = "") {
  await page.evaluate(() => { location.hash = "stamgegevens/nieuw/persoon"; }); await page.locator("[name=roepnaam]").waitFor(); if (relatie) await page.locator("[name=relatie]").selectOption(relatie);
  for (const [n, w] of Object.entries(v)) await page.locator(`[name=${n}]`).evaluate((e: HTMLInputElement, x) => { e.value = x; }, w); await knop(page, "Opslaan").click(); await expect(page.locator("h1")).toContainText(v.roepnaam!);
}
const handtekening = async (page: Page) => { const c = (await page.locator(".tekenvak").boundingBox())!; await page.mouse.move(c.x + 30, c.y + 40); await page.mouse.down(); await page.mouse.move(c.x + 120, c.y + 80, { steps: 5 }); await page.mouse.move(c.x + 180, c.y + 30, { steps: 5 }); await page.mouse.up(); await page.locator("dialog").getByRole("button", { name: "Bewaren", exact: true }).click(); };
const buiten = async (page: Page, naam: string) => { await page.locator("dialog").getByRole("radio", { name: /Deze telefoon/ }).check(); await knop(page, "Bewaren").click(); await expect(page.locator("dialog .fout")).toContainText("Bewaard"); return Uint8Array.from(await page.evaluate((n) => (window as any).__bewaard[n], naam)); };

test("een pdf met velden: vanzelf invullen, nakijken en bewaren", async ({ page }) => {
  await kluisMaken(page, auth); await persoon(page, { roepnaam: "Sanne", voornamen: "Sanne Maria", naam: "de Vries", geslacht: "V", geboortedatum: "1985-03-15", bsn: "111222333", adres: "Dorpsstraat 1", postcode: "1234 AB", plaats: "Ons Dorp" }); await persoon(page, { roepnaam: "Jan", naam: "Jansen" }, "partner");
  await page.evaluate(() => { location.hash = "formulieren"; }); await past(page, "begin"); const w = page.waitForEvent("filechooser"); await page.locator("#ander").click(); await (await w).setFiles({ name: "Vergunning.pdf", mimeType: "application/pdf", buffer: await aanvraag() });
  await expect(page.locator("#telling")).toContainText("12 velden. 9 velden kunnen"); await past(page, "wie"); await expect(page.locator("[name=gevoelig]")).not.toBeChecked(); await knop(page, "Vul in").click();
  await expect(page.locator(".vakje").filter({ hasText: "de Vries" }).first()).toBeVisible(); await expect(page.locator(".papier")).toContainText("15031985"); await expect(page.locator(".papier")).toContainText("Jan Jansen"); await past(page, "blad");
  // Het eerste lege veld is het BSN: dat vul je zelf in, met één tik op het voorstel
  await expect(page.locator("#opschrift")).toHaveText("Burgerservicenummer"); await page.locator("#tips button").first().click(); await knop(page, "Volgend veld").click(); await expect(page.locator("#opschrift")).toHaveText("Kenteken"); await page.locator("#waarde").fill("AB-12-Ł"); await page.locator('[aria-label="Ik ga akkoord met de voorwaarden"]').click(); await expect(page.locator("#waarde")).toBeChecked();
  await knop(page, "Klaar").click(); const v = await lees(await buiten(page, "Vergunning.pdf"));
  expect(v).toMatchObject({ veld1: "de Vries", veld2: "S.M.", veld3: "15031985", "adres.straat": "Dorpsstraat 1", veld5: "1234 AB", veld6: "Ons Dorp", veld7: "111222333", veld8: "Jan Jansen", veld9: "AB-12-Ł", geslacht: "b", land: "Nederland", akkoord: true });
  await page.locator("dialog").getByRole("radio", { name: /^Kluis/ }).check(); await knop(page, "Bewaren").click(); await expect(page.locator(".kijker canvas")).toBeVisible(); await page.locator("#ks").click(); await expect(page.locator(".lijst")).toContainText("Vergunning.pdf");
});
test("reistoestemming: uit de relaties, met je eigen handtekening, en de volgende keer staat alles klaar", async ({ page }) => {
  await kluisMaken(page, auth); await persoon(page, { roepnaam: "Sanne", voornamen: "Sanne", naam: "de Vries", plaats: "Ons Dorp" }); await persoon(page, { roepnaam: "Tim", voornamen: "Tim", naam: "Jansen", geboortedatum: "2016-05-01" }, "kind");
  await persoon(page, { roepnaam: "Jan", voornamen: "Jan", naam: "Jansen", postcode: "4321 BA" }); await page.getByRole("tab", { name: "Relaties" }).click(); await knop(page, "Relatie toevoegen").click(); await page.locator("dialog [name=ander]").selectOption({ label: "Tim Jansen" }); await page.locator("dialog [name=wat]").selectOption("kind"); await page.locator("dialog").getByRole("button", { name: "Opslaan" }).click(); await expect(page.locator(".lijst")).toContainText("Tim");
  await page.evaluate(() => { location.hash = "formulieren"; }); await page.locator("#teken").click(); await handtekening(page); await expect(page.locator("#teken")).toContainText("Bewaard in je kluis"); await page.locator("#reis").click();
  await expect(page.locator("[name=kind] option:checked")).toHaveText("Tim Jansen"); await expect(page.locator("[name=begeleider1] option:checked")).toHaveText("Sanne de Vries"); await expect(page.locator("[name=gever1] option:checked")).toHaveText("Jan Jansen"); await past(page, "wie"); await knop(page, "Verder").click();
  await knop(page, "Vul in").click(); await expect(page.locator("form .fout")).toContainText("reisdagen en het land"); await page.locator("[name=van]").fill("2027-02-20"); await page.locator("[name=tot]").fill("2027-02-27"); await page.locator("[name=land]").fill("Oostenrijk"); await past(page, "reis"); await knop(page, "Vul in").click();
  await expect(page.locator(".papier")).toContainText("20-02-2027"); await page.locator('[aria-label="Geboorteplaats (kind)"]').click(); await page.locator("#waarde").fill("Łódź"); await past(page, "blad");
  await knop(page, "Klaar").click(); await expect(page.locator("dialog[open]")).toContainText("zelf tekenen"); const uit = await buiten(page, "Reistoestemming Tim.pdf"); expect(uit.length).toBeGreaterThan(100_000);
  const { pdfTekst } = await import("../helpers/pdftekst.js"), t = await pdfTekst(uit); expect(t[0]).toContain("Jansen"); expect(t[0]).toContain("20-02-2027"); expect(t[0]).toMatch(/4321\s+BA/); expect(t[1]).toContain("Oostenrijk"); expect(t[1]).toContain("Ons Dorp");
  await page.locator("dialog[open]").getByRole("button", { name: "Verder invullen" }).click(); await page.evaluate(() => { location.hash = "formulieren/reis"; }); await expect(page.locator("[name=gever1] option:checked")).toHaveText("Jan Jansen");
});
test("een pdf zonder velden zegt waar je dan moet zijn", async ({ page }) => {
  await kluisMaken(page, auth, "#formulieren"); const w = page.waitForEvent("filechooser"); await page.locator("#ander").click(); await (await w).setFiles("web/kluis/formulieren/reistoestemming.pdf"); await expect(page.locator("#zeg")).toContainText("geen invulvelden");
});
