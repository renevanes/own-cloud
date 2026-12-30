import { test, expect, type Page } from "@playwright/test";
import { meet, meetVenster, volgLaden } from "../helpers/kaders.js";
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
  await vak.locator(".tk-lijst a").click(); await vak.locator("[data-doe=pak]").click(); await expect(vak.locator(".tk-stand")).toContainText("In behandeling"); await vak.locator("[name=daarna]").selectOption("intern"); await vak.locator("#tkTekst").fill("Alweer die printer"); await vak.locator("#tkSchrijf .primary").click(); await expect(vak.locator("[data-notitie].tk-zegt")).toContainText("Alweer die printer");
  await vak.locator("[name=daarna]").selectOption("wacht"); await vak.locator("#tkTekst").fill("Welke code staat er?"); await vak.locator("#tkSchrijf .primary").click(); await expect(vak.locator(".tk-stand")).toContainText("Wacht op de melder"); await expect(vak.locator("[name=stand]")).toHaveValue("wacht"); await beeld(page, "ticket");

  // Sanne ziet de vraag vanzelf, zonder de notitie, en houdt wat ze aan het typen is.
  await expect(haar.locator(".tk-stand")).toContainText("Wacht op jouw antwoord"); await expect(haar).not.toContainText("Alweer die printer"); await haar.locator("#tkTekst").fill("Er staat E4"); await vak.locator("[name=voorrang]").selectOption("1"); await expect(haar.locator(".tk-verloop")).toContainText("voorrang op direct"); await expect(haar.locator("#tkTekst")).toHaveValue("Er staat E4"); await beeld(sanne, "vraag");
  await haar.locator("#tkTekst").fill("Er staat E42"); await haar.locator("#tkSchrijf .primary").click(); await expect(haar.locator(".tk-stand")).toContainText("Ze zijn ermee bezig"); await expect(vak.locator(".tk-verloop")).toContainText("Er staat E42");
  await vak.locator("[name=daarna]").selectOption("opgelost"); await vak.locator("#tkTekst").fill("Nieuwe rol erin gezet."); await vak.locator("#tkSchrijf .primary").click(); await expect(vak.locator(".tk-stand")).toContainText("Opgelost");
  await expect(haar.locator(".tk-stand")).toContainText("Is het opgelost?"); await beeld(sanne, "opgelost"); await haar.locator("[data-doe=heropen]").click(); await sdlg.locator("textarea").fill("Hij piept weer"); await sdlg.locator("button.primary").click(); await expect(haar.locator(".tk-verloop")).toContainText("Hij piept weer");
  await expect(vak.locator(".tk-stand")).toContainText("In behandeling"); await vak.locator("[name=daarna]").selectOption("opgelost"); await vak.locator("#tkTekst").fill("Andere printer neergezet."); await vak.locator("#tkSchrijf .primary").click(); await haar.locator("[data-doe=klopt]").click(); await expect(haar.locator(".tk-stand")).toContainText("goed geholpen"); await haar.locator("[data-doe=tevreden]").click(); await expect(haar.locator(".tk-stand")).toContainText("Dicht");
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
  // Het scherm ververst zichzelf als er iets bij komt; waar je op tikte blijft staan.
  await stuur(page, "POST", "/api/tickets", { titel: "Printer leeg", soort: "vraag" }); await expect(vak.locator(".tk-staven p")).toContainText("5 gemeld");
  await page.goto("/#deel/tickets/werk"); await vak.locator("[name=q]").fill("wifi"); await expect(vak.locator(".tk-lijst li")).toHaveCount(1); await beeld(page, "zoeken"); await appInstellingen(page); await expect(vak).toContainText("Loketten");
  expect(fouten).toEqual([]);
});

test("tickets: vanuit een mail, een probleem en een regel", async ({ page, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize(TELEFOON.viewport); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" });
  expect((await request.post("/__test/bijlagen")).ok()).toBeTruthy(); await page.goto("/#mail"); await page.reload(); const vak = page.locator("[data-deel=tickets]"), form = vak.locator("#tkForm");
  await page.locator("#messages li[data-id]", { hasText: "Stukken" }).click(); await page.locator("#reader [data-act=ticket]").click(); await expect(form.locator("[name=titel]")).toHaveValue(/Stukken/); await expect(form).toContainText("Stukken"); await beeld(page, "uit-mail");
  await form.locator("button.primary").click(); await expect(vak.locator(".tk-stand")).toBeVisible(); await expect(vak.locator(".tk-ding").first()).toContainText("Stukken");
  await page.goto("/#instellingen/probleem"); await page.locator("[data-doe=ticket]").click(); await expect(form.locator("[name=tekst]")).toHaveValue(/Eigen Cloud/); await expect(form.locator("[name=soort]")).toHaveValue("storing"); await beeld(page, "uit-probleem");
  await page.goto("/#instellingen/automatisch"); await page.getByRole("button", { name: "Nieuwe regel" }).click(); const regel = page.locator("#automatischDlg"); await regel.getByText("Ticket van een mail").click(); await expect(regel).toContainText("komt de tekst van de mail in het ticket"); await beeld(page, "uit-regel"); expect(fouten).toEqual([]);
});

test("tickets: een klant zonder account meldt iets met een link en leest het antwoord", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize(TELEFOON.viewport); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" });
  await page.goto("/#deel/tickets/instellen"); await page.reload(); const vak = page.locator("[data-deel=tickets]"), dlg = page.locator("#ticketsDlg"); await vak.locator("summary", { hasText: "Voor klanten en anderen" }).click(); await expect(vak).toContainText("Alleen voor mensen met een account");
  await vak.locator("[data-doe=linksAan]").click(); await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.locator("button.primary").click(); await expect(vak.locator("[data-doe=linksAan]")).toHaveCount(0); await beeld(page, "buiten-uit", true);
  await vak.locator("[data-doe=buiten]").click(); await dlg.locator("[name=link]").check(); await dlg.getByText("Wat ze zien en krijgen").click(); await dlg.locator("[name=uitleg]").fill("We lezen dit op werkdagen."); await dlg.locator("[name=keuze]").first().check(); await beeld(page, "buiten-loket"); await dlg.locator("button.primary").click();
  // Meteen daarna staat de link klaar om door te geven.
  const adres = await dlg.locator("[data-doe=linkKopie]").getAttribute("data-adres"); await beeld(page, "buiten-link"); await page.keyboard.press("Escape"); await vensterDicht(page); await expect(vak.locator("[data-doe=buiten]")).toContainText("Met een link");

  const klant = await (await browser.newContext(TELEFOON)).newPage(); await klant.goto(new URL(adres!).pathname); await expect(klant.locator("body")).toContainText("We lezen dit op werkdagen."); await beeld(klant, "klant-kiezen"); await klant.getByRole("link").first().click();
  await klant.locator("[name=titel]").fill("De poort gaat niet open"); await klant.locator("[name=naam]").fill("Jan Jansen"); await klant.locator("[name=mail]").fill("jan@klant.test"); await klant.locator("[name=tekst]").fill("Hij klikt alleen."); await beeld(klant, "klant-melden"); await klant.getByRole("button", { name: "Versturen" }).click();
  await expect(klant.locator("body")).toContainText("De poort gaat niet open"); await beeld(klant, "klant-gemeld");

  // Zo snel vult geen mens het in: het valt op als spam, en één tik zegt dat het echt is.
  await page.goto("/#deel/tickets/werk"); await expect(vak.locator(".tk-lijst")).toContainText("Lijkt op spam"); await vak.locator(".tk-lijst a").click(); await vak.locator("[data-doe=echt]").click(); await expect(vak.locator("[data-doe=pak]")).toBeVisible(); await expect(vak.locator(".tk-komt")).toContainText("Jan Jansen leest dit op de eigen pagina.");
  await vak.locator("[data-doe=pak]").click(); await vak.locator("summary", { hasText: "Wie het meldde" }).click(); await expect(vak.locator(".tk-rechts")).toContainText("jan@klant.test"); await beeld(page, "buiten-ticket"); await vak.locator("[name=daarna]").selectOption("intern"); await expect(vak.locator(".tk-komt")).toHaveCount(0); await vak.locator("#tkTekst").fill("Vast de motor"); await vak.locator("#tkSchrijf .primary").click(); await expect(vak.locator("[data-notitie].tk-zegt")).toBeVisible();
  await vak.locator("[name=daarna]").selectOption("wacht"); await vak.locator("#tkTekst").fill("Brandt het lampje?"); await vak.locator("#tkSchrijf .primary").click(); await expect(vak.locator(".tk-stand")).toContainText("Wacht op de melder");
  await klant.reload(); await expect(klant.locator("body")).toContainText("Brandt het lampje?"); await expect(klant.locator("body")).not.toContainText("Vast de motor"); await klant.locator("[name=tekst]").first().fill("Nee, het is uit."); await beeld(klant, "klant-vraag"); await klant.getByRole("button", { name: "Versturen" }).first().click(); await expect(vak.locator(".tk-verloop")).toContainText("Nee, het is uit.");
  await vak.locator("[data-doe=wieWijzig]").click(); await dlg.locator("[name=btel]").fill("010 1234567"); await beeld(page, "buiten-wie"); await dlg.locator("button.primary").click(); await expect(vak.locator(".tk-rechts")).toContainText("010 1234567");
  await vak.locator("[data-doe=paginaDicht]").click(); await dlg.locator("button.primary").click(); await expect(vak.locator(".tk-komt")).toContainText("ziet dit antwoord niet vanzelf"); expect((await klant.reload())!.status()).toBe(404); await klant.context().close();

  // Aan de telefoon: zelf invullen voor iemand zonder account.
  await page.goto("/#deel/tickets/nieuw/anders"); await vak.getByText("Voor een ander melden").click(); await vak.locator("[name=voor]").selectOption("buiten"); await vak.locator("[name=bnaam]").fill("Mevrouw Bos"); await vak.locator("[name=titel]").fill("Lekkage"); await beeld(page, "buiten-hand"); await vak.locator("#tkForm button.primary").click();
  await expect(vak.locator(".tk-komt")).toContainText("Geef de link zelf door"); expect(fouten).toEqual([]);
});

test("tickets: de storingsdienst instellen, zien wie dienst heeft, overnemen en een oproep", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 1280, height: 860 }); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" });
  const ids: number[] = []; for (const [name, localpart] of [["Sanne", "sanne"], ["Tim", "tim"]]) ids.push((await stuur(page, "POST", "/api/users", { name, localpart, password: `${localpart}-password`, invite: false })).user.id);
  const { loketten: [it] } = await stuur(page, "GET", "/api/tickets/stand"), { id } = await stuur(page, "POST", "/api/groepen", { naam: "IT", soort: "team", leden: [{ id: ids[0], beheer: true }, { id: ids[1] }] }); await stuur(page, "PUT", `/api/tickets/loketten/${it.id}`, { naam: "IT", uitleg: "", groep_id: id });
  await page.goto("/#deel/tickets/dienst"); await page.reload(); const vak = page.locator("[data-deel=tickets]"), dlg = page.locator("#ticketsDlg"); await expect(vak).toContainText("Er is nog geen storingsdienst"); await vak.getByRole("button", { name: "Storingsdienst maken" }).click();
  await dlg.locator("[name=erbij]").selectOption({ label: "Tim" }); await dlg.locator("[name=erbij]").selectOption({ label: "Sanne" }); await expect(dlg.locator("[name=aan]")).toBeChecked(); await dlg.getByRole("button", { name: "Sanne eerder" }).click(); await expect(dlg.locator(".tk-volg li").first()).toContainText("Sanne"); await dlg.getByText("Wanneer iemand een oproep krijgt").click(); await dlg.locator("[name=wanneer]").selectOption("altijd"); await beeld(page, "dienst-instellen"); await dlg.locator("button.primary").click(); await vensterDicht(page);
  await expect(vak.locator(".tk-stand")).toContainText("Sanne heeft nu dienst"); await expect(vak).toContainText("krijgen bij een oproep nog geen seintje"); await beeld(page, "dienst-computer"); await page.goto("/#deel/tickets/instellen"); await vak.locator("summary", { hasText: "Storingsdienst" }).click(); await expect(vak).toContainText("Elke week een ander, 2 mensen"); await beeld(page, "dienst-instel");

  // Tim zit achter het loket: hij ziet wie er dienst heeft, neemt een stuk over en krijgt dan de oproep.
  const tim = await (await browser.newContext(TELEFOON)).newPage(), zijn = tim.locator("[data-deel=tickets]"), tdlg = tim.locator("#ticketsDlg"); await login(tim, "tim"); await tim.goto("/#deel/tickets/werk"); await tim.reload(); await zijn.locator("a.tk-kaart", { hasText: "Sanne heeft storingsdienst" }).click(); await expect(zijn.locator(".tk-stand")).toContainText("Sanne heeft nu dienst"); await beeld(tim, "dienst", true);
  await zijn.getByRole("button", { name: "Hoe werkt dit?" }).click(); await expect(tdlg).toContainText("de volgende op de lijst"); await beeld(tim, "dienst-hoe"); await tim.keyboard.press("Escape"); await vensterDicht(tim); await zijn.getByRole("button", { name: "Overnemen" }).click(); await beeld(tim, "dienst-overnemen"); await tdlg.getByRole("button", { name: "Ik neem het over" }).click(); await vensterDicht(tim); await expect(zijn.locator(".tk-stand")).toContainText("Jij hebt nu dienst");
  await zijn.getByLabel(/een seintje op mijn telefoon/).check(); await expect(zijn).toContainText("Je telefoon krijgt nog geen meldingen"); await page.goto("/#deel/tickets/nieuw/anders"); const form = vak.locator("#tkForm"); await form.locator("[name=titel]").fill("De server in de kelder piept"); await form.locator("[name=haast]").selectOption("1"); await expect(form.locator(".tk-belofte")).toContainText("De storingsdienst krijgt meteen een oproep"); await form.locator("button.primary").click(); await expect(vak.locator(".tk-stand")).toContainText("Nog niet opgepakt");
  await expect(zijn.getByText("Laatste oproepen")).toBeVisible(); await beeld(tim, "dienst-oproep", true); await zijn.getByText("Laatste oproepen").click(); await zijn.getByRole("link", { name: /De server in de kelder/ }).click(); await expect(zijn.locator(".tk-verloop")).toContainText("Oproep van de storingsdienst aan Tim"); await zijn.getByRole("button", { name: "Ik pak het op" }).click(); await expect(zijn.locator(".tk-verloop")).toContainText("Tim pakt het op"); await beeld(tim, "dienst-ticket");
  await tim.goto("/#deel/tickets/dienst"); await zijn.locator("[data-doe=beurt]", { hasText: "Jij" }).first().click(); await tdlg.getByRole("button", { name: "Toch volgens het rooster" }).click(); await vensterDicht(tim); await expect(zijn.locator(".tk-stand")).toContainText("Sanne heeft nu dienst"); expect(fouten).toEqual([]);
});

test("tickets: alles past op een smalle telefoon, ook met lange namen en in het Engels", async ({ browser, request }) => {
  test.setTimeout(150_000); expect((await request.post("/__test/reset")).ok()).toBeTruthy(); const LANG = "Burgemeester van der Heijden-Oosterhuis", fout: string[] = [];
  const nieuw = async (wie?: string) => { const p = await (await browser.newContext({ baseURL: ADRES, viewport: { width: 320, height: 640 }, locale: "nl-NL", timezoneId: "Europe/Amsterdam" })).newPage(); await p.addInitScript(volgLaden); await login(p, wie); return p; };
  const baas = await nieuw(); await stuur(baas, "PUT", "/api/gebruik", { soort: "bedrijf" }); await stuur(baas, "POST", "/api/users", { name: LANG, localpart: "lang", password: "lang-password", invite: false }); const ander = await nieuw("lang");
  await stuur(baas, "GET", "/api/tickets/stand"); await stuur(baas, "POST", "/api/tickets/loketten", { naam: LANG, uitleg: `Alles over ${LANG}`, groep_id: null }); const maak = async (p: Page, soort: string, meer = {}) => (await stuur(p, "POST", "/api/tickets", { titel: `Het toetsenbord van ${LANG} hapert`, tekst: `Vraag het even aan ${LANG}.\nhttps://basisscholengemeenschap.voorbeeld.test/${"lang".repeat(20)}`, soort, ...meer })).id as number;
  const a = await maak(ander, "storing", { gevolg: 1, haast: 1 }), b = await maak(ander, "vraag"), c = await maak(baas, "wijziging"), d = await maak(ander, "probleem");
  await stuur(baas, "PATCH", `/api/tickets/${a}`, { wie: 1, hoort_bij: d }); await stuur(baas, "POST", `/api/tickets/${a}/regels`, { tekst: `Alweer ${LANG}`, intern: true }); await stuur(baas, "POST", `/api/tickets/${b}/regels`, { tekst: `Wat staat er bij ${LANG}?`, daarna: "wacht" }); await stuur(baas, "POST", `/api/tickets/${d}/regels`, { tekst: LANG, daarna: "opgelost" });
  await stuur(baas, "PATCH", `/api/tickets/${c}`, { plan_van: Date.UTC(2027, 2, 4, 19), plan_tot: Date.UTC(2027, 2, 4, 21), risico: 3, terugweg: `Vraag het aan ${LANG}` });
  // Van iemand zonder account, met een lang adres en een lang nummer.
  await stuur(baas, "POST", "/api/security/file-links", { open: true, password: "browser-test-password" }); await stuur(baas, "POST", "/api/postvakken", { name: LANG, localpart: "algemene-ledenvergadering-oudercommissie", members: [1] }); const { loketten: [{ loket: it }] } = await stuur(baas, "GET", "/api/tickets/buiten"), k = (await stuur(baas, "GET", "/api/tickets/stand")).keuzes.map((x: { id: number }) => x.id);
  await stuur(baas, "PUT", `/api/tickets/loketten/${it}/buiten`, { link: true, uitleg: `Alles over ${LANG}`, keuzes: k, bijlagen: true, klantpagina: true, postvak: (await stuur(baas, "GET", "/api/tickets/buiten")).postvakken[0].id, antwoord: true, bevestig: true });
  const e = await maak(baas, "storing", { buiten: { naam: LANG, mail: "algemene.ledenvergadering.penningmeester@basisscholengemeenschap.voorbeeld.test", telefoon: "+31 (0)20 123 45 67 toestel 1234" } }); await stuur(baas, "POST", `/api/tickets/${e}/regels`, { tekst: `Bel ${LANG}`, daarna: "wacht" });
  // Een storingsdienst waarin een lange naam veel te vaak aan de beurt is, zodat elke waarschuwing er staat.
  await stuur(baas, "PUT", `/api/tickets/loketten/${it}/dienst`, { aan: true, mensen: [1], elke: "week", dag: 1, tijd: 540, wanneer: "altijd", vanaf: 3, verder: 15 }); await stuur(baas, "PUT", "/api/tickets/dienst/ik", { telefoon: true }); await maak(ander, "storing", { gevolg: 1, haast: 1 });
  for (const taal of ["nl", "en"]) for (const [wiens, delen] of [[baas, ["", "werk", "gepland", "cijfers", "nieuw", "nieuw/anders", "instellen", "dienst", a, b, c, d, e]], [ander, ["", "nieuw", "nieuw/anders", a, b, d]]] as [Page, (string | number)[]][]) {
    const p = taal === "nl" ? wiens : await inTaal(wiens, taal), wie = wiens === baas ? "baas" : "ander";
    for (const deel of delen) {
      await p.goto(`/#deel/tickets/${deel}`); await p.reload(); await expect(p.locator("[data-deel=tickets] .ds-vak > *").first()).toBeVisible(); await p.evaluate(() => document.querySelectorAll<HTMLDetailsElement>("[data-deel=tickets] details").forEach((x) => { x.open = true; }));
      if (process.env.SCHERM) await p.screenshot({ path: `${process.env.SCHERM}/tk-${taal}-${wie}-${delen.indexOf(deel)}.png` }); for (const f of await p.evaluate(meet) as string[]) fout.push(`${taal} ${deel} ${wie}: ${f}`);
      const vensters = deel === c ? ["plan", "stappen", "gaatOverDit", "mee"] : deel === "instellen" ? ["loket", "keuze", "tijden", "vanzelf", "hoe", "buiten", "dienst"] : deel === "dienst" ? ["beurt", "dienstHoe", "dienstMaken"] : deel === e ? ["wieWijzig", "paginaDicht"] : [];
      for (const knop of vensters) for (const f of await meetVenster(p, `[data-deel=tickets] [data-doe=${knop}]`)) fout.push(`${taal} ${knop}: ${f}`);
    }
    if (p !== wiens) await p.context().close();
  }
  await baas.close(); await ander.close(); expect(fout).toEqual([]);
});
