import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { schermen } from "../helpers/hoogte.js";

let kop: { authorization: string };
const foto = async (page: Page, naam: string) => { if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/${naam}.png` }); };
const past = (page: Page) => page.locator("#mailstartDlg").evaluate((d) => d.scrollHeight <= d.clientHeight + 1);
// Een venster sluiten gaat ook een stap terug in de geschiedenis; herladen terwijl dat nog loopt breekt het herladen af.
const gesloten = (page: Page) => page.waitForFunction(() => !history.state?.venster);
test.beforeEach(async ({ page, request }) => {
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.post("/__test/leeg");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("lege inbox: keuzes met iconen, en elke keuze past op het scherm en sluit met de terugknop", async ({ page }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await page.goto("/#mail"); const start = page.locator("#messages .mailstart"), dlg = page.locator("#mailstartDlg");
  await expect(start.locator(".start-tegel")).toHaveCount(6); await foto(page, "start");
  expect(await schermen(page)).toBeLessThan(1.3);
  for (const doel of ["nieuw", "naast", "over", "eenkeer", "bestand", "samen", "meer"]) {
    await start.locator(`[data-doel="${doel}"]`).click(); await expect(dlg).toBeVisible(); await expect(dlg).not.toContainText("Even kijken"); await foto(page, `doel-${doel}`);
    expect(await past(page), doel).toBe(true);
    await page.goBack(); await expect(dlg).toBeHidden(); await expect(page).toHaveURL(/#mail$/);
  }
  for (const doel of ["klein", "oud", "gezin", "doorsturen", "domein"]) {
    await start.locator('[data-doel="meer"]').click(); await dlg.locator(`[data-doel="${doel}"]`).click(); await expect(dlg.locator("h2")).not.toHaveText("Meer manieren"); await foto(page, `doel-${doel}`);
    expect(await past(page), doel).toBe(true);
    await dlg.getByRole("button", { name: "Sluiten" }).click(); await expect(dlg).toBeHidden();
  }
  // Doorklikken sluit het venster en opent het juiste scherm; terug brengt je weer in de inbox.
  await start.locator('[data-doel="bestand"]').click(); await dlg.locator("[name=soort]").selectOption("thunderbird"); await expect(dlg).toContainText("profielmap");
  await dlg.getByRole("button", { name: "Bestanden kiezen" }).click(); await expect(page.locator("#dropzone")).toBeVisible(); await expect(dlg).toBeHidden();
  await page.goBack(); await expect(start).toBeVisible();
  await start.locator('[data-doel="nieuw"]').click(); await dlg.getByRole("button", { name: "Nog een adres maken" }).click(); await expect(page.locator("#postvakDlg")).toBeVisible();
  expect(fouten).toEqual([]);
});

test("naast je oude mail: adres intypen, inloggen, kiezen, en de mail verschijnt", async ({ page }) => {
  await page.goto("/#mail"); const dlg = page.locator("#mailstartDlg");
  await page.locator('#messages [data-doel="naast"]').click();
  await dlg.locator("[name=address]").fill("rene@kpnmail.nl"); await dlg.getByRole("button", { name: "Verder" }).click();
  await expect(dlg.locator("[name=provider]")).toHaveValue("kpn"); await foto(page, "inloggen");
  await dlg.locator("[name=password]").fill("fout"); await dlg.getByRole("button", { name: "Verbinden" }).click(); await expect(dlg.locator(".error")).toContainText("accepteert dit adres of wachtwoord niet");
  await dlg.locator("[name=password]").fill("postvak-wachtwoord"); await dlg.getByRole("button", { name: "Verbinden" }).click();
  await expect(dlg.locator("[name=periode]")).toHaveValue("30d"); await expect(dlg.locator("[name=apart][value='1']")).toBeChecked(); await foto(page, "kiezen"); expect(await past(page)).toBe(true);
  await dlg.getByRole("button", { name: "Begin met ophalen" }).click(); await expect(dlg.locator("[data-stand]")).toContainText("2 mails opgehaald", { timeout: 15_000 }); await foto(page, "gelukt");
  await dlg.getByRole("button", { name: "Naar je mail" }).click(); await expect(page.locator("#messages")).toContainText("Nieuwe inbox"); await expect(page.locator("#messages .mailstart")).toHaveCount(0);
});

test("overstappen geeft een verhuisplan dat je later weer opent", async ({ page }) => {
  await page.goto("/#instellingen/mailstart"); const dlg = page.locator("#mailstartDlg"), sec = page.locator('[data-blok="mailstart"]');
  await sec.locator('[data-doel="over"]').click(); await dlg.locator("[name=address]").fill("rene@kpnmail.nl"); await dlg.getByRole("button", { name: "Verder" }).click();
  await dlg.locator("[name=password]").fill("postvak-wachtwoord"); await dlg.getByRole("button", { name: "Verbinden" }).click();
  await expect(dlg.locator("[name=periode]")).toHaveValue("alles"); await dlg.getByRole("button", { name: "Begin met ophalen" }).click();
  await expect(dlg.locator(".start-plan li")).toHaveCount(6); await expect(dlg.locator(".start-plan li").first()).toHaveClass("af", { timeout: 15_000 });
  await expect(dlg.locator('[data-stap="doorsturen"]')).toBeDisabled(); await expect(dlg).toContainText("Kan pas als mail van buiten hier aankomt");
  await dlg.locator('[data-stap="adressen"]').check(); await expect(dlg.locator("[data-kop]")).toContainText("2 van 6 klaar"); await foto(page, "plan"); expect(await past(page)).toBe(true);
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await expect(sec.locator("[data-bron]")).toContainText("Verhuisplan"); await foto(page, "instellingen");
  await gesloten(page); await page.reload(); await sec.locator("[data-bron]").click(); await expect(dlg.locator('[data-stap="adressen"]')).toBeChecked();
  await dlg.getByRole("button", { name: "Plan weghalen" }).click(); await expect(dlg).toBeHidden(); await expect(sec.locator("[data-bron]")).not.toContainText("Verhuisplan");
  await page.setViewportSize({ width: 1280, height: 800 }); await foto(page, "instellingen-groot");
});

test("Microsoft toont de code; een opgeruimde inbox blijft gewoon leeg; een gezinslid ziet alleen wat zelf kan", async ({ page, request, browser }) => {
  await page.goto("/#mail"); const dlg = page.locator("#mailstartDlg");
  await page.setViewportSize({ width: 1280, height: 800 }); await foto(page, "start-groot");
  await page.locator('#messages [data-doel="eenkeer"]').click(); await dlg.locator("[name=address]").fill("rene@hotmail.com"); await dlg.getByRole("button", { name: "Verder" }).click();
  await dlg.locator("[name=appId]").fill("11111111-2222-3333-4444-555555555555"); await dlg.getByRole("button", { name: "Inloggen bij Microsoft" }).click();
  await expect(dlg.locator("#msCode")).toHaveValue("ABCD1234"); await foto(page, "microsoft"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  const { id } = await (await request.post("/__test/mail", { data: { subject: "Klaar" } })).json();
  await request.patch(`/api/mail/messages/${id}`, { headers: kop, data: { folder: "archive" } });
  await gesloten(page); await page.reload(); await expect(page.locator("#messages")).toContainText("Geen berichten"); await page.waitForTimeout(500); await expect(page.locator(".mailstart")).toHaveCount(0);
  await request.post("/api/users", { headers: kop, data: { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false } });
  const ander = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage(); await ander.goto(`${ADRES}/`);
  await expect(ander.locator("#loginUser")).toBeVisible(); await ander.locator("#loginUser").fill("sanne");
  await ander.locator("#password").fill("sanne-password"); await ander.locator("#loginForm button.primary").click(); await expect(ander.locator("#app")).toBeVisible();
  await ander.goto(`${ADRES}/#mail`); await expect(ander.locator("#messages .start-tegel")).toHaveCount(4); await expect(ander.locator("#messages")).not.toContainText("De eigenaar van deze cloud kan die voor je laten ophalen"); await foto(ander, "gezinslid"); await ander.context().close();
});
