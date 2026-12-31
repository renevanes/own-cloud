import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 780 } });
let auth: { authorization: string }; const errors: string[] = [];
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); } };
const melding = (request: APIRequestContext, data: { soort: string; titel: string; tekst: string; link: string; sleutel?: string }) => request.post("/__test/melding", { data });
const instellingen = async (request: APIRequestContext) => (await request.get("/api/meldingen/instellingen", { headers: auth })).json();
const keuze = async (request: APIRequestContext, id: string) => (await instellingen(request)).soorten.find((s: { id: string }) => s.id === id).keuze;

test.beforeEach(async ({ request, page }) => {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message));
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#tab-vandaag")).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

test("de bel telt nieuwe meldingen, en een tik brengt je naar waar het over gaat", async ({ page, request }) => {
  const taak = await (await request.post("/api/taken", { headers: auth, data: { titel: "Band plakken" } })).json();
  await melding(request, { soort: "delen.uitnodiging", titel: "Anna deelt een album met je", tekst: "<img src=x onerror=window.meldingXss=1>", link: "instellingen/delen" });
  await melding(request, { soort: "taken.herinnering", titel: "Band plakken", tekst: "Herinnering", link: `taken/${taak.id}` });
  await page.reload();
  await expect(page.locator("#belKnop .bel-aantal")).toHaveText("2");
  await page.locator("#belKnop").click();
  await expect(page.locator("#meldingList .file-row")).toHaveCount(2); await foto(page, "lijst");
  await page.locator("#meldingList .file-row", { hasText: "Anna" }).click();
  await expect(page.locator('.settings-sec[data-sec="delen"]')).toBeVisible();
  await expect(page.locator("#belKnop .bel-aantal")).toHaveText("1");
  await page.goBack(); await expect(page.locator("#meldingList li.nieuw")).toHaveCount(1);
  await page.locator("#meldingGelezen").click();
  await expect(page.locator("#belKnop .bel-aantal")).toBeHidden();
  // Zo opent een melding van de telefoon of computer: hij gaat meteen door naar het onderdeel zelf.
  const { items } = await (await request.get("/api/meldingen", { headers: auth })).json();
  await page.goto(`/#meldingen/${items[0].id}`);
  await expect(page.locator("#taskDlg input[name=titel]")).toHaveValue("Band plakken");
  expect(await page.evaluate(() => (window as any).meldingXss)).toBeUndefined();
  // Een herinnering aan een afspraak komt van de wekker van de telefoon zelf en noemt de afspraak in de link.
  const start = Math.ceil(Date.now() / 36e5) * 36e5, afspraak = await (await request.post("/api/events", { headers: auth, data: { title: "Tandarts", start, end: start + 36e5 } })).json();
  await page.goto("about:blank"); await page.goto(`/#meldingen/agenda/${afspraak.id}/${start}`);
  await expect(page.locator("#eventForm input[name=title]")).toHaveValue("Tandarts");
});

test("per soort kies je waar, hoe en van wie, en alles kan terug naar de standaard", async ({ page, request }) => {
  await page.goto("/#instellingen/meldingen");
  const sec = page.locator('.settings-sec[data-sec="meldingen"]'); await expect(sec.locator("summary", { hasText: "Mail" })).toBeVisible(); await foto(page, "instellingen");
  await sec.locator("summary", { hasText: "Mail" }).click();
  await sec.locator('[data-soort="mail.nieuw"]').click(); await foto(page, "soort");
  const dlg = page.locator("#meldingDlg");
  await dlg.locator("[name=computer]").uncheck(); await dlg.locator("[name=belang]").selectOption("dringend"); await dlg.locator("[name=van]").selectOption("gekozen");
  await dlg.locator("[name=belangrijk]").fill("Oma@voorbeeld.nl, @school.nl"); await dlg.locator("button.primary").click();
  await expect(dlg).toBeHidden();
  expect(await keuze(request, "mail.nieuw")).toMatchObject({ telefoon: true, computer: false, belang: "dringend", van: "gekozen", belangrijk: ["oma@voorbeeld.nl", "@school.nl"] });
  await expect(sec.locator('[data-soort="mail.nieuw"]')).toContainText("Telefoon");
  await expect(sec.locator('[data-soort="mail.nieuw"]')).not.toContainText("computer");
  // Een onjuist adres: uitleg, en het venster blijft open.
  await sec.locator('[data-soort="mail.nieuw"]').click(); await dlg.locator("[name=nooit]").fill("zomaar"); await dlg.locator("button.primary").click();
  await expect(dlg.locator(".error")).not.toBeEmpty(); await expect(dlg).toBeVisible();
  await dlg.locator("[data-terug]").click(); await expect(dlg).toBeHidden();
  expect(await keuze(request, "mail.nieuw")).toMatchObject({ computer: true, belang: "gewoon", van: "iedereen", belangrijk: [] });
});

test("stille uren, pauze, wat er op je scherm staat en alles uit", async ({ page, request }) => {
  await page.goto("/#instellingen/meldingen"); const sec = page.locator('.settings-sec[data-sec="meldingen"]');
  await sec.locator('[data-pauze="uur"]').click(); await expect(sec).toContainText("Stil tot");
  expect((await instellingen(request)).pauze).toBeGreaterThan(Date.now() + 50 * 60_000);
  await sec.locator('[data-pauze="0"]').click(); await expect(sec.locator('[data-pauze="uur"]')).toBeVisible();
  await sec.locator("summary", { hasText: "Stille uren" }).click();
  await sec.locator("[name=van]").fill("23:00"); await expect(sec.locator("[name=stil]")).toBeChecked(); await expect(sec.locator("summary", { hasText: "Stille uren" })).toContainText("23:00 tot 07:00");
  await sec.locator('[data-dag="6"]').click(); await expect(sec.locator('[data-dag="6"]')).toHaveAttribute("aria-pressed", "false"); await foto(page, "stil");
  await sec.locator("summary", { hasText: "Wat er op je scherm staat" }).click(); await sec.locator("[name=tonen]").selectOption("ontgrendeld");
  await expect(sec.locator("summary", { hasText: "Wat er op je scherm staat" })).toContainText("Pas na ontgrendelen");
  await sec.locator("[name=aan]").uncheck(); await expect(sec.locator("[data-pauze]")).toHaveCount(0);
  expect(await instellingen(request)).toMatchObject({ aan: false, tonen: "ontgrendeld", stil: { aan: true, van: "23:00", dagen: [1, 2, 3, 4, 5, 0].sort() } });
});

test("in de app stel je per telefoon alleen aan of uit in, de rest bij Meldingen", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).gezet = []; (window as any).EigenPhone = { info: () => JSON.stringify({ version: "1.75", backup: {}, calendar: {}, updates: { status: {} }, notify: { all: true, permitted: true } }), set: (...a: unknown[]) => (window as any).gezet.push(a), meldingenChanged: () => (window as any).gezet.push(["ververs"]), meldingGeluid: (...a: unknown[]) => (window as any).gezet.push(a) };
  });
  await page.goto("/#instellingen/telefoon"); await page.reload();
  await page.locator("#phoneApp summary", { hasText: "Meldingen" }).click();
  await page.locator('[data-flag="notify"]').uncheck(); expect(await page.evaluate(() => (window as any).gezet)).toEqual([["notify", false]]);
  await page.locator("#phoneApp a", { hasText: "Kiezen waarvan" }).click();
  const sec = page.locator('.settings-sec[data-sec="meldingen"]'); await sec.locator("summary", { hasText: "Agenda" }).click(); await sec.locator('[data-soort="agenda.herinnering"]').click();
  await page.locator("#meldingDlg [name=vooraf]").selectOption("30"); await foto(page, "agenda");
  await expect.poll(() => page.evaluate(() => (window as any).gezet.at(-1))).toEqual(["ververs"]);
  await page.locator("#meldingDlg [data-geluid]").click();
  expect(await page.evaluate(() => (window as any).gezet.at(-1))).toEqual(["agenda.herinnering", "dringend", "Herinnering aan een afspraak"]);
});

test("een melding over iets dat mis is opent een venster: wat er is, waar het vandaan komt en wat je kunt doen", async ({ page, request }) => {
  const tekst = "Je cloud werkt gewoon door. Duurt het langer dan 10 minuten, dan start hij deze server zelf opnieuw. <img src=x onerror=window.meldingXss=1>";
  await melding(request, { soort: "cloud.server", titel: "Scaleway Amsterdam doet even niet mee", tekst: "Je cloud werkt gewoon door.", link: "bewaking", sleutel: "server:ams:100" });
  await melding(request, { soort: "cloud.server", titel: "Scaleway Amsterdam doet even niet mee", tekst, link: "bewaking", sleutel: "server:ams:200:vol" });
  await page.goto("/#meldingen"); const venster = page.locator("#meldingDetail");
  await page.locator("#meldingList .file-row").first().click();
  await expect(venster).toBeVisible();
  await expect(venster).toContainText("dan start hij deze server zelf opnieuw. <img"); // de hele tekst, en alleen als tekst
  await expect(venster).toContainText("Dit is voorbij"); await expect(venster).toContainText("Je hoeft niets meer te doen");
  await expect(venster).toContainText("Een van je servers valt weg"); await expect(venster).toContainText("Je kreeg dit al eens eerder"); await foto(page, "detail-klaar");
  await expect(page.locator("#belKnop .bel-aantal")).toHaveText("1"); await expect(page.locator("#meldingList li.nieuw")).toHaveCount(1);
  // De knop brengt je naar het goede scherm, ook bij een oude melding met een link die nergens uitkwam.
  await venster.getByRole("button", { name: "Naar Bewaking" }).click();
  await expect(venster).toBeHidden(); await expect(page.locator('[data-blok="bewaking"]')).toBeVisible();
  // Vanaf de telefoon of computer: hetzelfde venster, met de lijst eronder.
  await melding(request, { soort: "kosten.budget", titel: "Je cloud komt boven je budget", tekst: "Je cloud kost deze maand ongeveer € 31,49. Je budget is € 25,00.", link: "instellingen/kosten" });
  const { items } = await (await request.get("/api/meldingen", { headers: auth })).json();
  await page.goto("about:blank"); await page.goto(`/#meldingen/${items[0].id}`);
  await expect(venster.locator("ol li")).toHaveCount(2); await foto(page, "detail-kosten");
  await venster.getByRole("button", { name: "Dit soort meldingen instellen" }).click();
  await expect(page.locator("#meldingDlg")).toContainText("Je grens of budget is bijna bereikt");
  expect(await page.evaluate(() => (window as any).meldingXss)).toBeUndefined();
});
