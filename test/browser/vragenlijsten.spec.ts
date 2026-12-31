import { test, expect, type Page } from "@playwright/test";

const fouten: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => fouten.push(e.message)); await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
}
const stuur = (page: Page, method: string, url: string, body: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
const beeld = async (page: Page, naam: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1)), `${naam} past in de breedte`).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/vragen-${naam}.png` });
};

test("een peiling maken en delen, invullen in de cloud en met de link, en de uitslag zien", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await login(page);
  await stuur(page, "POST", "/api/users", { name: "Sanne <b>", localpart: "sanne", password: "sanne-password", invite: false });
  await stuur(page, "PUT", "/api/uitbreidingen/vragenlijsten", { aan: true, anderen: true });
  await page.goto("/#deel/vragenlijsten"); await page.reload(); const vak = page.locator(".vl-vak"), dlg = page.locator("#vragenVenster");

  await vak.locator("[data-nieuw]").click(); await beeld(page, "begin"); await dlg.locator('[data-begin="peiling"]').click();
  await dlg.locator("[name=titel]").fill("Welke avond <i>eten</i> we?"); await dlg.locator("[name=opties]").fill("Vrijdag\nZaterdag\n\nZondag"); await beeld(page, "peiling"); await dlg.locator("button.primary").click();
  await expect(dlg).toContainText("In deze cloud"); await dlg.locator("label", { hasText: "Sanne <b>" }).locator("input").check(); await dlg.locator("label", { hasText: "Ik antwoord zelf ook" }).locator("input").check(); await beeld(page, "delen");
  await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await expect(vak).toContainText("0 van de 2 antwoorden"); await beeld(page, "vragen");

  const sanne = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await login(sanne, "sanne"); const haar = sanne.locator(".vl-vak");
  await sanne.goto("/#deel/vragenlijsten/mij"); await sanne.reload(); await expect(haar).toContainText("nog invullen"); await haar.locator(".vl-lijst a").click();
  // Eerst het formulier zelf: tot dat er is staat de lijst er nog, en daar is de knop "Nieuw".
  await expect(haar.locator("form")).toBeVisible(); await haar.locator("button.primary").click(); await expect(haar.locator("form")).toBeVisible(); await haar.locator("label", { hasText: "Zaterdag" }).click(); await beeld(sanne, "invullen"); await haar.locator("button.primary").click();
  await expect(haar).toContainText("Je antwoord is binnen."); await expect(haar.locator(".vl-staven .meest")).toContainText("Zaterdag"); await beeld(sanne, "ingevuld");
  await haar.locator("[data-wijzig]").click(); await expect(haar.locator("input:checked")).toHaveValue("1"); await haar.locator("label", { hasText: "Zondag" }).click(); await haar.locator("button.primary").click(); await expect(haar.locator(".vl-staven .meest")).toContainText("Zondag");

  await page.goto("/#deel/vragenlijsten"); await vak.locator(".vl-lijst a", { hasText: "Welke avond" }).click(); await expect(vak.locator(".vl-staven .meest")).toContainText("Zondag"); await beeld(page, "uitslag");
  await vak.locator(".chips a", { hasText: "Antwoorden" }).click(); await vak.locator("summary", { hasText: "Sanne <b>" }).click(); await expect(vak.locator("dd")).toHaveText("Zondag"); await beeld(page, "antwoorden");
  await vak.locator(".chips a", { hasText: "Vragen" }).click(); await expect(vak).toContainText("de vragen liggen vast");
  await sanne.context().close(); expect(fouten).toEqual([]);
});

test("een formulier met eigen vragen, delen met een link, en invullen zonder account", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await login(page); await stuur(page, "PUT", "/api/uitbreidingen/vragenlijsten", { aan: true });
  await page.goto("/#deel/vragenlijsten"); await page.reload(); const vak = page.locator(".vl-vak"), dlg = page.locator("#vragenVenster");
  await vak.locator("[data-nieuw]").click(); await dlg.locator('[data-begin="aanmelden"]').click(); await dlg.locator("[name=titel]").fill("Buurtfeest"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden();
  await vak.locator("[data-vraag]").last().click(); await dlg.locator("[name=tekst]").fill("Hoe veel zin heb je?"); await dlg.locator("[name=soort]").selectOption("cijfer"); await expect(dlg.locator("[name=opties]")).toBeHidden(); await beeld(page, "vraag"); await dlg.locator("button.primary").click();
  await expect(vak.locator("ol li")).toHaveCount(4); await vak.locator("[data-vraag]").nth(3).click(); await dlg.locator('[data-schuif="-1"]').click(); await expect(vak.locator("ol li").nth(2)).toContainText("Hoe veel zin"); await beeld(page, "formulier");
  await vak.locator("[data-instel]").click(); await dlg.locator("[name=uitleg]").fill("Zaterdag vanaf vier uur."); await dlg.locator("[name=samen]").check(); await beeld(page, "instellingen"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden();

  await vak.locator("[data-delen]").click(); await expect(dlg).toContainText("Delen met een link staat uit"); await dlg.locator("[data-aanzetten]").click(); await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.locator("button.primary").click();
  await dlg.locator("[name=link]").check(); await beeld(page, "delen-link"); await dlg.locator("button.primary").click(); await expect(dlg).toContainText("Stuur deze link door"); await beeld(page, "link");
  const url = new URL(await dlg.locator("[name=url]").inputValue()); await dlg.locator("[data-dicht]").click();

  const buiten = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL", javaScriptEnabled: false })).newPage(); await buiten.goto(url.pathname);
  await expect(buiten.locator("h1")).toHaveText("Buurtfeest"); await buiten.locator("[name=naam]").fill("Jan"); await buiten.getByLabel("Ja", { exact: true }).check(); await buiten.locator("[name=v1]").fill("vier"); await buiten.getByLabel("5", { exact: true }).check(); await buiten.locator("button").click();
  await expect(buiten.locator(".fout")).toContainText("vraag 2 klopt niet"); await expect(buiten.locator("[name=naam]")).toHaveValue("Jan"); if (process.env.SCHERM) await buiten.screenshot({ path: `${process.env.SCHERM}/vragen-buiten.png`, fullPage: true });
  await buiten.locator("[name=v1]").fill("4"); await buiten.locator("button").click(); await expect(buiten.locator("main")).toContainText("Bedankt, je antwoord is binnen."); if (process.env.SCHERM) await buiten.screenshot({ path: `${process.env.SCHERM}/vragen-bedankt.png`, fullPage: true });
  await buiten.goto(url.pathname); await expect(buiten.locator("main")).toContainText("Nog een keer invullen"); await buiten.context().close();

  await page.goto("/#deel/vragenlijsten"); await vak.locator(".vl-lijst a").click(); await expect(vak).toContainText("Vraag 1 van 4"); await vak.locator(".vl-blader a").click(); await expect(vak).toContainText("samen 4");
  await vak.locator("[data-meer]").click(); await beeld(page, "meer"); await dlg.locator('[data-doe="dicht"]').click(); await expect(vak).toContainText("gesloten");
  page.on("dialog", (d) => d.accept()); await vak.locator("[data-meer]").click(); await dlg.locator('[data-doe="weg"]').click(); await expect(vak).toContainText("Begin met Nieuw"); expect(fouten).toEqual([]);
});
