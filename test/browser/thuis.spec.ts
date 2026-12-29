import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
import { appInstellingen } from "./toestel.js";
// Thuis rekent met de dag in Nederland. Op een server die op UTC loopt is het daar na middernacht nog een uur of twee gisteren.
test.use({ timezoneId: "Europe/Amsterdam" });
const phone = { width: 390, height: 780 };
let auth: { authorization: string }, noor = 0, fouten: string[];
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/thuis-${naam}.png` })); };
test.beforeEach(async ({ request, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; fouten = [];
  await request.put("/api/gebruik", { headers: auth, data: { soort: "gezin" } }); noor = (await (await request.post("/__test/gezin")).json()).noor;
  page.on("pageerror", (e) => fouten.push(e.message)); await page.setViewportSize(phone);
  await page.goto("/"); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => { expect(fouten).toEqual([]); });

test("de week van het gezin, met een briefje en een afspraak voor Noor", async ({ page, request }) => {
  const d = new Date(`${new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" })}T14:00:00Z`);
  await request.post("/api/events", { headers: auth, data: { title: "Zwemles Noor <b>", start: d.getTime(), end: d.getTime() + 36e5, location: "Zwembad" } });
  await request.post("/api/events", { headers: auth, data: { title: "Overleg", start: d.getTime() + 36e5, end: d.getTime() + 72e5 } });
  await request.post("/api/contacts", { headers: auth, data: { name: "Oma", email: "oma@outside.test" } });
  await page.locator('[data-tab="meer"]').click(); await page.locator('#meerList a[href="#thuis"]').click();
  await expect(page.locator("#thuisTitel")).toHaveText("Thuis"); await expect(page.locator(".thuis-dag")).toContainText("Zwemles Noor <b>");
  await page.locator("#thuisNieuw").click(); await page.locator('#thuisDlg [data-doe="briefje"]').click(); await page.locator("#thuisDlg [name=tekst]").fill("Sleutel ligt bij de buren"); await page.locator("#thuisDlg button.primary").click();
  await expect(page.locator(".thuis-brief")).toContainText("Sleutel ligt bij de buren"); await foto(page, "week");
  await page.locator(`[data-wie="${noor}"]`).click(); await expect(page.locator(".thuis-dag")).not.toContainText("Overleg"); await expect(page.locator(".thuis-dag")).toContainText("Zwemles");
  await page.locator("[data-dag]").first().click(); await expect(page.locator(".thuis-dag h3")).toHaveText("Morgen");
  await page.locator("[data-dag]").first().click(); await page.locator(".thuis-dag [data-afspraak]").first().click(); await expect(page.locator("#eventDlg")).toBeVisible();
});

test("boodschappen: opschrijven, afvinken zonder verbinding en klaar", async ({ page, context }) => {
  await page.goto("/#thuis/boodschappen"); const veld = page.locator("#boodschapTekst");
  await veld.fill("2 melk, appels, brood"); await veld.press("Enter"); await expect(page.locator(".thuis-boodschap")).toHaveCount(3); await expect(page.locator(".taak-kop").first()).toHaveText("Groente en fruit"); await expect(veld).toBeFocused();
  await veld.fill("1 melk"); await veld.press("Enter"); await expect(page.locator(".thuis-boodschap", { hasText: "melk" })).toContainText("3"); await foto(page, "boodschappen");
  await context.setOffline(true); await page.getByRole("checkbox", { name: "melk" }).click(); await expect(page.locator(".thuis-af summary")).toContainText("1"); await context.setOffline(false);
  await page.reload(); await expect(page.locator(".thuis-af summary")).toContainText("1"); await expect(page.locator('#thuisDelen [data-deel="boodschappen"]')).toHaveAttribute("data-aantal", "2");
  await page.locator('[data-doe="klaar"]').click(); await expect(page.locator(".thuis-boodschap")).toHaveCount(2); await expect(page.locator('[data-vaak="melk"]')).toBeVisible();
  await page.locator('[data-vaak="melk"]').click(); await expect(page.locator(".thuis-boodschap")).toHaveCount(3);
  await page.locator("[data-boodschap]", { hasText: "appels" }).click(); await page.locator("#thuisDlg [name=aantal]").fill("6"); await page.locator("#thuisDlg [name=gang]").selectOption("snoep"); await foto(page, "boodschap"); await page.locator("#thuisDlg button.primary").click(); await expect(page.locator(".thuis-boodschap", { hasText: "appels" })).toContainText("6");
  await appInstellingen(page); await page.getByRole("button", { name: "Brood omhoog" }).click(); await foto(page, "winkel"); await page.locator("#thuisDlg button.primary").click(); await expect(page.locator(".taak-kop").first()).toHaveText("Brood");
});

test("eten: een recept schrijven, op het menu zetten en naar de boodschappen", async ({ page }) => {
  await page.goto("/#thuis/eten"); await page.locator('[data-ga="recepten"]').click(); await page.locator('#thuisVak [data-doe="receptnieuw"]').click();
  await page.locator("#thuisDlg [name=naam]").fill("Pannenkoeken"); await page.locator("#thuisDlg [name=nodig]").fill("200 g bloem\n4 eieren"); await page.locator("#thuisDlg [name=maken]").fill("Mengen\nBakken"); await page.locator("#thuisDlg button.primary").click();
  await expect(page.locator(".thuis-recept")).toHaveText("Pannenkoeken"); await foto(page, "recept"); await page.locator('[data-doe="receptdag"]').click(); await page.locator("[data-zet]").nth(1).click();
  await page.goto("/#thuis/eten"); await expect(page.locator("[data-eetdag]").nth(1)).toContainText("Pannenkoeken"); await page.locator("[data-eetdag]").first().click(); await page.locator("#thuisDlg [name=tekst]").fill("Friet"); await foto(page, "eetdag"); await page.locator("#thuisDlg button.primary").click();
  await expect(page.locator("[data-eetdag]").first()).toContainText("Friet"); await foto(page, "eten");
  await page.locator('[data-doe="menulijst"]').click(); await expect(page.locator("#thuisDlg [name=personen]")).toHaveValue("2"); await page.locator("#thuisDlg button.primary").click();
  await expect(page.locator(".thuis-boodschap", { hasText: "bloem" })).toContainText("100 g");
});

test("klusjes, zakgeld en gegevens", async ({ page, request }) => {
  await page.goto("/#thuis/klusjes"); await page.locator("#thuisNieuw").click(); await page.locator("#thuisDlg [name=naam]").fill("Afwas"); await page.locator("#thuisDlg .thuis-mensen label", { hasText: "Noor" }).click(); await page.locator("#thuisDlg [name=geld]").fill("0,50"); await foto(page, "klus"); await page.locator("#thuisDlg button.primary").click();
  await expect(page.locator(".thuis-boodschap")).toContainText("Noor"); await foto(page, "klusjes"); await page.getByRole("checkbox", { name: "Afwas" }).click(); await expect(page.locator(".thuis-boodschap.af")).toHaveCount(1);
  await page.locator('[data-ga="zakgeld"]').click(); await expect(page.locator("[data-boek]")).toContainText("0,50"); await page.locator("[data-boek]").click(); await foto(page, "boekje"); await page.locator('[data-boekdoe="vast"]').click(); await page.locator("#thuisDlg [name=geld]").fill("2"); await page.locator("#thuisDlg button.primary").click();
  await expect(page.locator("[data-boek]")).toContainText("Elke zaterdag"); await foto(page, "zakgeld");
  await page.locator("#thuisTerug").click(); await expect(page).toHaveURL(/#thuis\/klusjes$/); await page.locator('[data-deel="prikbord"]').click(); await page.locator('[data-ga="gegevens"]').click();
  await page.locator("#thuisNieuw").click(); await page.locator("#thuisDlg [name=naam]").fill("Huisarts"); await page.locator("#thuisDlg [name=waarde]").fill("010 123 45 67"); await page.locator("#thuisDlg button.primary").click();
  await page.locator("[data-gegeven]").click(); await expect(page.locator('#thuisDlg a[href="tel:0101234567"]')).toBeVisible(); await foto(page, "gegeven");
  expect((await (await request.get("/api/gezin/gegevens", { headers: auth })).json()).items).toHaveLength(1);
});

test("afspraken met een kind: niveau kiezen, een vraag beantwoorden en een adres klaarzetten", async ({ page, request }) => {
  await page.goto("/#thuis/leden"); await page.locator("[data-lid]").click(); await page.locator("#thuisDlg .seg label", { hasText: "Jong" }).click(); await expect(page.locator("#thuisDlg [name=goed]")).toBeChecked(); await foto(page, "afspraken"); await page.locator("#thuisDlg button.primary").click();
  await expect(page.locator("[data-lid]")).toContainText("stil van 19:30 tot 07:00"); await request.post("/__test/mail", { data: { subject: "x" } });
  await page.locator("[data-lid]").click(); await page.locator("[data-adressen]").click(); await page.locator("#thuisDlg [name=adres]").fill("opa@outside.test"); await page.locator("#thuisDlg button.primary").click(); await expect(page.locator("#thuisDlg .thuis-regel")).toContainText("opa@outside.test"); await page.locator("#thuisDlg [data-draai]").click(); await expect(page.locator("#thuisDlg .thuis-regel")).toContainText("Mag niet"); await page.locator("#thuisDlg [data-close]").first().click();
  await request.post("/__test/kindvraag"); await vensterDicht(page); await page.goto("/#thuis"); await page.locator('#thuisVak [data-ga="leden"]').click(); await expect(page.locator(".thuis-wacht")).toContainText("tante@outside.test"); await foto(page, "leden");
  await page.getByRole("button", { name: "Ja", exact: true }).click(); await expect(page.locator(".thuis-wacht")).toHaveCount(0);
});

test("een kind toevoegen in één stap, ruimte bekijken, en het kind vraagt om een onderdeel", async ({ page, request, browser }) => {
  await page.goto("/#thuis/leden"); await page.locator("#thuisNieuw").click(); await page.locator("#thuisDlg [name=naam]").fill("Zoë"); await expect(page.locator("#thuisDlg [name=adres]")).toHaveValue("zoe"); await foto(page, "kind-erbij");
  const woord = await page.locator("#thuisDlg [name=woord]").inputValue(); await page.locator("#thuisDlg button.primary").click(); await expect(page.locator("#thuisDlg")).toContainText("zoe@browser.test"); await foto(page, "kind-klaar"); await page.locator("#thuisDlg [data-close]").click();
  await expect(page.locator("[data-lid]", { hasText: "Zoë" })).toContainText("Jong"); await page.locator('[data-doe="ruimte"]').click(); await expect(page.locator("#thuisDlg .thuis-regel")).toHaveCount(3); await foto(page, "ruimte"); await page.locator("#thuisDlg [data-close]").click();
  await page.locator("[data-lid]", { hasText: "Zoë" }).click(); await page.locator("#thuisDlg summary").click(); const vak = page.locator("[data-deelmag]").first(); await vak.uncheck(); await page.locator("#thuisDlg button.primary").click(); await expect(page.locator("#thuisDlg")).toBeHidden();
  const kind = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await kind.goto("/");
  await kind.evaluate(async (password) => { await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: "zoe", password }) }); }, woord);
  await kind.reload(); await expect(kind).toHaveURL(/#vandaag/); await kind.goto("/#thuis/leden"); await kind.reload(); await kind.locator("[data-vraagom]").click(); await expect(kind.locator("#thuisVak")).toContainText("Gevraagd"); await foto(kind, "kind-vraagt"); await kind.context().close();
  await page.goto("/#vandaag"); await expect(page.locator("#dagThuis")).toContainText("Een vraag van je kind"); await page.locator('#dagThuis [data-naar]').first().click(); await page.getByRole("button", { name: "Ja", exact: true }).click(); await expect(page.locator(".thuis-wacht")).toHaveCount(0);
});

test("Vandaag laat het eten en je klusjes zien, en de zoekbalk opent een gegeven", async ({ page, request }) => {
  await page.goto("/#vandaag"); await expect(page.locator('[data-blok="thuis"]')).toBeHidden();
  const nu = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
  await request.put("/api/doen/weg", { headers: auth, data: { id: "mij:inrichten" } }); // met die kaart erbij is er op een telefoon maar één regel per lijstje
  await request.put(`/api/gezin/weekmenu/${nu}`, { headers: auth, data: { tekst: "Friet" } }); await request.post("/api/gezin/klusjes", { headers: auth, data: { naam: "Vuilnis", ritme: "week", dagen: [], wie: [], centen: 0, sterren: 0 } }); await request.post("/api/gezin/gegevens", { headers: auth, data: { naam: "Huisarts", waarde: "010 123" } });
  await page.reload(); await expect(page.locator("#dagThuis")).toContainText("Friet"); await foto(page, "vandaag"); await page.getByRole("checkbox", { name: "Vuilnis" }).click(); await expect(page.locator("#dagThuis")).not.toContainText("Vuilnis");
  await page.goto("/#zoeken"); await page.locator("#zoekQ").fill("huisarts"); await page.locator("#zoekLijst button, #zoekLijst a", { hasText: "Huisarts" }).first().click(); await expect(page.locator("#thuisDlg [name=waarde]")).toHaveValue("010 123");
});

test("een tablet koppelen als keukenscherm en daar afvinken", async ({ page, browser, request }) => {
  await request.post("/api/gezin/boodschappen", { headers: auth, data: { tekst: "2 melk, brood" } }); await request.post("/api/gezin/prikbord", { headers: auth, data: { tekst: "Oma belt vanavond" } });
  await page.goto("/#thuis/leden"); await page.locator('[data-doe="schermen"]').click(); await page.locator("#thuisDlg button.primary").click(); const code = await page.locator(".thuis-code").innerText(); await foto(page, "koppelen");
  const tablet = await browser.newContext({ viewport: { width: 1180, height: 820 }, storageState: undefined }), t = await tablet.newPage();
  await t.goto("/d/keuken"); await t.locator("[name=code]").fill(code); await t.getByRole("button", { name: "Koppelen" }).click(); await expect(t.locator("#klok")).toHaveText(/^\d\d:\d\d$/);
  await t.getByRole("button", { name: "brood afvinken" }).click(); await expect(t.getByRole("button", { name: "brood afvinken" })).toHaveCount(0);
  await t.locator("[name=tekst]").fill("kaas"); await t.locator("[name=tekst]").press("Enter"); await expect(t.getByRole("button", { name: "kaas afvinken" })).toBeVisible(); await expect(t.locator("[name=tekst]")).toHaveValue("");
  await expect(t.locator("aside")).toContainText("Oma belt vanavond"); await foto(t, "keuken"); await t.setViewportSize({ width: 390, height: 800 }); expect(await t.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.goto("/#thuis/week"); await page.goto("/#thuis/leden"); await page.locator('[data-doe="schermen"]').click(); await page.locator("[data-los]").click(); await expect(page.locator("[data-los]")).toHaveCount(0);
  await t.reload(); await expect(t.locator("[name=code]")).toBeVisible(); await tablet.close();
});

test("nog geen gezin: de eigenaar gaat er vanaf het scherm een maken", async ({ page, request }) => {
  const { groepen } = await (await request.get("/api/groepen", { headers: auth })).json(); await request.delete(`/api/groepen/${groepen[0].id}`, { headers: auth, data: { confirm: groepen[0].naam } });
  await page.goto("/#thuis"); await expect(page.locator("#thuisVak")).toContainText("Je hebt nog geen gezin"); await foto(page, "leeg"); await page.getByRole("button", { name: "Gezin maken" }).click();
  await expect(page.locator('.settings-sec[data-sec="groepen"] [data-nieuw]')).toBeVisible();
});
