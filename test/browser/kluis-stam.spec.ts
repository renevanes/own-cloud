import { expect, test, type Page } from "@playwright/test";
import { kluisMaken, nepApp } from "../helpers/kluisscherm.js";
let auth: Record<string, string>;
test.beforeEach(async ({ request, context }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers: auth, data: { soort: "alleen" } }); await nepApp(context, auth);
});
const knop = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const past = async (page: Page, wat: string) => expect(await page.evaluate(() => [document.documentElement.scrollHeight / innerHeight, document.documentElement.scrollWidth / innerWidth].map((x) => Math.round(x * 100) / 100)), wat).toEqual([1, 1]);

test("jezelf en een ander, met relatie en een document dat bijna verloopt", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await kluisMaken(page, auth);
  await page.getByRole("link", { name: "Stamgegevens" }).click(); await expect(page.locator(".leeg")).toContainText("eerst jezelf"); await past(page, "leeg");
  await knop(page, "Toevoegen").click(); await expect(page.locator("[name=ik]")).toBeChecked(); await past(page, "invullen");
  await page.locator("[name=roepnaam]").fill("Sanne"); await page.locator("[name=naam]").fill("de Vries"); await page.getByRole("tab", { name: "Geboorte" }).click(); await page.locator("[name=bsn]").fill("123456789"); await knop(page, "Opslaan").click();
  await expect(page.locator("form .fout")).toContainText("BSN klopt niet"); await page.locator("[name=bsn]").fill("111222333");
  await page.getByRole("tab", { name: "Adres" }).click(); await page.locator("[name=adres]").fill("Dorpsstraat 1"); await page.locator("[name=postcode]").fill("1234ab"); await page.locator("[name=plaats]").fill("Ons Dorp"); await knop(page, "Opslaan").click();
  await expect(page.locator("h1")).toHaveText("Sanne de Vries"); await expect(page.locator(".feiten")).toContainText("1234 AB"); await expect(page.locator(".feiten")).toContainText("111222333");
  // Een document dat over 40 dagen verloopt
  await page.getByRole("tab", { name: "Documenten" }).click(); await knop(page, "Zelf invullen").click(); await page.locator("[name=document]").fill("NXC4R7K12");
  const over = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 40); return d.toLocaleDateString("sv-SE"); }); await page.locator("[name=geldig]").fill(over); await knop(page, "Opslaan").click();
  await expect(page.locator("h1")).toHaveText("Paspoort Sanne"); await expect(page.locator(".let-op")).toContainText("Verloopt over 40 dagen");
  expect(await page.evaluate(() => (window as any).__wekkers.length)).toBe(1); // alleen het seintje van een maand vooraf ligt nog in de toekomst
  await knop(page, "Terug").click(); await knop(page, "Terug").click(); await expect(page.locator("#letop")).toContainText("Paspoort Sanne");
  // Een ander, met hetzelfde adres
  await knop(page, "Toevoegen").click(); await page.locator("[name=relatie]").selectOption("kind"); await page.locator("[name=roepnaam]").fill("Tim"); await page.getByRole("tab", { name: "Adres" }).click(); await knop(page, "Adres overnemen").click(); await page.locator("dialog .keuze").first().click();
  await expect(page.locator("[name=postcode]")).toHaveValue("1234 AB"); await knop(page, "Opslaan").click(); await page.getByRole("tab", { name: "Relaties" }).click(); await expect(page.locator(".lijst")).toContainText("Ouder");
  await page.locator("[data-relatie]").click(); await page.locator("[name=status]").selectOption("gezag"); await page.locator("dialog").getByRole("button", { name: "Opslaan" }).click(); await expect(page.locator(".lijst")).toContainText("Met ouderlijk gezag");
  await knop(page, "Terug").click(); await expect(page.locator(".lijst li")).toHaveCount(2); await expect(page.locator(".lijst li").first()).toContainText("Dit ben jij"); await expect(page.locator(".lijst li").nth(1)).toContainText("Kind"); await past(page, "lijst");
  // De server ziet er niets van, en het staat niet tussen de gewone notities
  const rauw = await (await request.get("/api/kluis", { headers: auth })).text(); for (const w of ["Sanne", "111222333", "Dorpsstraat"]) expect(rauw).not.toContain(w);

});
test("weggooien neemt documenten en relaties mee, en dat staat herkenbaar in de prullenbak", async ({ page }) => {
  await kluisMaken(page, auth, "#stamgegevens"); await knop(page, "Toevoegen").click(); await page.locator("[name=roepnaam]").fill("Sanne"); await knop(page, "Opslaan").click();
  await page.getByRole("tab", { name: "Documenten" }).click(); await knop(page, "Zelf invullen").click(); await page.locator("[name=document]").fill("NXC4R7K12"); await knop(page, "Opslaan").click(); await expect(page.locator("h1")).toHaveText("Paspoort Sanne"); await knop(page, "Terug").click();
  await expect(page.locator("h1")).toHaveText("Sanne"); // het document heeft dezelfde knop: wacht tot de persoon er staat
  await knop(page, "Naar de prullenbak").click(); await knop(page, "Weggooien").click(); await expect(page.locator(".leeg")).toContainText("eerst jezelf"); await knop(page, "Terug").click();
  await expect(page.locator(".leeg")).toContainText("nog leeg"); await knop(page, "Prullenbak").click(); await expect(page.locator(".lijst li")).toHaveCount(2); await expect(page.locator(".lijst")).toContainText("Sanne");
});
test("een foto van een ID-kaart lezen, zonder internet, met de foto erbij", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await kluisMaken(page, auth, "#stamgegevens"); await page.evaluate(() => localStorage.setItem("test-geen-net", "1"));
  const kies = async (f: string) => { const w = page.waitForEvent("filechooser"); await knop(page, "Foto kiezen").click(); await (await w).setFiles(f); };
  await knop(page, "Foto lezen").click(); await past(page, "foto"); await kies("test/helpers/strook/td1-gedraaid.jpg");
  await expect(page.locator("h1")).toHaveText("Identiteitskaart", { timeout: 20_000 }); await expect(page.locator("[name=identiteit-document]")).toHaveValue("NX7P41KD9"); await past(page, "nakijken");
  await page.getByRole("tab", { name: "Persoon" }).click(); await expect(page.locator("[name=persoon-naam]")).toHaveValue("Jansen"); await expect(page.locator("[name=persoon-geboortedatum]")).toHaveValue("2015-02-03"); await knop(page, "Bewaren").click();
  await expect(page.locator("h1")).toHaveText("Identiteitskaart Zoe"); await expect(page.locator(".feiten")).toContainText("Foto van de achterkant"); await page.locator("[data-foto]").click(); await expect(page.locator(".kijker img")).toBeVisible(); await page.locator("#ks").click();
  // Nog eens: dezelfde persoon en hetzelfde document, geen dubbele
  await page.evaluate(() => { location.hash = "stamgegevens/lees"; }); await kies("test/helpers/strook/td1-scheef.jpg"); await expect(page.locator("h1")).toHaveText("Identiteitskaart", { timeout: 20_000 }); await expect(page.locator("[name=wie] option:checked")).toHaveText("Zoe Jansen"); await knop(page, "Bewaren").click();
  await expect(page.locator("[data-foto]")).toHaveCount(1); await page.evaluate(() => { location.hash = "stamgegevens"; }); await expect(page.locator(".lijst li")).toHaveCount(1); await page.getByRole("tab", { name: "Documenten" }).click(); await expect(page.locator(".lijst li")).toHaveCount(1);
});
test("een foto zonder document zegt dat eerlijk", async ({ page }) => {
  test.setTimeout(120_000); await kluisMaken(page, auth, "#stamgegevens/lees"); const w = page.waitForEvent("filechooser"); await knop(page, "Foto kiezen").click(); await (await w).setFiles("test/helpers/strook/zonder-strook.jpg");
  await expect(page.locator(".fout")).toContainText("geen paspoort, ID-kaart of rijbewijs herkend", { timeout: 90_000 });
});
