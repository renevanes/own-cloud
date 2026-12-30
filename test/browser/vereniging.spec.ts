import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { ADRES } from "./adres.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

const fouten: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => fouten.push(e.message)); await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
}
const stuur = (page: Page, method: string, url: string, body?: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, ...(b ? { headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
const beeld = async (page: Page, naam: string, kort = false) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1)), `${naam} past in de breedte`).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/vereniging-${naam}.png`, animations: "disabled" });
  if (kort) expect(await schermen(page), `${naam} is niet te lang`).toBeLessThanOrEqual(1.35);
};
/** Opslaan, en pas verder als het venster echt dicht is. */
const bewaar = async (page: Page) => { const d = page.locator("#verenigingDlg"); await d.locator("button.primary").click(); await expect.poll(async () => await d.evaluate((x) => (x as HTMLDialogElement).open) && (await d.locator(".error").textContent() || "open")).toBe(false); await vensterDicht(page); };
const TELEFOON = { viewport: { width: 390, height: 780 }, locale: "nl-NL", timezoneId: "Europe/Amsterdam", deviceScaleFactor: 2 };
const JAAR = new Date().getFullYear(), LIJST = `Lidnummer;Voornaam;Tussenvoegsel;Achternaam;Geboortedatum;E-mail;Mobiel;Adres;Postcode;Woonplaats;Lidsoort;Team;Lid sinds
${["Piet;de;Vries", "Mia;;Kok", "Ank;;Visser", "Joost;van;Dekker", "Noor;;Bakker", "Sem;;Smit", "Lotte;van der;Berg", "Bram;;Mulder", "Fleur;;Bos", "Daan;;Peters", "Eva;de;Groot", "Luuk;;Hendriks"].map((n, i) => `${100 + i};${n};${String(i + 1).padStart(2, "0")}-04-${JAAR - (i === 5 ? 21 : i > 7 ? 11 : 50 - i)};${i === 1 ? "" : `lid${i}@voorbeeld.test`};06${10000000 + i};Dorpsstraat ${i + 1};1234 AB;Hoorn;${i > 7 || i === 5 ? "Jeugdlid" : "Lid"};${i % 2 ? "Dames 1" : "Heren 1"};01-09-${i === 2 ? 2001 : 2015 + (i % 8)}`).join("\n")}`;

test("vereniging: beginnen, leden inlezen, wijzigen, opzeggen en het bestuur", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await login(page); await stuur(page, "POST", "/api/users", { name: "Sanne <b>", localpart: "sanne", password: "sanne-password", invite: false });
  await page.goto("/#instellingen/gebruik"); await page.reload(); await page.getByRole("radio", { name: "Vereniging" }).check(); await expect(page.locator(".settings-sec[data-sec=gebruik] p", { hasText: "Nu staat aan" })).toContainText("Vereniging");
  await page.goto("/#deel/vereniging"); await page.reload(); const vak = page.locator("[data-deel=vereniging]"), dlg = page.locator("#verenigingDlg"); await expect(vak).toContainText("wie er in het bestuur zit"); await beeld(page, "leeg", true);
  await vak.locator("[data-doe=begin]").click(); await dlg.locator("[name=naam]").fill("Tennisclub De Bal"); await dlg.locator("[name=functie0]").selectOption("2"); await dlg.locator("[name=wie1]").selectOption({ label: "Sanne <b>" }); await beeld(page, "begin"); await bewaar(page);

  // De eigenaar is hier penningmeester: hij ziet de leden, maar voegt ze niet toe. Sanne is secretaris.
  await expect(vak).toContainText("Penningmeester"); await expect(vak.locator("[data-doe=inlezen]")).toHaveCount(0); await vak.locator("[data-doe=rekening]").click(); await dlg.locator("[name=iban]").fill("NL91 ABNA 0417 1643 00"); await beeld(page, "rekening"); await bewaar(page); await expect(vak.locator("[data-doe=rekening]")).toHaveCount(0);
  const sanne = await (await browser.newContext(TELEFOON)).newPage(); await login(sanne, "sanne"); await sanne.goto("/#deel/vereniging"); await sanne.reload(); const haar = sanne.locator("[data-deel=vereniging]"), sdlg = sanne.locator("#verenigingDlg");
  await haar.locator("[data-doe=inlezen]").click(); await sdlg.locator("[name=lijst]").setInputFiles({ name: "leden.csv", mimeType: "text/csv", buffer: Buffer.from(LIJST) }); await sdlg.locator("button.primary").click(); await expect(sdlg.locator("h3")).toHaveText("12 leden erbij"); await beeld(sanne, "inlezen"); await bewaar(sanne);
  await expect(haar.locator(".vg-leden li").first()).toContainText("Noor Bakker"); await expect(haar.locator(".vg-chips")).toContainText("Nakijken (2)"); await beeld(sanne, "leden", true); await expect(vak).toContainText("12");

  // Zoeken, nakijken, en een soort aanpassen aan de leeftijd.
  await haar.locator("[name=q]").fill("de vries"); await expect(haar.locator(".vg-leden li")).toHaveCount(1); await haar.locator("[name=q]").fill(""); await expect(haar.locator(".vg-leden li").nth(1)).toBeVisible(); await haar.locator(".vg-chips a", { hasText: "Nakijken" }).click(); await expect(haar.locator(".vg-leden")).toContainText("Leeftijd past niet bij de soort"); await expect(haar.locator(".vg-leden")).toContainText("Geen mailadres"); await beeld(sanne, "nakijken", true);
  await haar.locator("[data-doe=leeftijden]").click(); await expect(sanne.locator("#melding")).toContainText("Eén lid heeft nu een andere soort"); await expect(haar.locator(".vg-leden li")).toHaveCount(1); await haar.locator(".vg-leden a").click(); await expect(haar.locator("h2").last()).toHaveText("Mia Kok"); await expect(haar.locator(".vg-let")).toContainText("Geen mailadres"); await beeld(sanne, "lid", true);

  // Wijzigen, met een foutmelding onderweg; daarna opzeggen en toch blijven.
  await haar.locator("[data-doe=wijzig]").click(); await haar.locator("summary", { hasText: "Betalen" }).click(); await haar.locator("[name=wijze]").selectOption("incasso"); await expect(haar.locator("[name=mandaat]")).toBeVisible(); await haar.locator("[name=iban]").fill("NL00"); await haar.locator("[name=mail]").fill("mia@voorbeeld.test"); await beeld(sanne, "wijzigen"); await haar.locator(".vg-vast button.primary").click(); await expect(haar.locator(".error")).toContainText("IBAN klopt niet"); await haar.locator("[name=iban]").fill("NL91 ABNA 0417 1643 00"); await haar.locator(".vg-vast button.primary").click();
  await expect(haar.locator(".vg-feiten")).toContainText("Met een incasso van NL91 ABNA"); await expect(haar.locator(".vg-let")).toHaveCount(0); await haar.locator("[data-doe=opzeggen]").click(); await expect(sdlg.locator("[name=tot]")).toHaveValue(/-12-31$/); await sdlg.locator("[name=reden]").fill("Verhuisd"); await beeld(sanne, "opzeggen"); await bewaar(sanne); await expect(haar.locator(".vg-stand")).toContainText("Heeft opgezegd"); await haar.locator("[data-doe=blijft]").click(); await expect(haar.locator(".vg-stand")).toContainText("Lid sinds");

  // Een lid erbij.
  await sanne.goto("/#deel/vereniging/leden"); await haar.locator(".vg-erbij").click(); await expect(haar.locator("#vgLid")).toBeVisible(); await beeld(sanne, "nieuw", true); await haar.locator("[name=voor]").fill("Tijn"); await haar.locator("[name=achter]").fill("Kuiper"); await haar.locator("[name=geboren]").fill("2016-02-03"); await haar.locator(".vg-vast button.primary").click(); await expect(haar.locator(".vg-feiten")).toContainText("Jeugdlid"); await expect(sanne.locator("#melding")).toContainText("lidnummer 112");

  // Het bestuur: een functie overdoen, en wie stopt ziet meteen niets meer.
  await page.goto("/#deel/vereniging/bestuur"); await expect(vak.locator(".vg-functies")).toContainText("Nog niemand"); await beeld(page, "bestuur", true); await vak.locator(".vg-functies button", { hasText: "Voorzitter" }).click(); await dlg.locator("[data-erbij]").click(); await dlg.locator("[name=wie]").selectOption({ label: "Sanne <b>" }); await beeld(page, "functie"); await bewaar(page); await expect(vak.locator(".vg-functies button", { hasText: "Voorzitter" })).toContainText("Sanne <b>");
  await vak.locator(".vg-functies button", { hasText: "Penningmeester" }).click(); await dlg.locator("summary", { hasText: "Naam en rechten" }).click(); await beeld(page, "rechten"); await dlg.locator("[data-termijn]").click(); await dlg.locator("button.danger").click(); await dlg.locator("button.danger").click(); await vensterDicht(page); await expect(vak.locator(".vg-functies button", { hasText: "Penningmeester" })).toContainText("Nog niemand"); await page.goto("/#deel/vereniging"); await expect(vak).toContainText("geen functie in het bestuur");

  // Instellen.
  await sanne.goto("/#deel/vereniging/instellen"); await expect(haar).toContainText("Boekjaar en opzeggen"); await beeld(sanne, "instellen", true); await haar.locator("[data-doe=soorten]").click(); await sdlg.locator("[data-soort]").first().click(); await sdlg.locator("[name=bedrag]").fill("120"); await beeld(sanne, "soort"); await bewaar(sanne); await haar.locator("[data-doe=soorten]").click(); await expect(sdlg).toContainText("€ 120,00"); await sanne.keyboard.press("Escape"); await vensterDicht(sanne); await haar.locator("[data-doe=jaar]").click(); await beeld(sanne, "jaar"); await sanne.keyboard.press("Escape"); await vensterDicht(sanne); await haar.locator("[data-doe=vakken]").click(); await sdlg.locator("[data-vak]").fill("Sleutel"); await bewaar(sanne); await expect(haar.locator("[data-doe=vakken]")).toContainText("Sleutel");
  await page.goto("/#deel/vereniging/instellen"); await vak.locator("[data-doe=klaarzetten]").click(); await expect(dlg).toContainText("Jaarvergadering"); await beeld(page, "klaarzetten"); await dlg.locator("button.primary").click(); await expect(page.locator("#melding")).toContainText("Staat klaar");
  await page.setViewportSize({ width: 1280, height: 860 }); await sanne.setViewportSize({ width: 1280, height: 860 }); await sanne.goto("/#deel/vereniging/leden"); await expect(haar.locator(".vg-leden li")).toHaveCount(13); await beeld(sanne, "computer");
  await sanne.close(); expect(fouten).toEqual([]);
});
export { ADRES };
