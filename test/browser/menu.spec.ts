/** Het menu in lagen: Instellingen is kort, beheer staat een laag dieper, en ieder ziet alleen wat voor hem is (web/shared/menu.js). */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";

const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 360, height: 740 });
});
test.afterEach(() => { expect(fouten).toEqual([]); });

async function inloggen(page: Page, wie: { user?: string; password: string } = { password: "browser-test-password" }) {
  await page.goto("/"); await page.evaluate(async (w) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(w) }); if (!r.ok) throw new Error(await r.text()); }, wie);
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
}
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const scherm = (page: Page) => page.locator(".settings-sec:not([hidden])");
const rijen = (page: Page) => scherm(page).locator(".meer-group > li .grow").evaluateAll((l) => l.map((e) => e.firstChild!.textContent));
const alsApp = (page: Page, info: object) => page.addInitScript((i) => {
  const w = window as any; w.geopend = []; const doe = (naam: string) => (...a: any[]) => { w.geopend.push([naam, ...a]); };
  w.EigenPhone = { info: () => JSON.stringify(i), set: () => {}, openConsole: doe("openConsole"), openConsoleAt: doe("openConsoleAt"), openDienst: doe("openDienst"), openOnPhone: doe("openOnPhone"), openGmail: doe("openGmail"), whatsNew: doe("whatsNew") };
}, info);

test("de eigenaar: Instellingen is kort, en Mijn cloud staat een laag dieper met een weg terug", async ({ page }) => {
  await inloggen(page); await page.locator("#kopTandwiel").click(); await expect(page.locator("#schermTitel")).toHaveText("Instellingen");
  expect(await rijen(page)).toEqual(["Meldingen", "Weergave en indeling", "Telefoon", "Werkomgeving", "Per app", "Koppelen en automatiseren", "Opslag en gegevens", "Overstappen", "Samen", "Waar alles staat", "Mijn cloud", "Hulp"]);
  await scherm(page).locator('a[href="#instellingen/mijncloud"]').click(); await expect(page.locator("#schermTitel")).toHaveText("Mijn cloud");
  expect(await rijen(page)).toEqual(["Kosten", "Mensen", "Veiligheid en toegang", "Inrichten", "Domein en mail", "Servers en aanbieders", "Onderhoud en back-ups"]);
  await scherm(page).locator('a[href="#instellingen/mensen"]').click(); await scherm(page).locator('a[href="#instellingen/gebruikers"]').click();
  await expect(page.locator("#schermTitel")).toHaveText("Gebruikers");
  for (const titel of ["Mensen", "Mijn cloud", "Instellingen"]) { await page.locator("#kopTerug").click(); await expect(page.locator("#schermTitel")).toHaveText(titel); }
  // Rechtstreeks via een oude link: terug gaat naar de lijst waar het scherm bij hoort.
  await page.goto("/#instellingen/soevereiniteit"); await page.reload(); await expect(page.locator("#kopTerug")).toHaveAttribute("href", "#instellingen/plekken");
});

test("een gezinslid ziet niets van het beheer, ook niet via een oude link", async ({ page, browser }) => {
  await inloggen(page);
  await page.evaluate(async () => { const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }) }); if (!r.ok) throw new Error(await r.text()); });
  const c = await browser.newContext({ viewport: { width: 360, height: 740 } }), ander = await c.newPage(); ander.on("pageerror", (e) => fouten.push(e.message));
  await inloggen(ander, { user: "sanne", password: "sanne-password" }); await naar(ander, "instellingen");
  expect(await rijen(ander)).toEqual(["Meldingen", "Weergave en indeling", "Telefoon", "Werkomgeving", "Per app", "Koppelen en automatiseren", "Opslag en gegevens", "Overstappen", "Samen", "Waar alles staat", "Hulp"]); await expect(scherm(ander).locator(".meer-status")).toHaveCount(0);
  for (const sec of ["mijncloud", "mensen", "gebruikers", "clouds", "bewaking", "mail", "gmail", "gezondheid"]) {
    await naar(ander, `instellingen/${sec}`); await expect(ander.locator("#schermTitel"), sec).toHaveText("Instellingen"); await expect(ander.locator("#beginList"), sec).toBeVisible();
  }
  await naar(ander, "instellingen/hulp"); await scherm(ander).getByRole("button", { name: "Vraag de eigenaar" }).click();
  await expect(ander.locator("#composeForm [name=to]")).toHaveValue("owner@browser.test"); await ander.goBack(); await expect(ander.locator("dialog[open]")).toHaveCount(0);
  await naar(ander, "instellingen/hulp"); await scherm(ander).locator('a[href="#instellingen/nieuw"]').click(); await expect(ander.locator("#schermTitel")).toHaveText("Nog een cloud");
  await c.close();
});

test("in de app: een cloud starten en aanbieden staan achteraan, en Mijn dienst alleen bij een aanbieder", async ({ page }) => {
  await alsApp(page, { console: true, dienstOwn: "https://dienst.test" }); await inloggen(page); await naar(page, "instellingen");
  expect(await rijen(page)).toContain("Mijn dienst"); await scherm(page).getByRole("button", { name: "Mijn dienst" }).click();
  await scherm(page).locator('a[href="#instellingen/mijncloud"]').click(); await scherm(page).locator('.menu-voet[href="#instellingen/nieuw"]').click(); await expect(page.locator("#schermTitel")).toHaveText("Nog een cloud");
  expect(await rijen(page)).toEqual(["Een andere cloud openen", "Zelf een cloud starten", "Aanbieder worden"]);
  await scherm(page).getByRole("button", { name: "Zelf een cloud starten" }).click();
  expect(await page.evaluate(() => (window as any).geopend)).toEqual([["openConsoleAt", "#aanbieder"], ["openConsole"]]);
});

for (const [naam, maat, knop] of [["telefoon", { width: 360, height: 740 }, "#kopTandwiel"], ["computer", { width: 1280, height: 800 }, "a.btn.tandwiel"]] as const) test(`${naam}: het tandwiel bij Mail, Agenda en Foto's`, async ({ page }) => {
  await page.setViewportSize(maat); await inloggen(page);
  for (const [tab, titel, rij] of [["mail", "Instellingen van Mail", "Mailregels"], ["agenda", "Instellingen van Agenda", "Agenda's"], ["fotos", "Instellingen van Foto's", "Personen"]] as const) {
    await naar(page, tab); await page.locator(`${knop}:visible`).click(); await expect(scherm(page).locator("h2").first()).toHaveText(titel); expect(await rijen(page)).toContain(rij);
    await page.locator(naam === "telefoon" ? "#kopTerug" : "#secBack").click(); await expect(page.locator(`#tab-${tab}`)).toBeVisible();
  }
  await naar(page, "instellingen/mailkeuzes"); await scherm(page).locator("a", { hasText: "Mailregels" }).click();
  await expect(page.locator("#tab-mail")).toBeVisible(); await expect(page.locator("dialog[open]")).toBeVisible();
  await page.keyboard.press("Escape"); await naar(page, "vandaag"); if (naam === "telefoon") await expect(page.locator("#kopTandwiel")).toHaveAttribute("href", "#instellingen"); // zonder eigen instellingen: alle instellingen
});

test("telefoon: de keuzes van een app staan meteen achter het tandwiel, en hun oude adres werkt nog", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await inloggen(page); await naar(page, "fotos"); await page.locator("#kopTandwiel").click();
  const blok = (n: string) => scherm(page).locator("summary", { hasText: n }), personen = scherm(page).locator("a", { hasText: "Personen" });
  await expect(blok("Weergave")).toBeVisible(); await expect(blok("Tijd van foto's")).toBeVisible(); await expect(page.locator("details.fold[open]:visible")).toHaveCount(0); await expect(personen).toBeVisible();
  // Eén blok tegelijk, ook als ze van verschillende onderdelen zijn. Zolang er een open staat, zie je alleen de blokken.
  await blok("Op de foto").click(); await expect(scherm(page).locator("[name=rand]")).toBeVisible(); await expect(personen).toBeHidden();
  await blok("Foto's zoeken op inhoud").click(); await expect(scherm(page).locator("[name=rand]")).toBeHidden(); await expect(scherm(page).getByRole("button", { name: "Aanzetten" })).toBeVisible();
  await blok("Foto's zoeken op inhoud").click(); await expect(personen).toBeVisible();
  // "Terug naar standaard" staat er pas als er iets anders staat.
  const standaard = scherm(page).locator("[data-standaard]"); await expect(standaard).toBeHidden(); await blok("Op de foto").click(); await scherm(page).locator("[name=rand]").selectOption("strak"); await expect(standaard).toBeVisible();
  await standaard.click(); await expect(scherm(page).locator("[name=rand]")).toHaveValue("rond"); await expect(standaard).toBeHidden();
  // Een oude link of een melding: hetzelfde scherm, met dat blok open. Terug gaat naar de app, niet nog eens naar dit scherm.
  await naar(page, "instellingen/fototijd"); await expect(page.locator("#schermTitel")).toHaveText("Instellingen van Foto's"); await expect(scherm(page).locator('[data-blok="fototijd"]')).toHaveAttribute("open", "");
  await page.locator("#kopTerug").click(); await expect(page.locator("#tab-fotos")).toBeVisible();
});

test("telefoon: Overstappen is een korte lijst; wat je bijhoudt staat op één scherm en de tegels voor mail staan er meteen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await inloggen(page); await naar(page, "instellingen/overstap"); const rijen = scherm(page).locator("a.meer-row");
  await expect(rijen.first()).toBeVisible(); expect(await rijen.count()).toBeLessThanOrEqual(7);
  await rijen.filter({ hasText: "Andere diensten bijhouden" }).click(); const blokken = scherm(page).locator("details[data-blok]"); await expect(blokken).toHaveCount(4); await expect(page.locator("details.fold[open]:visible")).toHaveCount(0);
  // Oude adressen, ook als je er al bent: steeds alleen dat blok open.
  for (const sec of ["opslagdienst", "googledrive", "bijhouden", "onedrive"]) {
    await naar(page, `instellingen/${sec}`); await expect(scherm(page).locator(`[data-blok="${sec}"]`)).toHaveAttribute("open", ""); await expect(page.locator("details.fold[open]:visible")).toHaveCount(1);
    await expect(scherm(page).locator(`[data-blok="${sec}"] [data-koppel]`)).toBeVisible();
  }
  // Hoelang de cloud ook over zijn antwoord doet: de tegels staan er, dus de regels eronder springen niet weg onder je vinger.
  let door = () => {}; const wacht = new Promise<void>((r) => { door = r; }); await page.context().route("**/api/mail-start", async (r) => { await wacht; await r.continue(); });
  await naar(page, "instellingen/mailover"); await expect(scherm(page).locator(".start-tegel")).toHaveCount(6); await expect(scherm(page).locator("a.meer-row", { hasText: "Gmail koppelen" })).toBeVisible();
  door(); await scherm(page).locator("[data-doel=meer]").click(); await expect(page.locator("#mailstartDlg")).toBeVisible();
});

test("wat moet er nog: één regel op Vandaag, één lijst, en wat je niet wilt haal je eraf", async ({ page }) => {
  await inloggen(page); await naar(page, "vandaag"); const regel = page.locator("#dagDoen"); await expect(regel).toBeVisible();
  expect(await page.locator("#tab-vandaag").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  await regel.click(); await expect(page.locator("#schermTitel")).toHaveText("Wat moet er nog"); const lijst = scherm(page).locator(".doen-lijst > li"); await expect(lijst.first()).toBeVisible();
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/doen.png` });
  const n = await lijst.count(); await lijst.filter({ hasText: "tweede inlogstap" }).locator("[data-weg]").click(); await expect(lijst).toHaveCount(n - 1);
  await scherm(page).locator("[data-terug]").click(); await expect(lijst).toHaveCount(n);
  for (let k = await scherm(page).locator("[data-weg]").count(); k > 0; k--) { await scherm(page).locator("[data-weg]").first().click(); await expect(scherm(page).locator("[data-weg]")).toHaveCount(k - 1); }
  await naar(page, "vandaag"); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/vandaag.png` }); await expect(regel).toBeHidden();
});

test("een klant van een aanbieder: abonnement en hulp openen op de goede plek in Beheer", async ({ page }) => {
  await alsApp(page, { console: true }); await page.context().route("**/api/me", async (r) => { const x = await r.fetch(), j = await x.json(); if (j.user) j.user.klant = true; await r.fulfill({ status: x.status(), json: j }); });
  await inloggen(page); await naar(page, "instellingen/mijncloud"); await scherm(page).getByRole("button", { name: "Abonnement" }).click();
  await naar(page, "instellingen/hulp"); await scherm(page).getByRole("button", { name: "Vraag je aanbieder" }).click();
  expect(await page.evaluate(() => (window as any).geopend)).toEqual([["openConsoleAt", "#abonnement"], ["openConsoleAt", "#hulpvraag"]]);
});
