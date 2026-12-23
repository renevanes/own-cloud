import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 780 } });
let auth: { authorization: string }; const errors: string[] = [];
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const melding = (request: APIRequestContext, data: { soort: string; titel: string; tekst: string; link: string }) => request.post("/__test/melding", { data });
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
  await expect(page.locator("#meldingList li")).toHaveCount(2); await foto(page, "lijst");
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

test("een seintje aan de computer toont wat er te melden is, en ruimt op wat je al zag", async ({ page, request, context }) => {
  await context.grantPermissions(["notifications"], { origin: "http://127.0.0.1:4137" });
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready, kanaal = new MessageChannel();
    await new Promise((klaar) => { kanaal.port1.onmessage = klaar; reg.active!.postMessage({ type: "push-aan", push: { id: "test", na: 0 } }, [kanaal.port2]); });
  });
  const cdp = await context.newCDPSession(page); let registrationId = "";
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => { registrationId ||= e.registrations[0]?.registrationId ?? ""; });
  await cdp.send("ServiceWorker.enable"); await expect.poll(() => registrationId).not.toBe("");
  const seintje = () => cdp.send("ServiceWorker.deliverPushMessage", { origin: "http://127.0.0.1:4137", registrationId, data: "" });
  const getoond = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ titel: n.title, tekst: n.body, stil: n.silent, blijft: n.requireInteraction, link: n.data.link.split("/")[0] })));
  expect(await (await melding(request, { soort: "delen.uitnodiging", titel: "Anna deelt een map met je", tekst: "Vakantie", link: "instellingen/delen" })).json()).toEqual({ ok: true });
  await seintje();
  // De bel telt mee zodra de melding getoond is. Pas daarna opvragen: eerder kan de browser een nieuwe melding daarmee kwijtraken.
  await expect(page.locator("#belKnop .bel-aantal")).toHaveText("1"); await page.waitForTimeout(300);
  await expect.poll(getoond).toEqual([{ titel: "Anna deelt een map met je", tekst: "Vakantie", stil: false, blijft: false, link: "meldingen" }]);
  await request.post("/api/meldingen/gelezen", { headers: auth, data: {} });
  await seintje(); await expect.poll(getoond).toEqual([]);
});
