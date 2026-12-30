import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { schermen } from "../helpers/hoogte.js";
import { ADRES } from "./adres.js";
import { appInstellingen, inTaal } from "./toestel.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

const fouten: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => fouten.push(e.message)); await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
}
const stuur = (page: Page, method: string, url: string, body?: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, ...(b ? { headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
const beeld = async (page: Page, naam: string, kort = false) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1)), `${naam} past in de breedte`).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/tickets-${naam}.png`, animations: "disabled" });
  if (kort) expect(await schermen(page), `${naam} is niet te lang`).toBeLessThanOrEqual(1.35);
};
const TELEFOON = { viewport: { width: 390, height: 780 }, locale: "nl-NL", timezoneId: "Europe/Amsterdam", deviceScaleFactor: 2 };

test("tickets: melden, oppakken, vragen, oplossen en bevestigen", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 1280, height: 860 }); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" }); await stuur(page, "POST", "/api/users", { name: "Sanne <b>", localpart: "sanne", password: "sanne-password", invite: false });
  const sanne = await (await browser.newContext(TELEFOON)).newPage(); await login(sanne, "sanne"); await sanne.goto("/#deel/tickets"); await sanne.reload();
  const haar = sanne.locator("[data-deel=tickets]"), form = haar.locator("#tkForm"), sdlg = sanne.locator("#ticketsDlg"); await expect(haar).toContainText("Doet er iets niet"); await expect(haar.locator(".ds-delen")).toBeHidden(); await beeld(sanne, "leeg", true);
  await haar.getByRole("button", { name: "Hoe werkt dit?" }).click(); await expect(sdlg).toContainText("komt bij het loket"); await beeld(sanne, "uitleg"); await sanne.keyboard.press("Escape"); await vensterDicht(sanne);

  // Melden met een kant-en-klare keuze; de vragen komen erbij en de afspraak staat eronder.
  await haar.getByRole("button", { name: "Iets melden" }).last().click(); await expect(haar.locator(".tk-keuzes li")).toHaveCount(8); await beeld(sanne, "kiezen", true); await haar.getByRole("link", { name: /Er doet iets niet/ }).click();
  await form.locator("[name=titel]").fill("De printer boven doet het niet"); await form.getByLabel("Wat zie je op je scherm?").fill("Een rood lampje"); await form.locator("[name=tekst]").fill("Sinds vanmorgen. Hij piept ook."); await expect(form.locator(".tk-belofte")).toContainText("1 werkdag"); await form.locator("[name=haast]").selectOption("1"); await expect(form.locator(".tk-belofte")).toContainText("2 uur"); await beeld(sanne, "melden");
  await form.locator("button.primary").click(); await expect(haar.locator(".tk-stand")).toContainText("Nog niet opgepakt"); await expect(haar.locator("h2").last()).toHaveText("De printer boven doet het niet"); await expect(haar.locator(".tk-tekst")).toContainText("Een rood lampje"); await beeld(sanne, "gemeld", true);

  // De eigenaar pakt het op en stelt een vraag.
  await page.goto("/#deel/tickets/werk"); await page.reload(); const vak = page.locator("[data-deel=tickets]"), dlg = page.locator("#ticketsDlg"); await expect(vak.locator(".tk-tel").first()).toHaveText("1"); await expect(vak.locator(".tk-lijst li")).toHaveCount(1); await expect(vak).toContainText("Sanne <b>"); await beeld(page, "werk");
  await vak.locator(".tk-lijst a").click(); await vak.locator("[data-doe=pak]").click(); await expect(vak.locator(".tk-stand")).toContainText("Bezig"); await vak.locator("[name=daarna]").selectOption("intern"); await vak.locator("#tkTekst").fill("Alweer die printer"); await vak.locator("#tkSchrijf .primary").click(); await expect(vak.locator("[data-notitie].tk-zegt")).toContainText("Alweer die printer");
  await vak.locator("[name=daarna]").selectOption("wacht"); await vak.locator("#tkTekst").fill("Welke code staat er?"); await vak.locator("#tkSchrijf .primary").click(); await expect(vak.locator(".tk-stand")).toContainText("Wacht op de melder"); await expect(vak.locator("[name=stand]")).toHaveValue("wacht"); await beeld(page, "ticket");

  // Sanne ziet de vraag vanzelf, zonder de notitie, en houdt wat ze aan het typen is.
  await expect(haar.locator(".tk-stand")).toContainText("Wacht op jouw antwoord"); await expect(haar).not.toContainText("Alweer die printer"); await haar.locator("#tkTekst").fill("Er staat E4"); await vak.locator("[name=voorrang]").selectOption("1"); await expect(haar.locator(".tk-verloop")).toContainText("voorrang op direct"); await expect(haar.locator("#tkTekst")).toHaveValue("Er staat E4"); await beeld(sanne, "vraag");
  await haar.locator("#tkTekst").fill("Er staat E42"); await haar.locator("#tkSchrijf .primary").click(); await expect(haar.locator(".tk-stand")).toContainText("Ze zijn ermee bezig"); await expect(vak.locator(".tk-verloop")).toContainText("Er staat E42");
  await vak.locator("[name=daarna]").selectOption("opgelost"); await vak.locator("#tkTekst").fill("Nieuwe rol erin gezet."); await vak.locator("#tkSchrijf .primary").click(); await expect(vak.locator(".tk-stand")).toContainText("Opgelost");
  await expect(haar.locator(".tk-stand")).toContainText("Is het opgelost?"); await beeld(sanne, "opgelost"); await haar.locator("[data-doe=heropen]").click(); await sdlg.locator("textarea").fill("Hij piept weer"); await sdlg.locator("button.primary").click(); await expect(haar.locator(".tk-verloop")).toContainText("Hij piept weer");
  await expect(vak.locator(".tk-stand")).toContainText("Bezig"); await vak.locator("[name=daarna]").selectOption("opgelost"); await vak.locator("#tkTekst").fill("Andere printer neergezet."); await vak.locator("#tkSchrijf .primary").click(); await haar.locator("[data-doe=klopt]").click(); await expect(haar.locator(".tk-stand")).toContainText("goed geholpen"); await haar.locator("[data-doe=tevreden]").click(); await expect(haar.locator(".tk-stand")).toContainText("Dicht");
  await sanne.close(); expect(fouten).toEqual([]);
});

test("tickets: akkoord, planning, stappen, verwijzingen, instellen en cijfers", async ({ page, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 390, height: 780 }); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" });
  await page.goto("/#deel/tickets/instellen"); await page.reload(); const vak = page.locator("[data-deel=tickets]"), dlg = page.locator("#ticketsDlg"); await expect(vak).toContainText("Afgesproken tijden"); await beeld(page, "instellen", true);
  await vak.locator("[data-doe=loket]").last().click(); await dlg.locator("[name=naam]").fill("Gebouw"); await dlg.locator("[name=uitleg]").fill("Sleutels, lampen en parkeren"); await beeld(page, "loket"); await dlg.locator("button.primary").click(); await expect(vak.locator("[data-doe=loket]")).toHaveCount(3);
  await vak.locator("[data-doe=tijden]").click(); await expect(dlg.locator("[name=k0]")).toHaveValue("4u"); await beeld(page, "tijden"); await dlg.locator("[name=k0]").selectOption("2u"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await vak.locator("[data-doe=vanzelf]").click(); await beeld(page, "vanzelf"); await page.keyboard.press("Escape"); await vensterDicht(page);
  await vak.locator("summary", { hasText: "Waar mensen uit kiezen" }).click(); await vak.locator("[data-doe=keuze]").first().click(); await beeld(page, "keuze"); await page.keyboard.press("Escape"); await vensterDicht(page);

  // Een wijziging met een moment, een risico en stappen.
  await page.goto("/#deel/tickets/gepland"); await vak.getByRole("button", { name: "Wijziging maken" }).click(); const form = vak.locator("#tkForm"); await expect(form.locator("[name=soort]")).toHaveValue("wijziging"); await form.locator("[name=titel]").fill("Nieuwe router"); await form.locator("button.primary").click(); await expect(vak.locator(".tk-stand")).toBeVisible();
  await vak.locator("summary", { hasText: "Gegevens" }).click(); await vak.locator("[data-doe=plan]").click(); await dlg.locator("[name=van]").fill("2027-03-04T19:00"); await dlg.locator("[name=tot]").fill("2027-03-04T18:00"); await dlg.locator("[name=risico]").selectOption("2"); await dlg.locator("[name=terugweg]").fill("De oude router terugzetten"); await dlg.locator("button.primary").click(); await expect(dlg.locator(".error")).toContainText("Het einde ligt voor het begin"); await dlg.locator("[name=tot]").fill("2027-03-04T21:00"); await dlg.locator("button.primary").click(); await expect(vak).toContainText("De oude router terugzetten");
  await vak.locator("[data-doe=stappen]").click(); await dlg.locator("textarea").fill("Bestellen\nAansluiten\nTesten"); await dlg.locator("button.primary").click(); await vak.locator(".tk-stappen input").first().check(); await expect(vak.locator(".tk-stappen input").first()).toBeChecked(); await beeld(page, "wijziging"); await vak.locator("[data-doe=inAgenda]").click(); await expect(page.locator("#melding")).toContainText("Staat in je agenda");
  await vak.locator("[data-doe=gaatOverDit]").click(); await expect(dlg.locator(".tk-gevonden li").first()).toBeVisible(); await dlg.locator("[data-soort=toestel]").click(); await dlg.locator("[data-ding]").first().click(); await expect(vak.locator(".tk-rechts .tk-ding").first()).toBeVisible();
  await vak.locator("summary", { hasText: "Meer doen" }).click(); await beeld(page, "meer"); await vak.locator("[data-doe=taak]").click(); await expect(page.locator("#melding")).toContainText("Staat bij je taken"); await vak.locator("[data-doe=voorval]").click(); await dlg.locator("button.primary").click(); await expect(page.locator("#melding")).toContainText("Staat bij de voorvallen");
  expect((await (await page.request.get("/api/compliance/register/voorvallen")).json()).toString().length).toBeGreaterThan(0);
  await page.goto("/#deel/tickets/gepland"); await expect(vak.locator(".file-list li")).toContainText("Nieuwe router"); await beeld(page, "gepland");
  for (const [titel, soort] of [["Wifi weg", "storing"], ["Mail traag", "storing"], ["Nieuwe sleutel", "vraag"]]) await stuur(page, "POST", "/api/tickets", { titel, soort }); await page.goto("/#deel/tickets/cijfers"); await expect(vak.locator(".tk-tegel").first()).toContainText("4"); await vak.locator(".tk-staven button").last().click(); await expect(vak.locator(".tk-staven p")).toContainText("4 gemeld"); await beeld(page, "cijfers", true);
  await page.goto("/#deel/tickets/werk"); await vak.locator("[name=q]").fill("wifi"); await expect(vak.locator(".tk-lijst li")).toHaveCount(1); await beeld(page, "zoeken"); await appInstellingen(page); await expect(vak).toContainText("Loketten");
  expect(fouten).toEqual([]);
});
